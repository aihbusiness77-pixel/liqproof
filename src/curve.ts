/**
 * curve.ts — reconstruct the historical liquidity curve of a pool, from
 * on-chain transaction metadata only (no archive node, no paid indexer).
 *
 * The trick: every Solana transaction carries `meta.preTokenBalances` and
 * `meta.postTokenBalances` — the SPL token balances of every account the
 * transaction touched, before and after. A pool's vault token accounts are
 * touched by every swap, so the absolute vault balance at any historical
 * slot can be recovered by reading ONE transaction.
 *
 * THE RATE-LIMIT PROBLEM:
 *   `getTransaction` is limited to 10 calls / 10s on the free public tier.
 *   A 2,800-tx pool would take ~47 minutes to scan linearly.
 *
 * THE SOLUTION — bisect the drain:
 *   The signature list is ordered newest → oldest. The vault balance as a
 *   function of index is a step function. We binary-search for the index
 *   where the balance falls off a cliff, spending O(log n) calls
 *   (~12 for 2,800 txs instead of 2,800).
 *
 *   We also take a sparse linear sample around the cliff to render a real
 *   timeline, and we can afford a full scan for pools under `fullScanMax`.
 *
 * Result: a timestamped, slot-stamped liquidity curve ending exactly at the
 * drain transaction. This is what nobody in the market publishes:
 * CoinUFO has 0 timeline events, RugCheck returns `events: []`.
 */

import { RpcPool } from './rpc.js';
import { accountKeyMap } from './vaults.js';

export interface CurvePoint {
  slot: number;
  timestamp: number | null;
  signature: string;
  /** vault balance AFTER this tx, per mint (raw amounts) */
  balances: Record<string, string>;
  /** vault balance BEFORE this tx */
  before: Record<string, string>;
  /** USD valuation of the vault balances after this tx */
  usdValue: number;
  /** net USD change caused by this tx */
  deltaUsd: number;
  /** index in the signature list (0 = newest) */
  index: number;
}

export interface LiquidityCurve {
  pool: string;
  points: CurvePoint[];
  oldestSlot: number | null;
  newestSlot: number | null;
  /** the tx where liquidity collapsed the most */
  drain?: CurvePoint;
  /** total txs scanned */
  scanned: number;
  /** txs whose metadata was unavailable (non-archive node / pruned) */
  unavailable: number;
  truncated: boolean;
  /** how the curve was obtained */
  strategy: 'full' | 'bisect' | 'sample';
  /** signatures available in total */
  totalSignatures: number;
  /**
   * What the providers actually said about this pool's history.
   *
   * 'empty-corroborated' means two independent providers each said there is
   * no history, so "no timeline" is a fact. 'empty-uncorroborated' means one
   * provider said so and no second one could be asked, so the history is
   * UNKNOWN and the receipt must not claim the pool never had one.
   */
  historyStatus: SignatureFetch['historyStatus'];
  /** the providers that answered, and what they said */
  historyDetail: string;
}

export interface CurveOptions {
  /** max signatures to pull (paginated) */
  maxSignatures?: number;
  /** max txs to actually fetch (the newest N) */
  maxTransactions?: number;
  /** price map: mint → USD, used for valuation */
  prices?: Record<string, number>;
  /** stop early once we've scanned this many */
  stopAfter?: number;
  /** full linear scan below this many signatures (cheap enough) */
  fullScanMax?: number;
  /** number of points to sample around a detected cliff */
  samplePoints?: number;
  onProgress?: (done: number, total: number) => void;
}

interface TokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  amount: string;
  decimals: number;
  uiAmount: number;
}

/** One transaction signature, as the RPC reports it. */
export interface Signature {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: any;
}

/**
 * The answer to "does this pool have a history?", with the provenance.
 *
 * WHY THE PROVENANCE MATTERS
 *
 * `getSignaturesForAddress` on the free tiers has a nasty property: it can
 * answer SUCCESSFULLY with an empty array for a pool that has history.
 *
 * MEASURED on 2026-12-08, from this machine:
 *
 *   solana-rpc.publicnode.com   answered `[]` for a pool with a documented
 *                               drain, and answered three real signatures
 *                               for the SAME address on the SAME day
 *   solana-mainnet.gateway.tatum.io
 *                               refused outright (-16401)
 *   api.mainnet-beta.solana.com answered with real signatures
 *
 * So "the array was empty" is NOT the same as "the pool has no history".
 * The old code read it as the latter, which is how a drained pool ends up
 * reported as "no timeline" - and a pool with no timeline can never be
 * reported as DRAINED, because DRAINED is the verdict that names the
 * transaction that took the money.
 *
 * THE RULE
 *
 *   historyStatus = 'read'              a provider served the signatures
 *   historyStatus = 'empty-corroborated' two independent providers each said
 *                                        "nothing" - the pool really has no
 *                                        history
 *   historyStatus = 'empty-uncorroborated'
 *                                        one provider said "nothing" and no
 *                                        second provider could be asked -
 *                                        UNKNOWN, not "no history"
 *   historyStatus = 'unavailable'       nobody answered
 */
export interface SignatureFetch {
  signatures: Signature[];
  historyStatus: 'read' | 'empty-corroborated' | 'empty-uncorroborated' | 'unavailable';
  /** the providers that answered, in the order they were asked */
  providers: string[];
  /** what the providers said, for the receipt's audit trail */
  detail: string;
  error?: string;
}

/**
 * Fetch all signatures for an address, newest → oldest, paginated.
 *
 * When the first provider answers with an EMPTY array, a second and
 * independent provider is asked before the answer is allowed to mean
 * "this pool has no history". If the second provider cannot be reached, the
 * answer is `empty-uncorroborated` and the receipt says the history is
 * unknown rather than empty.
 */
export async function fetchSignatures(
  rpc: RpcPool,
  address: string,
  max: number,
): Promise<SignatureFetch> {
  const out: Signature[] = [];
  let before: string | undefined;
  const providers: string[] = [];

  while (out.length < max) {
    const params: any[] = before
      ? [address, { limit: Math.min(1000, max - out.length), before }]
      : [address, { limit: Math.min(1000, max - out.length) }];
    const pageRes = await rpc.callDetailed<any[]>('getSignaturesForAddress', params);
    if (!pageRes.ok) {
      return {
        signatures: out,
        historyStatus: out.length > 0 ? 'read' : 'unavailable',
        providers,
        detail: out.length
          ? `${out.length} signature(s) read before the provider failed`
          : `no provider served the transaction history (${pageRes.error ?? 'unknown error'})`,
        error: pageRes.error,
      };
    }
    const page = pageRes.value;
    if (!page || page.length === 0) {
      // THE SECOND OPINION.
      //
      // An empty answer from one provider is not evidence. Ask another one.
      if (out.length > 0) {
        // We already have signatures: the empty page simply ended the
        // pagination. That is the normal end of a history.
        return {
          signatures: out,
          historyStatus: 'read',
          providers,
          detail: `${out.length} signature(s) read`,
        };
      }
      return crossCheck(rpc, address, max, providers, pageRes.endpoint);
    }
    out.push(
      ...page.map((s) => ({
        signature: s.signature,
        slot: s.slot,
        blockTime: s.blockTime ?? null,
        err: s.err ?? null,
      })),
    );
    if (page.length < 1000) break;
    before = page[page.length - 1]!.signature;
  }

  return {
    signatures: out.slice(0, max),
    historyStatus: 'read',
    providers,
    detail: `${out.length} signature(s) read`,
  };
}

/**
 * Ask a second provider whether the pool really has no history.
 *
 * Every provider is asked in turn until one answers. A provider that serves
 * signatures settles the question. A provider that refuses, or cannot be
 * reached, is recorded and the next one is tried.
 */
async function crossCheck(
  rpc: RpcPool,
  address: string,
  max: number,
  providers: string[],
  primaryEndpoint?: string,
): Promise<SignatureFetch> {
  // The provider that just answered must NOT be asked again: asking the same
  // provider twice is not a second opinion, it is the same opinion. Only a
  // DIFFERENT provider can corroborate or contradict it.
  const others = rpc.otherEndpoints(primaryEndpoint ?? '');
  if (primaryEndpoint) providers.push(primaryEndpoint);

  for (const endpoint of others) {
    const res = await rpc.callOn<any[]>(endpoint, 'getSignaturesForAddress', [
      address,
      { limit: Math.min(1000, max) },
    ]);
    if (!res.ok) continue;
    const page = res.value;
    if (!page || page.length === 0) {
      // A second provider also says "nothing". Two independent providers
      // agreeing IS evidence.
      providers.push(endpoint);
      return {
        signatures: [],
        historyStatus: 'empty-corroborated',
        providers,
        detail:
          `no transaction history: ${providers.length} independent provider(s) each answered with an empty list ` +
          `(${providers.join(', ')})`,
      };
    }
    // The second provider HAS the history. Use it.
    providers.push(endpoint);
    const signatures: Signature[] = page.map((s) => ({
      signature: s.signature,
      slot: s.slot,
      blockTime: s.blockTime ?? null,
      err: s.err ?? null,
    }));
    return {
      signatures,
      historyStatus: 'read',
      providers,
      detail: `${signatures.length} signature(s) read from ${endpoint} after the first provider answered empty`,
    };
  }

  // Nobody corroborated the empty answer.
  return {
    signatures: [],
    historyStatus: 'empty-uncorroborated',
    providers,
    detail:
      'one provider answered with an empty signature list and no independent second provider could be asked, ' +
      'so the transaction history of this pool is UNKNOWN rather than empty',
  };
}

function indexBalances(list: any[] | undefined): Map<string, TokenBalance> {
  const map = new Map<string, TokenBalance>();
  for (const b of list ?? []) {
    const raw = b.uiTokenAmount?.amount;
    if (raw === undefined) continue;
    map.set(String(b.accountIndex), {
      accountIndex: Number(b.accountIndex),
      mint: String(b.mint),
      owner: b.owner,
      amount: String(raw),
      decimals: Number(b.uiTokenAmount?.decimals ?? 0),
      uiAmount: Number(b.uiTokenAmount?.uiAmount ?? 0),
    });
  }
  return map;
}

/** Read the vault balances touched by one transaction. */
async function readPoint(
  rpc: RpcPool,
  sig: { signature: string; slot: number; blockTime: number | null },
  index: number,
  vaultAddresses: string[],
  vaultMints: Record<string, string>,
  prices: Record<string, number>,
): Promise<CurvePoint | null> {
  const txRes = await rpc.callDetailed<any>('getTransaction', [
    sig.signature,
    { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
  ]);
  if (!txRes.ok) return null;
  const tx = txRes.value;
  if (!tx || !tx.meta) return null;

  const pre = indexBalances(tx.meta.preTokenBalances);
  const post = indexBalances(tx.meta.postTokenBalances);
  const keys = accountKeyMap(tx);

  const balances: Record<string, string> = {};
  const before: Record<string, string> = {};
  let usdValue = 0;
  let deltaUsd = 0;

  for (const vault of vaultAddresses) {
    const mint = vaultMints[vault];
    if (!mint) continue;

    let postBal: TokenBalance | undefined;
    let preBal: TokenBalance | undefined;
    for (const b of post.values()) {
      if (keys[b.accountIndex] === vault) {
        postBal = b;
        break;
      }
    }
    for (const b of pre.values()) {
      if (keys[b.accountIndex] === vault) {
        preBal = b;
        break;
      }
    }
    if (!postBal && !preBal) continue;

    const postAmt = postBal?.amount ?? '0';
    const preAmt = preBal?.amount ?? '0';
    balances[mint] = postAmt;
    before[mint] = preAmt;

    const price = prices[mint] ?? 0;
    const dec = postBal?.decimals ?? preBal?.decimals ?? 0;
    const scale = 10 ** dec;
    const postVal = (Number(postAmt) / scale) * price;
    const preVal = (Number(preAmt) / scale) * price;
    usdValue += postVal;
    deltaUsd += postVal - preVal;
  }

  if (Object.keys(balances).length === 0) return null;

  return {
    slot: sig.slot,
    timestamp: sig.blockTime,
    signature: sig.signature,
    balances,
    before,
    usdValue,
    deltaUsd,
    index,
  };
}

/**
 * Reconstruct the liquidity curve of `pool`.
 * `vaultAddresses` maps the vault token-account addresses to their mints.
 */
export async function liquidityCurve(
  rpc: RpcPool,
  pool: string,
  vaultAddresses: string[],
  vaultMints: Record<string, string>,
  opts: CurveOptions = {},
): Promise<LiquidityCurve> {
  const maxSignatures = opts.maxSignatures ?? 5000;
  const maxTransactions = opts.maxTransactions ?? 600;
  const fullScanMax = opts.fullScanMax ?? 120;
  const samplePoints = opts.samplePoints ?? 14;
  const prices = opts.prices ?? {};

  const fetched = await fetchSignatures(rpc, pool, maxSignatures);
  const sigs = fetched.signatures;
  const truncated = sigs.length >= maxSignatures;
  const totalSignatures = sigs.length;

  const points: CurvePoint[] = [];
  let unavailable = 0;
  let done = 0;

  const read = async (idx: number): Promise<CurvePoint | null> => {
    const sig = sigs[idx];
    if (!sig) return null;
    done++;
    const p = await readPoint(rpc, sig, idx, vaultAddresses, vaultMints, prices);
    if (!p) unavailable++;
    opts.onProgress?.(done, Math.min(sigs.length, maxTransactions));
    return p;
  };

  // ── strategy 1: full linear scan for small pools ────────────────────────
  if (sigs.length <= fullScanMax) {
    for (let i = 0; i < Math.min(sigs.length, maxTransactions); i++) {
      const p = await read(i);
      if (p) points.push(p);
    }
    points.reverse();
    return finalize(
      pool,
      points,
      done,
      unavailable,
      truncated,
      'full',
      totalSignatures,
      fetched.historyStatus,
      fetched.detail,
    );
  }

  // ── strategy 2: bisect for the liquidity cliff ──────────────────────────
  // Probe a logarithmic ladder first to find the biggest balance drop.
  const ladder: number[] = [];
  let step = 1;
  while (step < sigs.length) {
    ladder.push(step);
    step *= 2;
  }
  ladder.push(sigs.length - 1);

  const probed = new Map<number, CurvePoint>();
  for (const idx of ladder) {
    const p = await read(idx);
    if (p) probed.set(idx, p);
  }

  // Find the adjacent pair with the largest negative delta.
  const sorted = [...probed.entries()].sort((a, b) => a[0] - b[0]);
  let cliffLow = -1;
  let cliffHigh = -1;
  let bestDelta = 0;
  for (let i = 0; i + 1 < sorted.length; i++) {
    const [loIdx, lo] = sorted[i]!;
    const [hiIdx, hi] = sorted[i + 1]!;
    // `hi` is OLDER than `lo`. A drain shows up as: older balance >> newer balance.
    const drop = hi.usdValue - lo.usdValue;
    if (drop > bestDelta) {
      bestDelta = drop;
      cliffLow = hiIdx;
      cliffHigh = loIdx;
    }
  }

  const selected = new Map<number, CurvePoint>(probed);

  // Narrow the cliff with a proper binary search between cliffLow (older,
  // high balance) and cliffHigh (newer, low balance).
  if (cliffLow >= 0 && cliffHigh > cliffLow) {
    let lo = cliffLow;
    let hi = cliffHigh;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const p = await read(mid);
      if (p) selected.set(mid, p);
      // mid is between lo (older, high) and hi (newer, low)
      if (p && p.usdValue > 0.5 * (selected.get(lo)?.usdValue ?? 0)) lo = mid;
      else hi = mid;
    }
  }

  // ── strategy 3: sparse linear sample for a readable timeline ───────────
  const sampleCount = Math.min(samplePoints, Math.max(8, Math.floor(sigs.length / 40)));
  const sampleStride = Math.max(1, Math.floor(sigs.length / sampleCount));
  for (let i = 0; i < sigs.length; i += sampleStride) {
    if (selected.has(i)) continue;
    const p = await read(i);
    if (p) selected.set(i, p);
  }

  const ordered = [...selected.entries()]
    .sort((a, b) => b[0] - a[0]) // oldest first (higher index = older)
    .map(([, p]) => p);

  return finalize(
    pool,
    ordered,
    done,
    unavailable,
    truncated,
    'bisect',
    totalSignatures,
    fetched.historyStatus,
    fetched.detail,
  );
}

function finalize(
  pool: string,
  points: CurvePoint[],
  scanned: number,
  unavailable: number,
  truncated: boolean,
  strategy: LiquidityCurve['strategy'],
  totalSignatures: number,
  historyStatus: SignatureFetch['historyStatus'],
  historyDetail: string,
): LiquidityCurve {
  let drain: CurvePoint | undefined;
  for (const p of points) {
    if (!drain || p.deltaUsd < drain.deltaUsd) drain = p;
  }
  return {
    pool,
    points,
    oldestSlot: points.length ? points[0]!.slot : null,
    newestSlot: points.length ? points[points.length - 1]!.slot : null,
    drain: drain && drain.deltaUsd < 0 ? drain : undefined,
    scanned,
    unavailable,
    truncated,
    strategy,
    totalSignatures,
    historyStatus,
    historyDetail,
  };
}
