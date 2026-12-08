/**
 * vaults.ts — read the REAL balances of a pool's vaults straight from the chain.
 *
 * Three strategies, all $0:
 *
 *  A. TRANSACTION PROBE: one `getTransaction` on the pool's newest tx returns
 *     `accountKeys` + `preTokenBalances`/`postTokenBalances`. Mapping
 *     accountIndex → pubkey yields the vault addresses AND their balances in
 *     a single RPC call. No indexed method, no offset guessing.
 *
 *  B. OWNER SCAN: `getTokenAccountsByOwner(pool, {mint})` returns the vault
 *     token accounts owned by the pool. Reliable but "indexed" → only 10
 *     calls / 10s on the free tier.
 *
 *  C. RAW SCAN: scan the pool account's raw bytes for embedded pubkeys and
 *     verify them with ONE `getMultipleAccounts` call (100 addresses max).
 *     Works for every AMM layout, including CLMM and bonding curves.
 *
 * MEASURED FACTS that this file encodes:
 *  - Vault pubkeys are NOT 8-byte aligned inside pool account data
 *    (Raydium CPMM: base@137, quote@169) → we must scan every byte offset.
 *  - `getMultipleAccounts` accepts up to 100 addresses and answers in ~80ms
 *    → the whole raw scan costs ONE call, not 40.
 *  - `getTokenAccountsByOwner` is rate-limited to 10 calls / 10s and returns
 *    429 after that → it is a fallback, not the primary.
 *  - The pool's quote token may be SOL, USDC, JitoSOL, or any SPL token.
 *    Its USD price must come from the aggregator (quote_token_price_usd),
 *    not from a hardcoded table.
 */

import { encodeBase58, decodeBase58, bytesEqual } from './base58.js';
import { RpcPool } from './rpc.js';
import { hostedEnvironment } from './util.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export interface Vault {
  address: string;
  mint: string;
  amount: string;
  decimals: number;
  uiAmount: number;
  side: 'base' | 'quote';
  method: 'txProbe' | 'ownerScan' | 'rawScan' | 'nativeSol';
  /**
   * False when the mint's decimals could NOT be read from the chain.
   *
   * This flag exists because of a bug we measured on 2026-12-07, and it is
   * the most dangerous kind of bug this project can have.
   *
   * The decimals of a token live on its MINT account, not on the balance.
   * When the mint account could not be read, the old code fell back to
   * `decimals = 0`, which turned a raw balance of 19,374,697 into a
   * "deposit" of $19,374,697 - a million times too large. The receipt then
   * said CONSISTENT about a token whose deposit is really $19.37.
   *
   * A false "CONSISTENT" is as bad as a false accusation: it clears a token
   * that should be flagged, and it does so silently, with a confident number
   * attached. So a vault whose decimals are unknown is NOT evidence. It is
   * marked here, and the pool's vault evidence is discarded rather than
   * reported with a made-up scale.
   */
  decimalsKnown?: boolean;
  /**
   * True for the synthetic "quote = native SOL held by the pool account"
   * entry. It is not an SPL token account, so it must never be re-read
   * through getMultipleAccounts.
   */
  synthetic?: boolean;
}

export interface PoolVaults {
  pool: string;
  poolOwnerProgram?: string;
  base?: Vault;
  quote?: Vault;
  all: Vault[];
  poolLamports: number;
  method: Vault['method'] | 'none';
  /** how confident we are that `all` really are the pool's vaults */
  confidence: 'high' | 'medium' | 'low' | 'none';
  note?: string;
}
/** Read supply + decimals of a mint. */
export async function mintMeta(
  rpc: RpcPool,
  mint: string,
): Promise<{ supply: string; decimals: number } | null> {
  const res = await rpc.callDetailed<any>('getAccountInfo', [mint, { encoding: 'base64' }]);
  const data = res.value?.value?.data?.[0];
  if (!data) return null;
  const buf = Buffer.from(data, 'base64');
  if (buf.length < 45) return null;
  return {
    supply: buf.readBigUInt64LE(36).toString(),
    decimals: buf.readUInt8(44),
  };
}

/** Map accountIndex → pubkey for a jsonParsed transaction. */
export function accountKeyMap(tx: any): string[] {
  const staticKeys: string[] = (tx?.transaction?.message?.accountKeys ?? []).map((k: any) =>
    typeof k === 'string' ? k : k.pubkey,
  );
  const loadedWritable: string[] = tx?.meta?.loadedAddresses?.writable ?? [];
  const loadedReadonly: string[] = tx?.meta?.loadedAddresses?.readonly ?? [];
  return [...staticKeys, ...loadedWritable, ...loadedReadonly];
}

/**
 * Strategy A: derive vaults + balances from one transaction.
 * `balances` may be 'post' (after the tx) or 'pre' (before it).
 *
 * We probe the newest few transactions, not just the newest one: the most
 * recent tx on a pool is not always a swap (it can be a fee claim or an LP
 * close), and a tx that never touched the vaults carries no vault balances.
 */
export async function vaultsFromTransaction(
  rpc: RpcPool,
  pool: string,
  baseMint: string,
  quoteMint: string,
  which: 'post' | 'pre' = 'post',
  maxProbes = 4,
): Promise<{ vaults: Vault[]; slot: number; signature: string; timestamp: number | null } | null> {
  const sigRes = await rpc.callDetailed<any[]>('getSignaturesForAddress', [
    pool,
    { limit: Math.max(1, maxProbes) },
  ]);
  if (!sigRes.ok) return null;
  const sigs = sigRes.value ?? [];

  let best: { vaults: Vault[]; slot: number; signature: string; timestamp: number | null } | null = null;

  for (const sig of sigs) {
    if (!sig?.signature) continue;
    const txRes = await rpc.callDetailed<any>('getTransaction', [
      sig.signature,
      // Version 1 transactions (address lookup tables) are what brand-new
      // pump.fun / PumpSwap pools emit. Asking for version 0 only makes the
      // node answer `-32015`, which silently cost us every new pool.
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
    ]);
    if (!txRes.ok) continue;
    const tx = txRes.value;
    if (!tx?.meta) continue;

    const keys = accountKeyMap(tx);
    const list = which === 'post' ? tx.meta.postTokenBalances : tx.meta.preTokenBalances;

    // Collect balances of token accounts OWNED BY THE POOL.
    const byOwner = new Map<string, { mint: string; amount: string; decimals: number; ui: number }>();
    const anyOwned = new Map<string, { mint: string; amount: string; decimals: number; ui: number }>();

    for (const b of list ?? []) {
      const addr = keys[b.accountIndex];
      if (!addr) continue;
      const entry = {
        mint: String(b.mint),
        amount: String(b.uiTokenAmount?.amount ?? '0'),
        decimals: Number(b.uiTokenAmount?.decimals ?? 0),
        ui: Number(b.uiTokenAmount?.uiAmount ?? 0),
      };
      if (b.owner === pool) byOwner.set(addr, entry);
      if (!anyOwned.has(addr)) anyOwned.set(addr, entry);
    }

    // Prefer accounts owned by the pool; fall back to any account in the tx.
    const source = byOwner.size > 0 ? byOwner : anyOwned;
    const vaults: Vault[] = [];
    for (const [addr, e] of source) {
      if (e.mint !== baseMint && e.mint !== quoteMint) continue;
      vaults.push({
        address: addr,
        mint: e.mint,
        amount: e.amount,
        decimals: e.decimals,
        uiAmount: e.ui,
        side: e.mint === baseMint ? 'base' : 'quote',
        method: 'txProbe',
      });
    }

    const hasBase = vaults.some((v) => v.side === 'base');
    const hasQuote = vaults.some((v) => v.side === 'quote');
    if (hasBase && hasQuote) {
      return { vaults, slot: tx.slot, signature: sig.signature, timestamp: tx.blockTime ?? null };
    }
    // Keep the best partial result in case no tx mentions both sides.
    if (vaults.length > 0 && !best) {
      best = { vaults, slot: tx.slot, signature: sig.signature, timestamp: tx.blockTime ?? null };
    }
  }

  return best;
}

/** Strategy B: getTokenAccountsByOwner (indexed, 10 calls / 10s). */
export async function vaultsFromOwnerScan(
  rpc: RpcPool,
  pool: string,
  baseMint: string,
  quoteMint: string,
): Promise<Vault[]> {
  const out: Vault[] = [];
  const seen = new Set<string>();
  for (const mint of [baseMint, quoteMint].filter(Boolean)) {
    const res = await rpc.callDetailed<any>('getTokenAccountsByOwner', [
      pool,
      { mint },
      { encoding: 'jsonParsed' },
    ]);
    if (!res.ok) continue;
    for (const acc of res.value?.value ?? []) {
      if (seen.has(acc.pubkey)) continue;
      seen.add(acc.pubkey);
      const info = acc.account?.data?.parsed?.info;
      if (!info) continue;
      out.push({
        address: acc.pubkey,
        mint: info.mint,
        amount: String(info.tokenAmount?.amount ?? '0'),
        decimals: Number(info.tokenAmount?.decimals ?? 0),
        uiAmount: Number(info.tokenAmount?.uiAmountString ?? info.tokenAmount?.uiAmount ?? 0),
        side: info.mint === baseMint ? 'base' : 'quote',
        method: 'ownerScan',
      });
    }
  }
  return out;
}

/**
 * Candidate vault addresses, derived from the pool account's own layout.
 *
 * An AMM pool account stores the two mints it trades. On every layout we
 * measured, the vault that holds a mint sits a fixed distance after it:
 *
 *   ENGkoidj... (Meteora CLMM)   base mint@73  -> base vault@137  (+64)
 *                                 quote mint@105 -> quote vault@169 (+64)
 *
 * So the candidate list is: for each mint offset, every 32-byte window at
 * +32, +64 and +96. Six candidates, one RPC call.
 *
 * IMPORTANT: this is a CANDIDATE generator and nothing more. A candidate is
 * accepted only if the chain says the account is owned by the token program
 * and actually holds the mint we asked about (see `absorb`). A layout we
 * have never seen simply yields no candidates, and the general scan below
 * takes over. It can never invent a vault.
 */
function vaultsFromLayout(buf: Buffer, baseMint: string, quoteMint: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (addr: string): void => {
    if (!addr || seen.has(addr)) return;
    seen.add(addr);
    out.push(addr);
  };

  for (const mint of [baseMint, quoteMint]) {
    if (!mint) continue;
    const needle = decodeBase58(mint);
    if (needle.length !== 32) continue;
    for (let o = 0; o + 32 <= buf.length; o++) {
      if (!bytesEqual(buf.subarray(o, o + 32), needle)) continue;
      // The vault is a little further along the struct than the mint.
      for (const delta of [32, 64, 96]) {
        const at = o + delta;
        if (at + 32 > buf.length) continue;
        const slice = buf.subarray(at, at + 32);
        if (slice.every((b) => b === 0)) continue;
        push(encodeBase58(slice));
      }
    }
  }
  return out;
}

/** Strategy C: raw-byte scan of the pool account + getMultipleAccounts. */
async function vaultsFromRawScan(
  rpc: RpcPool,
  pool: string,
  baseMint: string,
  quoteMint: string,
  poolDataB64?: string,
): Promise<Vault[]> {
  let b64 = poolDataB64;
  if (!b64) {
    const acct = await rpc.callDetailed<any>('getAccountInfo', [pool, { encoding: 'base64' }]);
    b64 = acct.value?.value?.data?.[0];
  }
  if (!b64) return [];

  const buf = Buffer.from(b64, 'base64');
  const out: Vault[] = [];
  const seenAddr = new Set<string>();
  // Every account holding the SAME mint needs the SAME scale, so the scale
  // has to reach all of them - not just the last one we happened to see.
  //
  // MEASURED (2026-12-08, Orca Whirlpool pool
  // G2FiE1yn9N9ZJx5e1E2LxxMnHvb1H3hCuHLPfKJ98smA, JTO/JitoSOL): the pool
  // owns TWO token accounts for the same mint - `7fku98xv…` holding
  // 2,060,759.17 JTO (the real reserve) and `Atxdnj1U…` holding 0 (an empty
  // leftover). This map used to hold ONE entry per mint, so the second
  // account overwrote the first and only the empty one got its decimals read.
  // The real reserve was left with `decimalsKnown: false`, which made
  // `scaleUnknown` true, which discarded ALL of the vault evidence - so the
  // receipt for a bluechip came back UNKNOWN with "no vault could be
  // located", while both vaults were sitting right there in the response.
  //
  // The fix is small and the rule is the same one that already governs
  // `pickLargest`: a pool can own several accounts for the same mint, and
  // every one of them is evidence with the same scale.
  const needMeta = new Map<string, Vault[]>();

  const absorb = (values: any[], candidates: string[]): boolean => {
    for (let i = 0; i < candidates.length; i++) {
      const v = values[i];
      if (!v) continue;
      if (v.owner !== TOKEN_PROGRAM && v.owner !== TOKEN_2022_PROGRAM) continue;
      const data = v.data?.[0];
      if (!data) continue;
      const tb = Buffer.from(data, 'base64');
      if (tb.length < 72) continue;
      const mint = encodeBase58(tb.subarray(0, 32));
      if (mint !== baseMint && mint !== quoteMint) continue;
      const addr = candidates[i]!;
      if (seenAddr.has(addr)) continue;
      seenAddr.add(addr);
      const amount = tb.readBigUInt64LE(64).toString();
      const entry: Vault = {
        address: addr,
        mint,
        amount,
        decimals: 0,
        decimalsKnown: false,
        uiAmount: 0,
        side: mint === baseMint ? 'base' : 'quote',
        method: 'rawScan',
      };
      const bucket = needMeta.get(mint);
      if (bucket) bucket.push(entry);
      else needMeta.set(mint, [entry]);
      out.push(entry);
    }
    return out.some((v) => v.side === 'base') && out.some((v) => v.side === 'quote');
  };

  // ── the layout fast path ─────────────────────────────────────────────────
  //
  // A pool account stores the two MINTS it trades, and the two VAULTS that
  // hold them, and on every AMM we measured the four are laid out
  // contiguously:
  //
  //   ENGkoidj... (Meteora CLMM, CAMMCzo5...)
  //     offset  73  base mint
  //     offset 105  quote mint
  //     offset 137  base vault     <- base mint + 64
  //     offset 169  quote vault    <- quote mint + 64
  //
  // We know the two mint addresses already (the aggregator gave them to us),
  // so we can find their offsets in the pool's own bytes with a local search
  // - no RPC at all - and then ask the chain about a SHORT, EXACT list of
  // candidate addresses.
  //
  // Why this matters: the general scan below walks eight alignment classes,
  // 100 addresses at a time, until it finds both vaults. On a 1,544-byte
  // account that is up to eight RPC calls of 100 addresses each. The hosted
  // Worker's endpoint was measured serving about five calls and then
  // answering HTTP 429 for the next sixty seconds, so a receipt could not
  // afford the general scan.
  //
  // The fast path is a CANDIDATE generator, not a shortcut around the
  // evidence: every address it proposes is still verified against the chain
  // (the account must be owned by the token program and must actually hold
  // the mint we asked about) before it is accepted as a vault.
  const layoutCandidates = vaultsFromLayout(buf, baseMint, quoteMint);
  if (layoutCandidates.length > 0) {
    const res = await readVaultsAndMints(rpc, layoutCandidates, baseMint, quoteMint);
    if (res) {
      if (absorb(res.values, layoutCandidates)) {
        applyDecimals(res.mintValues, baseMint, quoteMint, needMeta);
        return out;
      }
    }
  }

  // ── Residue-class aware scanning ─────────────────────────────────────────
  // Pubkeys inside a struct sit at a FIXED alignment. Measured on mainnet:
  //   Raydium CPMM → offsets ≡ 1 (mod 8)   (base@137, quote@169)
  //   Meteora DLMM → offsets ≡ 0 (mod 8)   (base@120, quote@184)
  // A naive "first 100 byte-offers" scan never even reaches offset 137 on a
  // 1544-byte account, so we walk one alignment class at a time and stop as
  // soon as both sides are found. Each class is checked with ONE
  // getMultipleAccounts call (100 addresses, ~80ms).
  const CLASSES = [1, 0, 2, 3, 4, 5, 6, 7];
  for (const cls of CLASSES) {
    const candidates: string[] = [];
    const localSeen = new Set<string>();
    for (let o = cls; o + 32 <= buf.length; o += 8) {
      const slice = buf.subarray(o, o + 32);
      if (slice.every((b) => b === 0)) continue;
      const addr = encodeBase58(slice);
      if (localSeen.has(addr)) continue;
      localSeen.add(addr);
      candidates.push(addr);
    }
    if (candidates.length === 0) continue;

    for (let start = 0; start < candidates.length; start += 98) {
      const chunk = candidates.slice(start, start + 98);
      const res = await readVaultsAndMints(rpc, chunk, baseMint, quoteMint);
      if (!res) break;
      if (absorb(res.values, chunk)) {
        applyDecimals(res.mintValues, baseMint, quoteMint, needMeta);
        return out;
      }
    }
  }

  return out;
}

/**
 * Read a list of candidate vault accounts AND the two mint accounts, in ONE
 * `getMultipleAccounts` call.
 *
 * Why the mints go in the same request:
 *
 *   1. It costs no extra round trip. `getMultipleAccounts` takes up to 100
 *      addresses, so the two mints ride along for free.
 *   2. It makes the evidence ATOMIC. A balance without the decimals of its
 *      mint is not evidence - it is a number with an unknown scale. When
 *      both come from one response, either both are there or neither is,
 *      and a partial read can never be mistaken for a complete one.
 *
 * MEASURED (2026-12-07, from the Worker's own edge): the free endpoint
 * serves about five calls and then answers HTTP 429 with `retry-after: 60`
 * for the next minute. Every request saved is a receipt that can still be
 * built.
 */
async function readVaultsAndMints(
  rpc: RpcPool,
  candidates: string[],
  baseMint: string,
  quoteMint: string,
): Promise<{ values: any[]; mintValues: any[] } | null> {
  const mints = [baseMint, quoteMint].filter((m) => !!m);
  const combined = [...candidates, ...mints];
  const res = await rpc.callDetailed<any>('getMultipleAccounts', [
    combined,
    { encoding: 'base64' },
  ]);
  if (!res.ok) return null;
  const values = res.value?.value ?? [];
  return { values, mintValues: values.slice(candidates.length) };
}

/**
 * Read the decimals out of the mint accounts that came with the vault read.
 *
 * A mint account that could not be read leaves its vault marked
 * `decimalsKnown: false`. It is never given a default scale.
 *
 * EVERY account holding a mint gets the scale - not only one of them. A pool
 * can own several token accounts for the same mint (the real reserve and an
 * empty leftover), and leaving one of them unscaled used to discard the whole
 * pool's evidence. See the note in `vaultsFromRawScan`.
 */
function applyDecimals(
  mintValues: any[],
  baseMint: string,
  quoteMint: string,
  needMeta: Map<string, Vault[]>,
): void {
  const mints = [baseMint, quoteMint].filter((m) => !!m);
  for (const [mint, entries] of needMeta) {
    const idx = mints.indexOf(mint);
    const value = idx >= 0 ? mintValues[idx] : undefined;
    const data = value?.data?.[0];
    for (const entry of entries) {
      if (!data) {
        entry.decimals = 0;
        entry.decimalsKnown = false;
        entry.uiAmount = 0;
        continue;
      }
      const buf = Buffer.from(data, 'base64');
      if (buf.length < 45) {
        entry.decimals = 0;
        entry.decimalsKnown = false;
        entry.uiAmount = 0;
        continue;
      }
      const decimals = buf.readUInt8(44);
      entry.decimals = decimals;
      entry.decimalsKnown = true;
      entry.uiAmount = Number(entry.amount) / 10 ** decimals;
    }
  }
}

/** SOL mint address — native SOL is also wrapped as an SPL token. */
export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * The rent-exempt minimum lamports for an account of `dataLen` bytes.
 * Subtract it from a pool's lamports so we do not count rent as liquidity.
 */
function rentExemptMinimum(dataLen: number): number {
  return 890_880 + dataLen * 6_960;
}

/**
 * Every 32-byte window of the pool account that decodes to a pubkey.
 *
 * This is the AUTHORITATIVE test for "is this address one of the pool's
 * vaults?": an AMM stores its vault addresses inside its own account data.
 * A transaction, by contrast, mentions dozens of unrelated token accounts —
 * we measured a transaction probe happily returning a TRADER's wSOL account
 * (owner `DrcDxWxLi3i7Yd…`, not the pool) and we nearly counted a user's
 * wallet as the pool's liquidity.
 */
function poolEmbeddedKeys(buf: Buffer): Set<string> {
  const set = new Set<string>();
  for (let o = 0; o + 32 <= buf.length; o++) {
    const s = buf.subarray(o, o + 32);
    if (s.every((b) => b === 0)) continue;
    set.add(encodeBase58(s));
  }
  return set;
}

/**
 * Re-read the LIVE balance of every vault address we discovered.
 *
 * This matters: a transaction's `postTokenBalances` is the balance AT THAT
 * SLOT, not right now. If we fall back to an older transaction (because the
 * newest one did not touch the vaults) we would publish a STALE deposit as
 * if it were current — we measured a pool reporting $23.53 when the live
 * balance was $21.45.
 *
 * One `getMultipleAccounts` call (100 addresses, ~80ms) fixes it.
 */
async function refreshBalances(rpc: RpcPool, vaults: Vault[]): Promise<Vault[]> {
  const real = vaults.filter((v) => !v.synthetic);
  if (real.length === 0) return vaults;
  const res = await rpc.callDetailed<any>('getMultipleAccounts', [
    real.map((v) => v.address),
    { encoding: 'base64' },
  ]);
  if (!res.ok) return vaults;
  const values = res.value?.value ?? [];
  const refreshed = real.map((v, i) => {
    const acc = values[i];
    if (!acc) return v;
    const data = acc.data?.[0];
    if (!data) return v;
    const tb = Buffer.from(data, 'base64');
    if (tb.length < 72) return v;
    const amount = tb.readBigUInt64LE(64).toString();
    return {
      ...v,
      amount,
      uiAmount: Number(amount) / 10 ** (v.decimals || 0),
    };
  });
  // Put the refreshed real vaults back, preserving order, then keep the
  // synthetic entries in place.
  let ri = 0;
  return vaults.map((v) => (v.synthetic ? v : refreshed[ri++]!));
}

/**
 * Read pool vault balances using the cheapest reliable strategy.
 */
export async function readPoolVaults(
  rpc: RpcPool,
  pool: string,
  baseMint: string,
  quoteMint: string,
  opts: { allowIndexed?: boolean; allowTransactionProbe?: boolean } = {},
): Promise<PoolVaults> {
  // ── where are we running? ────────────────────────────────────────────────
  //
  // The owner scan is an INDEXED method, and indexed methods are exactly
  // what the free tiers paywall. MEASURED from the Worker's own edge on
  // 2026-12-07:
  //
  //   solana-mainnet.gateway.tatum.io   -16401 getTokenAccountsByOwner is
  //                                           not available anonymously
  //   solana-rpc.publicnode.com         -32005, every time
  //
  // So from Cloudflare the owner scan can NEVER succeed, and every attempt
  // costs a full round trip plus a retry backoff. In the measurement it was
  // the single biggest cost in a hosted receipt build: six attempts, about
  // thirty seconds, and no vault.
  //
  // The raw scan reads the same vaults straight from the pool's own account
  // and needs no index at all, so the hosted build uses that alone.
  const isHosted = hostedEnvironment();
  const allowOwnerScan = opts.allowIndexed !== false && !isHosted;
  const acct = await rpc.callDetailed<any>('getAccountInfo', [pool, { encoding: 'base64' }]);
  const poolOwnerProgram: string | undefined = acct.value?.value?.owner;
  const poolLamports: number = acct.value?.value?.lamports ?? 0;
  const poolDataB64: string | undefined = acct.value?.value?.data?.[0];

  let all: Vault[] = [];
  let method: Vault['method'] | 'none' = 'none';
  let confidence: PoolVaults['confidence'] = 'none';

  // A — transaction probe
  //
  // It is skipped where the transaction history cannot be read at all.
  // MEASURED (2026-12-07, from the Worker's own edge):
  //
  //   solana-mainnet.gateway.tatum.io   -16401 getSignaturesForAddress is
  //                                           not available anonymously
  //   solana-rpc.publicnode.com         200 with an EMPTY array
  //
  // So on the hosted Worker the probe costs two RPC calls to learn nothing.
  // The raw scan below reads the SAME vaults, straight from the pool's own
  // account, and works everywhere.
  if (opts.allowTransactionProbe !== false) {
    const probe = await vaultsFromTransaction(rpc, pool, baseMint, quoteMint, 'post');
    if (probe && probe.vaults.length > 0) {
      // Cross-check every candidate against the pool's own account data. A
      // transaction mentions lots of token accounts that have nothing to do
      // with the pool; only the addresses the pool actually stores are its
      // vaults.
      const buf = poolDataB64 ? Buffer.from(poolDataB64, 'base64') : null;
      const embedded = buf ? poolEmbeddedKeys(buf) : null;
      const confirmed = embedded
        ? probe.vaults.filter((v) => embedded.has(v.address))
        : probe.vaults;
      if (confirmed.length > 0) {
        all = confirmed;
        method = 'txProbe';
        confidence = confirmed.some((v) => v.side === 'quote') ? 'high' : 'medium';
      }
    }
  }

  /**
   * Do we still need to hunt for a side?
   *
   * A side counts as "found" only if it holds a NON-TRIVIAL balance. A wSOL
   * account with 1e-9 in it is a placeholder, not the reserve — treating it
   * as found made us stop looking and report a pool as having no quote side
   * when it actually had a real wSOL vault at a different offset.
   */
  const needsSide = (mint: string, side: 'base' | 'quote'): boolean => {
    const cands = all.filter((v) => v.mint === mint || v.side === side);
    if (cands.length === 0) return true;
    const best = pickLargest(cands);
    return !best || best.uiAmount <= 1e-6;
  };

  // C — raw scan (1 RPC call, works for every AMM layout). Preferred over the
  // indexed owner scan because it costs one call instead of a rate-limited one.
  if (needsSide(baseMint, 'base') || needsSide(quoteMint, 'quote')) {
    const rawVaults = await vaultsFromRawScan(rpc, pool, baseMint, quoteMint, poolDataB64);
    if (rawVaults.length > 0) {
      all = mergeVaults(all, rawVaults);
      method = method === 'none' ? 'rawScan' : method;
      confidence = hasSide(all, quoteMint, 'quote') ? 'high' : 'medium';
    }
  }

  // B — owner scan (last resort; indexed and rate-limited).
  //
  // It must run when EITHER side is missing, not only when the quote is
  // missing. Measured on a pump.fun/PumpSwap pool: the transaction probe
  // found the quote vault but not the base vault, and because the quote was
  // present we never fell back to the owner scan — so the base side was
  // silently missing and the token looked like it held no tokens at all.
  if (
    allowOwnerScan &&
    (needsSide(baseMint, 'base') || needsSide(quoteMint, 'quote'))
  ) {
    const ownerVaults = await vaultsFromOwnerScan(rpc, pool, baseMint, quoteMint);
    if (ownerVaults.length > 0) {
      all = mergeVaults(all, ownerVaults);
      method = method === 'none' ? 'ownerScan' : method;
      confidence = hasSide(all, quoteMint, 'quote') ? 'high' : 'medium';
    }
  }

  // Pick THE VAULT, not just any account with the right mint.
  //
  // A pool can own SEVERAL token accounts for the same mint. Measured on
  // PYTH: the Raydium pool owns `AKriQaPM…` holding 15.99 PYTH (dust) AND
  // `CKzYCVH5…` holding 2,999,128 PYTH (the real reserve vault). Taking the
  // first one made the token look worthless and the self-denominated
  // percentage collapse to 0%.
  //
  // The reserve vault is the one with the LARGER balance. We only fall back
  // to a smaller account when it is the only one we found.
  const base = pickLargest(all.filter((v) => v.mint === baseMint || v.side === 'base'));
  const quote = pickLargest(all.filter((v) => v.mint === quoteMint || v.side === 'quote'));

  // ── the scale check ──────────────────────────────────────────────────────
  //
  // A vault balance is only evidence if we know the scale of the token it
  // holds. The decimals live on the mint account; if that account could not
  // be read, the raw balance has an unknown scale and must not be turned
  // into a dollar figure.
  //
  // MEASURED (2026-12-07, from the Worker's own edge): a receipt for
  // BTNia... was built while the mint account was unreadable, and the raw
  // balance of 19,374,697 was published as a deposit of $19,374,697 instead
  // of $19.37 - a millionfold error that turned a fake-liquidity token into
  // a CONSISTENT verdict. A false "CONSISTENT" is as bad as a false
  // accusation: it clears a token that should be flagged.
  //
  // So when the scale is unknown, the vault evidence is DISCARDED and the
  // receipt falls back to UNKNOWN. It never reports a number it cannot
  // scale.
  const scaleUnknown = all.some((v) => v.decimalsKnown === false);
  if (scaleUnknown) {
    return {
      pool,
      poolOwnerProgram,
      base: undefined,
      quote: undefined,
      all: [],
      poolLamports,
      method: 'none',
      confidence: 'none',
      note:
        'the vaults were located but the token decimals could not be read from the chain, ' +
        'so the balances have no known scale and cannot be valued; no verdict can be issued from this read',
    };
  }

  // ── Native SOL held by the pool account ─────────────────────────────────
  // A SOL-quoted pool does not necessarily keep the SOL in a wSOL token
  // account. Measured on brand-new pump.fun pools: the wSOL vault existed
  // but held 0, while the pool account itself held 230.9 SOL. That SOL is
  // the real quote-side deposit, so we add it as a synthetic quote leg and
  // let `pickLargest` decide which leg is the real reserve.
  //
  // Rent-exempt lamports are subtracted so we never count rent as liquidity.
  if (quoteMint === WRAPPED_SOL_MINT && poolLamports > 0) {
    const dataLen = Buffer.from(poolDataB64 ?? '', 'base64').length;
    const spendable = Math.max(0, poolLamports - rentExemptMinimum(dataLen));
    const sol = spendable / 1e9;
    if (sol > 0) {
      all = mergeVaults(all, [
        {
          address: pool,
          mint: WRAPPED_SOL_MINT,
          amount: String(spendable),
          decimals: 9,
          uiAmount: sol,
          side: 'quote',
          method: 'nativeSol',
          synthetic: true,
        },
      ]);
    }
  }

  // Addresses may have come from a transaction snapshot (stale) — always read
  // the balance that is true RIGHT NOW.
  //
  // But only when they DID come from a snapshot. The raw scan and the owner
  // scan both read the token accounts directly, so their balances are
  // already the live ones and re-reading them is a wasted RPC call. On the
  // hosted Worker, where the endpoint starts answering 429 after about
  // eight sequential calls, a wasted call is not free.
  if (all.length > 0 && method === 'txProbe') {
    all = await refreshBalances(rpc, all);
  }

  const finalBase = pickLargest(all.filter((v) => v.mint === baseMint || v.side === 'base'));
  const finalQuote = pickLargest(all.filter((v) => v.mint === quoteMint || v.side === 'quote'));

  return {
    pool,
    poolOwnerProgram,
    base: finalBase,
    quote: finalQuote,
    all,
    poolLamports,
    method,
    confidence,
    note:
      all.length === 0
        ? isHosted
          ? 'no SPL vault accounts could be located for this pool; the indexed owner scan is unavailable from this host'
          : 'no SPL vault accounts could be located for this pool'
        : !quote
          ? 'quote-side vault not located; deposit coverage cannot be computed'
          : undefined,
  };
}

/** Merge two vault lists, keeping the first observation per address. */
function mergeVaults(a: Vault[], b: Vault[]): Vault[] {
  const out = [...a];
  const seen = new Set(a.map((v) => v.address));
  for (const v of b) {
    if (seen.has(v.address)) continue;
    seen.add(v.address);
    out.push(v);
  }
  return out;
}

/** The vault with the largest balance — the reserve, not the dust. */
function pickLargest(vs: Vault[]): Vault | undefined {
  if (vs.length === 0) return undefined;
  let best = vs[0]!;
  for (const v of vs) {
    if (v.uiAmount > best.uiAmount) best = v;
    else if (v.uiAmount === best.uiAmount && Number(v.amount) > Number(best.amount)) best = v;
  }
  return best;
}

/** Do we have a vault for this mint (or this side)? */
function hasSide(vs: Vault[], mint: string, side: 'base' | 'quote'): boolean {
  return vs.some((v) => (mint ? v.mint === mint : true) && v.side === side);
}

/** Find the byte offset of a pubkey inside raw account data. */
export function findVaultInRawData(b64: string, mint: string): number {
  const buf = Buffer.from(b64, 'base64');
  const target = decodeBase58(mint);
  for (let o = 0; o + 32 <= buf.length; o++) {
    if (bytesEqual(buf.subarray(o, o + 32), target)) return o;
  }
  return -1;
}
