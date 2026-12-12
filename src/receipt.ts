/**
 * receipt.ts — build the LIQPROOF artifact.
 *
 * The artifact is a RECEIPT, not a score. It answers four questions with
 * on-chain evidence:
 *
 *   1. What did the market CLAIM?   (aggregator-reported liquidity, USD)
 *   2. What is ACTUALLY there?      (pool vault balances, read from the chain)
 *   3. When did it change?          (timestamped liquidity curve from tx metadata)
 *   4. Can you actually trade?      (Jupiter execution oracle: price impact)
 *
 * THE HEADLINE METRIC — DEPOSIT COVERAGE:
 *
 *      coverage = (USDC actually sitting in the pool) / (USD the market claims)
 *
 * For an honest pool this is ~50-100%. For a rug it is 0.00003%. That single
 * number is falsifiable, timestampable, and impossible to fake without
 * actually depositing the money.
 *
 * THE SECOND METRIC — PRICE DIVERGENCE:
 *
 *      divergence = (displayed price) / (price a real $1 buy actually gets you)
 *
 * When a pool is full of its own token and the quote side is nearly empty,
 * the "price" is a fiction: $1 buys you a rounding error of tokens.
 */

import { RpcPool } from './rpc.js';
import {
  jupiterQuote,
  quoteTokenPriceUsd,
  solPriceUsd,
  tokenReport,
  type JupiterQuote,
  type PoolReport,
} from './sources.js';
import { liquidityCurve, type CurvePoint, type LiquidityCurve } from './curve.js';
import { readPoolVaults, mintMeta, type PoolVaults, type Vault } from './vaults.js';
import { MINT } from './sources.js';
import { tokenMetadata, type TokenMetadata } from './tokenmeta.js';
import {
  loadCanonicalIndex,
  resolveCanonical,
  resolveJupiterTicker,
  jupiterEntryToCanonical,
  accusationGate,
  resolveAmbiguousTicker,
  normalizeSymbol,
  type CanonicalEntry,
  type CanonicalResolution,
  type JupiterSourceState,
} from './canonical.js';
import { loadOperatorRegistry, findOperatorLink, type OperatorLink } from './operator.js';
import {
  decideVerdict,
  drained as drainedPredicate,
  fake as fakePredicate,
  noDepth as noDepthPredicate,
  noRoute as noRoutePredicate,
  quoteIsUsdDenominated as isUsdDenominated,
  thin as thinPredicate,
  type VerdictInputs,
} from './verdicts.js';
import { ratio, hostedEnvironment, impactText } from './util.js';

export type Verdict =
  | 'FAKE_LIQUIDITY'
  | 'UNBACKED_LIQUIDITY'
  | 'NO_DEPTH'
  | 'DRAINED'
  | 'THIN'
  | 'CONSISTENT'
  | 'NO_ROUTE'
  | 'UNKNOWN';

export interface VaultSnapshot {
  pool: string;
  dexId: string;
  claimedLiquidityUsd: number;
  realQuoteUsd: number;
  realBaseTokens: number;
  /**
   * How much of the claimed liquidity is denominated in the token itself.
   * Aggregators compute reserve_in_usd = base_tokens × price + quote_usd,
   * so a pool stuffed with its own token inflates its own liquidity number.
   * This is the ratio that separates "real money" from "circular valuation".
   */
  selfDenominatedPct: number;
  /** the same ratio computed per reporting source — for auditability */
  selfDenominatedBySource: Array<{
    source: string;
    claimUsd: number;
    priceUsd: number;
    selfDenominatedPct: number;
  }>;
  baseMint: string;
  quoteMint: string;
  quoteSymbol: string;
  baseSymbol: string;
  coverage: number;
  divergenceRatio: number;
  vaults: Array<{
    address: string;
    mint: string;
    side: string;
    amount: string;
    uiAmount: number;
    decimals: number;
  }>;
  poolOwnerProgram?: string;
  poolLamports: number;
  method?: string;
  note?: string;
}

export interface OracleSnapshot {
  buyQuote?: JupiterQuote | null;
  sellQuote?: JupiterQuote | null;
  /** price per token implied by a real executable $1 buy */
  executablePriceUsd?: number;
  /** displayed price from aggregators */
  displayedPriceUsd?: number;
  /** displayed / executable */
  priceDivergence?: number;
  /** how many tokens a real $1 buy returns */
  tokensPerDollar?: number;
  solToTokenRoutable?: boolean;
  tokenToSolRoutable?: boolean;
}

/** The provenance block: which sources a receipt read, and what it skipped. */
export interface ReceiptProvenance {
  /**
   * Where this receipt's NUMBERS come from.
   *
   *   'live'               - read from the chain at the moment it was built
   *   'published-dataset'  - the committed dataset row
   *   'published-receipt'  - a committed receipt file
   *
   * MEASURED DEFECT D14, found on 2026-12-09: this field was DOCUMENTED in
   * `src/published.ts` and it did not exist. Across all twenty-seven
   * committed published receipts the count was zero. A promise in a
   * comment is not a field in the payload.
   */
  origin?: 'live' | 'published-dataset' | 'published-receipt';
  /**
   * When the numbers were MEASURED.
   *
   * Not when the receipt was rendered. A published receipt rendered today
   * from a row measured last week must say last week.
   */
  measuredAt?: string;
  /** the external sources this receipt read */
  consulted: Array<{
    source: string;
    role: 'claim' | 'chain' | 'oracle' | 'history' | 'identity';
    /**
     * 'blocked' means the source WAS read and its reading stopped the claim:
     * the accusation gate found something that made an accusation unsafe, and
     * the verdict was downgraded because of it.
     */
    status: 'ok' | 'empty' | 'unavailable' | 'blocked';
    detail?: string;
  }>;
  /** what a reader must know before comparing this receipt to another */
  limitations: string[];
}

export interface Receipt {
  version: '1.0';
  generatedAt: string;
  /**
   * When the numbers in this receipt were MEASURED.
   *
   * The same instant as `generatedAt` for a live build. For a published
   * receipt it is the date the measurement was taken, which is NOT the date
   * the receipt was rendered - otherwise every published receipt would
   * claim to have been measured at the moment it was served, which is
   * exactly the kind of quiet lie this project exists to avoid.
   *
   * Optional only so that the committed receipt files, which predate the
   * field, still parse. Every receipt this server SERVES carries it.
   */
  measured_at?: string;
  mint: string;
  symbol?: string;
  name?: string;
  verdict: Verdict;
  headline: string;
  summary: string;

  /**
   * What the token says it is, and whether that claim holds.
   *
   * This block exists because a ticker is not an identity. Two mints can
   * both be called "CHZ"; only one of them is Chiliz. Before LIQPROOF is
   * allowed to accuse a token it resolves the canonical mint and records
   * the proof — so a reader can check the accusation instead of trusting it.
   */
  identity: {
    /** name as recorded in the mint's own Metaplex metadata account */
    onChainName?: string;
    /** ticker as recorded in the mint's own Metaplex metadata account */
    onChainSymbol?: string;
    /** the metadata account (PDA) — the on-chain proof of the name */
    metadataPda?: string;
    /** creators recorded in the metadata account */
    creators?: Array<{ address: string; verified: boolean; share: number }>;
    canonical: {
      status: 'canonical' | 'impersonator' | 'unresolved';
      /** true when this mint IS the canonical token for its name */
      isCanonical: boolean;
      /** how we resolved it — printed verbatim so it can be audited */
      method: string;
      confidence: 'confirmed' | 'symbol-only' | 'visual' | 'unresolved';
      /** the canonical token this mint appears to impersonate */
      impersonates?: {
        mint: string;
        name: string;
        symbol: string;
        source: string;
        proof: string;
        proofLabel: string;
      };
      /**
       * The SECOND canonical source, and what it said.
       *
       * Recorded whether or not it agreed with the first one. An
       * accusation needs both to agree; a reader can see here exactly what
       * the second source was asked and what it answered.
       */
      secondSource?: {
        source: string;
        status: 'ok' | 'unavailable';
        ticker: string;
        detail: string;
      };
    };
    /** link to the wallet that deployed this token and its siblings */
    operator?: {
      creator: string;
      link: 'identical' | 'prefix';
      cluster: string;
      /** how many tokens in the cluster share this creator */
      clusterSize: number;
      /**
       * What the lineage IS, in the machine-readable artifact too.
       *
       * A launchpad, a bridge and a football club all deploy many tokens
       * from one wallet, so a shared creator is NOT evidence of wrongdoing
       * - we measured that and it is why this block only ever says "these
       * tokens share a deployer". The markdown receipt says it next to the
       * address; the JSON says it here, so a consumer that reads only the
       * JSON cannot mistake the lineage for an accusation.
       */
      note?: string;
      peers: Array<{ mint: string; name?: string; symbol?: string }>;
    };
  };

  /** short machine-readable findings, e.g. IMPERSONATION, FACTORY_LINK */
  flags: string[];

  claimed: {
    liquidityUsd: number;
    priceUsd: number;
    sources: Array<{ source: string; liquidityUsd: number; priceUsd: number; pool: string }>;
  };

  real: {
    depositedUsd: number;
    heldTokens: number;
    coverage: number;
    divergenceRatio: number;
    /** fraction of the claimed liquidity that is the token itself (circular) */
    selfDenominatedPct: number;
    peakDepositedUsd?: number;
    peakAt?: string;
    drainAt?: string;
    drainSlot?: number;
    drainSignature?: string;
    drainDeltaUsd?: number;
  };

  oracle: OracleSnapshot;

  timeline: {
    points: Array<{
      at: string;
      slot: number;
      signature: string;
      depositedUsd: number;
      deltaUsd: number;
      note?: string;
    }>;
    scanned: number;
    unavailable: number;
    truncated: boolean;
    strategy: string;
    totalSignatures: number;
    /**
     * What the providers said about this pool's history.
     *
     * 'read'                - a provider served the signatures
     * 'empty-corroborated' - two independent providers each said there is no
     *                         history, so "no timeline" is a fact
     * 'empty-uncorroborated'
     *                       - one provider said so and no second one could be
     *                         asked: the history is UNKNOWN, not empty
     * 'unavailable'         - nobody answered
     */
    historyStatus: 'read' | 'empty-corroborated' | 'empty-uncorroborated' | 'unavailable';
    /** the providers that answered, and what they said */
    historyDetail: string;
  };

  pools: VaultSnapshot[];

  /**
   * Which pool this receipt is about, and how the audited mint sits in it.
   *
   * This exists because of a mistake we made and caught: we published a
   * receipt for USDC that was measured on a pool where USDC was only the
   * counterparty, and the shortfall in that pool was published as though it
   * were USDC's own fault. A reader must be able to see, without asking,
   * whose number this is.
   */
  audited: {
    pool: string;
    dexId: string;
    name: string;
    orientation: 'base' | 'quote' | 'unknown';
    /** true when the audited mint is only the counterparty in this pool */
    counterpartyOnly: boolean;
    /** how many candidate pools the mint had, and how many were base-side */
    candidatePools: number;
    baseSidePools: number;
  };

  evidence: Array<{ kind: string; url: string; label: string }>;

  /**
   * What this receipt consulted, and what it could NOT check.
   *
   * A receipt is only as good as its provenance. Two receipts for the same
   * mint can differ - one built from a workstation with a full transaction
   * history, one built by the hosted server without one - and a reader has no
   * way to tell that from the numbers alone. So every receipt states which
   * external sources were read, whether each one answered, and which checks
   * were not performed at all.
   *
   * It is optional in the type only because the receipts published in `out/`
   * predate this block; they are historical artifacts and are not rewritten.
   */
  provenance?: ReceiptProvenance;

  methodology: string[];
  disclaimer: string;
}

const METHODOLOGY = [
  "Deposited USD = SPL token-account balance of the pool's quote-side vault, read directly from Solana mainnet (no aggregator, no paid API).",
  'Claimed USD = reserve_in_usd as reported by GeckoTerminal (CoinGecko) and DexScreener.',
  'Historical liquidity curve reconstructed from preTokenBalances/postTokenBalances in transaction metadata — no archive node required.',
  'Executable price derived from a live Jupiter swap quote (lite-api), which simulates the actual route and reports price impact.',
  'Every number above is reproducible with the read-only public RPC; no private indexer, no paid API, no chain mutation.',
];

const DISCLAIMER =
  'LIQPROOF reports on-chain measurements only. It does not issue investment advice or legal conclusions. ' +
  'Values are derived from public chain state at the stated slot and may differ from the state at the time of reading.';

/**
 * A pool as seen by one or more aggregators, merged into a single view.
 *
 * `claimedLiquidityUsd` is the HIGHEST claim any source makes. We use the
 * maximum on purpose: it is the number most favourable to the token, so
 * every accusation we make is made against the strongest claim on record.
 */
interface PoolView extends Omit<PoolReport, 'source'> {
  /** every source row that refers to this pool address */
  entries: PoolReport[];
  /** the distinct sources that reported this pool */
  sources: string[];
}

/** Merge aggregator rows that describe the same on-chain pool. */
function mergePools(pools: PoolReport[]): PoolView[] {
  const byAddress = new Map<string, PoolView>();
  for (const p of pools) {
    if (!p.address) continue;
    const existing = byAddress.get(p.address);
    if (!existing) {
      byAddress.set(p.address, {
        ...p,
        reportedLiquidityUsd: p.reportedLiquidityUsd,
        entries: [p],
        sources: [p.source],
      });
      continue;
    }
    existing.entries.push(p);
    if (!existing.sources.includes(p.source)) existing.sources.push(p.source);
    // Keep the largest claim (and the price that came with it).
    if (p.reportedLiquidityUsd > existing.reportedLiquidityUsd) {
      existing.reportedLiquidityUsd = p.reportedLiquidityUsd;
      existing.basePriceUsd = p.basePriceUsd || existing.basePriceUsd;
      existing.quotePriceUsd = p.quotePriceUsd || existing.quotePriceUsd;
    }
    // Fill in any field a previous source left empty.
    existing.baseTokenAddress ||= p.baseTokenAddress;
    existing.baseTokenSymbol ||= p.baseTokenSymbol;
    existing.quoteTokenAddress ||= p.quoteTokenAddress;
    existing.quoteTokenSymbol ||= p.quoteTokenSymbol;
    existing.dexId ||= p.dexId;
    existing.name ||= p.name;
    existing.createdAt ||= p.createdAt;
  }
  const out = [...byAddress.values()];
  out.sort((a, b) => b.reportedLiquidityUsd - a.reportedLiquidityUsd);
  return out;
}

/**
 * Fraction of a pool's value that is denominated in the token itself.
 *
 *     self% = base_value / (base_value + quote_value)
 *
 * `baseTokens` is the live base-side balance, `priceUsd` the market price of
 * that token, `quoteUsd` the live quote-side value (real money). The result
 * is always in [0, 1] and always consistent in time, because both legs come
 * from the same on-chain snapshot.
 */
function computeSelfDenominated(
  baseTokens: number,
  priceUsd: number,
  quoteUsd: number,
): number {
  const baseValue = baseTokens * priceUsd;
  const total = baseValue + quoteUsd;
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(1, baseValue / total));
}

function pct(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0%';
  if (n < 0.001) return `${(n * 100).toPrecision(3)}%`;
  return `${(n * 100).toFixed(2)}%`;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

/**
 * Format an overstatement ratio for prose.
 *
 * The drained "BCH" pool measures 1.93 × 10¹⁵. Writing that out in full
 * ("1,928,462,445,799,058×") implies a precision the measurement does not
 * have and makes the sentence unreadable, so we scale it instead.
 *
 * (One implementation, shared with the renderer — see `ratio` in util.ts.)
 */
const fmtRatio = ratio;

export interface BuildReceiptOptions {
  maxTransactions?: number;
  includeCurve?: boolean;
  focusPool?: string;
  /**
   * The aggregator row for `focusPool`, when the token's own pool list does
   * not contain it. Mining feeds (top pools, trending pools) surface pools
   * that a token's `/pools` endpoint does not return — without this we would
   * audit nothing and report UNKNOWN for a pool we know has a claim.
   */
  focusPoolData?: PoolReport;
  verbose?: boolean;
  /**
   * Why the historical liquidity curve is NOT part of this receipt.
   *
   * The curve is a different ask from "read the vault balances now": it
   * needs the pool's whole transaction history. Some hosts cannot serve
   * that. The hosted Worker is one of them - measured from the Worker's own
   * edge on 2026-12-07:
   *
   *   api.mainnet-beta.solana.com       403  Solana refuses Cloudflare's
   *                                           shared egress range
   *   solana-mainnet.gateway.tatum.io   -16401 getSignaturesForAddress is
   *                                           not available anonymously
   *   solana-rpc.publicnode.com         200 with an EMPTY array - it does
   *                                           not serve the method at all
   *
   * When the curve is omitted for a reason the caller knows, the receipt
   * says so in `provenance.limitations` and in `methodology`. A reader must
   * never have to guess whether an empty timeline means "this pool has no
   * history" or "the history was not read here".
   */
  curveOmissionReason?: string;
  /**
   * This build runs where the transaction history cannot be read.
   *
   * The hosted Worker is one such place (see `HOSTED_CURVE_REASON`). Two
   * things change there, both measured from the Worker's own edge on
   * 2026-12-07:
   *
   *   1. The transaction probe is skipped. `getSignaturesForAddress` is
   *      paid-only on one free endpoint and returns an empty array on the
   *      other, so the probe spends two RPC calls to learn nothing.
   *   2. The receipt is built from the pool's CURRENT vault balances only,
   *      and says so.
   */
  hosted?: boolean;
}

/** Build a receipt for a mint. */
export async function buildReceipt(
  rpc: RpcPool,
  mint: string,
  opts: BuildReceiptOptions = {},
): Promise<Receipt> {
  const includeCurve = opts.includeCurve ?? true;
  const maxTransactions = opts.maxTransactions ?? 600;
  // The hosted environment is detected from the environment, not only from
  // the caller, so that a receipt built there always behaves the hosted way
  // even if a caller forgets to pass the flag.
  const hosted = opts.hosted ?? hostedEnvironment();

  // ── 1. what the market claims ────────────────────────────────────────────
  const report = await tokenReport(mint);
  const pools: PoolReport[] = report.pools;

  // ── 1b. what the token says it IS ────────────────────────────────────────
  //
  // The aggregator's `name` is a third party's claim. The mint's own
  // Metaplex metadata account is the token's statement, and it is the only
  // statement that cannot be edited without touching the chain. We read it
  // directly, from the account's own PDA, and we surface the PDA as
  // evidence so the reader can open it and check us.
  let meta: TokenMetadata | null = null;
  try {
    meta = await tokenMetadata(rpc, mint);
  } catch {
    meta = null;
  }

  const identityName = meta?.name || report.name || '';
  const identitySymbol = meta?.symbol || report.symbol || '';

  // Resolve the canonical token behind this name/ticker. This is the step
  // that stops us from calling a real project a counterfeit: on 2026-12-04
  // it is the difference between accusing Chiliz and accusing the wallet
  // that copied Chiliz's name.
  let canonicalIndex: Awaited<ReturnType<typeof loadCanonicalIndex>> | null = null;
  let canonical: CanonicalResolution;
  try {
    canonicalIndex = await loadCanonicalIndex();
    canonical = resolveCanonical(
      mint,
      { name: identityName, symbol: identitySymbol },
      canonicalIndex,
    );
  } catch {
    canonical = resolveCanonical(mint, null, {
      entries: [],
      byMint: new Map(),
      bySymbol: new Map(),
      byCoreName: new Map(),
      loadedAt: '',
      counts: {},
      complete: false,
    });
  }

  // If the canonical index could not be loaded at all, or was loaded only
  // PARTIALLY, we do not know what the genuine article is - and a tool that
  // cannot tell a real project from a fake one must not issue accusations.
  //
  // A PARTIAL index is just as dangerous as no index: with only the
  // first-party tier loaded, the canonical mint of a real token is simply
  // missing, so that token looks like an impostor. The gate therefore needs
  // the WHOLE market's canonical map, not merely a non-empty one.
  const canonicalIndexAvailable =
    (canonicalIndex?.entries.length ?? 0) > 0 && canonicalIndex?.complete === true;
  const tokenIsCanonical = canonical.isCanonical;

  // Link this mint to the wallet that deployed it and its siblings.
  let operator: OperatorLink | null = null;
  if (meta?.creators?.length) {
    try {
      operator = findOperatorLink(loadOperatorRegistry(), mint, meta.creators);
    } catch {
      operator = null;
    }
  }

  // Several aggregators report the SAME pool address. If we audited one row
  // per source we would read the same vaults twice and DOUBLE the deposit —
  // we measured exactly that ($42.91 instead of the real $21.45). So merge by
  // address FIRST, then audit each unique pool once.
  const views = mergePools(pools);

  /**
   * ORIENTATION — whose liquidity is this pool, really?
   *
   * A pool in which the audited mint is only the QUOTE token is not evidence
   * about that mint's liquidity; it is evidence about the other token. We got
   * this wrong once and it produced the single most misleading row in our own
   * dataset: USDT was audited on "BCH / USDT" — a pool whose entire reserve
   * had been drained — so USDT was published as holding $0.00 of liquidity.
   * The pool was the problem. USDT was the innocent counterparty, and the
   * honest $40-billion USDT market was made to look like a scam.
   *
   * So: audit a pool where the mint is the BASE token whenever one exists.
   * Only when there is no base-side pool at all do we fall back to a
   * quote-side pool, and then the receipt says so in plain words instead of
   * quietly blaming the counterparty.
   */
  const baseSidePools = views.filter((v) => v.baseTokenAddress === mint);
  const quoteSidePools = views.filter(
    (v) => v.baseTokenAddress !== mint && v.quoteTokenAddress === mint,
  );
  const preferredPools = baseSidePools.length
    ? baseSidePools
    : quoteSidePools.length
      ? quoteSidePools
      : views;

  let focus = opts.focusPool ?? preferredPools[0]?.address ?? views[0]?.address;
  let focusView = views.find((v) => v.address === focus);

  // The mining feed may know a pool that the token's own pool list does not
  // return. Fall back to the feed's row so the audit still happens.
  if (!focusView && opts.focusPoolData) {
    const extra = mergePools([opts.focusPoolData]);
    focusView = extra[0];
    focus = focusView?.address;
  }

  const claimedLiquidityUsd = focusView?.reportedLiquidityUsd ?? 0;
  const displayedPriceUsd = report.priceUsd ?? focusView?.basePriceUsd ?? 0;

  /**
   * How the audited mint sits in the pool we audited.
   *
   *   'base'  — the mint IS the pool's base token. The pool's liquidity is
   *             the mint's liquidity, and every number in this receipt is a
   *             statement about the mint.
   *   'quote' — the mint is only the counterparty (e.g. USDC in a BCH/USDT
   *             pool). The pool's numbers describe the OTHER token; a
   *             shortfall here is a finding about that pool, never about the
   *             mint. We say so out loud rather than publishing a number
   *             that reads as an accusation.
   *   'unknown' — the aggregator did not tell us the orientation.
   */
  const orientation: 'base' | 'quote' | 'unknown' =
    focusView && focusView.baseTokenAddress === mint
      ? 'base'
      : focusView && focusView.quoteTokenAddress === mint
        ? 'quote'
        : 'unknown';

  const claimSources = (focusView?.entries ?? []).slice(0, 4).map((p) => ({
    source: p.source,
    liquidityUsd: p.reportedLiquidityUsd,
    priceUsd: p.basePriceUsd,
    pool: p.address,
  }));

  const solUsd = await solPriceUsd();

  // ── 2. pick the pool to audit ────────────────────────────────────────────
  const auditList = focusView ? [focusView] : [];

  const snapshots: VaultSnapshot[] = [];
  let curve: LiquidityCurve | undefined;
  let oracle: OracleSnapshot = {};
  let baseDecimals = 6;
  let poolQuotePrice = 0;

  for (const pool of auditList) {
    const baseMint = pool.baseTokenAddress || mint;
    const quoteMint = pool.quoteTokenAddress || MINT.USDC;
    const vaults = await readPoolVaults(rpc, pool.address, baseMint, quoteMint, {
      // The transaction probe reads the pool's history, which the hosted
      // Worker cannot do (see `HOSTED_CURVE_REASON`). Paying for two RPC
      // calls to learn that is pure waste; the raw scan reads the same
      // vaults from the pool's own account and works everywhere.
      allowTransactionProbe: !hosted,
    });

    const baseVault = vaults.base;
    const quoteVault = vaults.quote;
    const quotePrice = await quoteTokenPriceUsd(
      quoteMint,
      pool.quotePriceUsd,
      baseMint,
    );
    if (poolQuotePrice === 0 && quotePrice > 0) poolQuotePrice = quotePrice;
    const realQuoteUsd = quoteVault ? quoteVault.uiAmount * quotePrice : 0;
    const realBaseTokens = baseVault?.uiAmount ?? 0;
    const coverage = claimedLiquidityUsd > 0 ? realQuoteUsd / claimedLiquidityUsd : 0;
    const divergenceRatio = realQuoteUsd > 0 ? claimedLiquidityUsd / realQuoteUsd : Infinity;
    // NOTE: when nothing is deposited the ratio is Infinity, and JSON has no
    // Infinity - a serialised receipt carries `null` there. Every consumer
    // must therefore treat a non-finite value OR null as "unbounded", never
    // as zero.

    // How much of the claimed liquidity is the token itself valued at its own
    // price? (aggregator formula: reserve_in_usd = base_tokens × price + quote_usd)
    //
    // Each source is evaluated with ITS OWN price and ITS OWN claim, then we
    // keep the SMALLEST percentage. That is the reading least favourable to
    // an accusation — we only call a pool circular when even the most
    // generous reading of the data says so.
    // How much of the pool's value is the token itself?
    //
    // IMPORTANT — this is computed from the LIVE on-chain balances, NOT from
    // the aggregator's claim. We originally derived it as
    // (base_tokens × price) / claimed_liquidity, but that mixes a live
    // balance with a claim that may be up to 15 minutes old, and the ratio
    // could then exceed 100% and accuse an honest token (we caught exactly
    // that: BONK, a bluechip, was briefly reported as FAKE_LIQUIDITY).
    //
    // The on-chain formulation cannot exceed 100% by construction and is
    // time-consistent:
    //
    //     self% = base_value / (base_value + quote_value)
    //
    // where base_value = live base balance × market price, and
    //       quote_value = live quote balance (real money, in USD).
    //
    // Honest pools land at 45-75% (the base token is the bigger leg).
    // A pool whose "liquidity" is 99.99% its own token is circular.
    const selfDenominatedPct = computeSelfDenominated(
      realBaseTokens,
      pool.basePriceUsd || displayedPriceUsd,
      realQuoteUsd,
    );

    // Per-source breakdown for auditability (each source contributes its own
    // price for the base leg).
    const selfBySource: VaultSnapshot['selfDenominatedBySource'] = [];
    for (const e of pool.entries) {
      const px = e.basePriceUsd || pool.basePriceUsd || displayedPriceUsd;
      if (px <= 0) continue;
      selfBySource.push({
        source: e.source,
        claimUsd: e.reportedLiquidityUsd,
        priceUsd: px,
        selfDenominatedPct: computeSelfDenominated(realBaseTokens, px, realQuoteUsd),
      });
    }

    if (baseMint === mint) {
      // The vault read already fetched this mint's account to get the
      // token's decimals (they live on the mint, not on the balance). Read
      // them from there instead of spending another RPC call.
      const fromVaults = vaults.base?.decimals;
      if (fromVaults !== undefined && fromVaults > 0) {
        baseDecimals = fromVaults;
      } else {
        const mm = await mintMeta(rpc, mint);
        if (mm) baseDecimals = mm.decimals;
      }
    }

    snapshots.push({
      pool: pool.address,
      dexId: pool.dexId,
      claimedLiquidityUsd: pool.reportedLiquidityUsd,
      realQuoteUsd,
      realBaseTokens,
      selfDenominatedPct,
      selfDenominatedBySource: selfBySource,
      baseMint,
      quoteMint,
      quoteSymbol:
        pool.quoteTokenSymbol ||
        (quoteMint === MINT.USDC ? 'USDC' : quoteMint === MINT.SOL ? 'SOL' : ''),
      baseSymbol: pool.baseTokenSymbol || report.symbol || '',
      coverage,
      divergenceRatio,
      vaults: vaults.all.map((v: Vault) => ({
        address: v.address,
        mint: v.mint,
        side: v.side,
        amount: v.amount,
        uiAmount: v.uiAmount,
        decimals: v.decimals,
      })),
      poolOwnerProgram: vaults.poolOwnerProgram,
      poolLamports: vaults.poolLamports,
      method: vaults.method,
      note: vaults.note,
    });

    // ── 3. the curve ───────────────────────────────────────────────────────
    if (includeCurve && !curve && vaults.all.length > 0) {
      const vaultAddresses = vaults.all.map((v) => v.address);
      const vaultMints: Record<string, string> = {};
      for (const v of vaults.all) vaultMints[v.address] = v.mint;

      const prices: Record<string, number> = { [MINT.USDC]: 1, [MINT.SOL]: solUsd };
      if (quotePrice > 0) prices[quoteMint] = quotePrice;

      curve = await liquidityCurve(rpc, pool.address, vaultAddresses, vaultMints, {
        maxTransactions,
        maxSignatures: Math.max(maxTransactions * 5, 3000),
        prices,
      });
    }
  }

  // ── 4. the execution oracle ──────────────────────────────────────────────
  const BUY_AMOUNT = 1_000_000; // 1 USDC in base units
  const buyQuote = await jupiterQuote(MINT.USDC, mint, String(BUY_AMOUNT));
  const solToToken = await jupiterQuote(MINT.SOL, mint, '10000000'); // 0.01 SOL
  const sellAmount = 10 ** baseDecimals; // 1 whole token
  const sellQuote = await jupiterQuote(mint, MINT.USDC, String(sellAmount));

  // tokens actually received for $1
  const tokensPerDollar =
    buyQuote && !buyQuote.error && Number(buyQuote.outAmount) > 0
      ? Number(buyQuote.outAmount) / 10 ** baseDecimals
      : undefined;

  // executable unit price = what one token actually costs in a real trade
  const executablePriceUsd = tokensPerDollar ? 1 / tokensPerDollar : undefined;
  const priceDivergence =
    executablePriceUsd && executablePriceUsd > 0 && displayedPriceUsd > 0
      ? displayedPriceUsd / executablePriceUsd
      : undefined;

  oracle = {
    buyQuote,
    sellQuote,
    executablePriceUsd,
    displayedPriceUsd: displayedPriceUsd || undefined,
    priceDivergence,
    tokensPerDollar,
    solToTokenRoutable: !!(solToToken && !solToToken.error),
    tokenToSolRoutable: !!(sellQuote && !sellQuote.error),
  };

  // ── 5. assemble ──────────────────────────────────────────────────────────
  const depositedUsd = snapshots.reduce((s, p) => s + p.realQuoteUsd, 0);
  const heldTokens = snapshots.reduce((s, p) => s + p.realBaseTokens, 0);
  const coverage = claimedLiquidityUsd > 0 ? depositedUsd / claimedLiquidityUsd : 0;
  const divergenceRatio = depositedUsd > 0 ? claimedLiquidityUsd / depositedUsd : Infinity;
  // Infinity serialises as `null` in JSON - see the note in the pool loop above.
  const selfDenominatedPct = snapshots.length
    ? snapshots.reduce((s, p) => s + p.selfDenominatedPct, 0) / snapshots.length
    : 0;

  // peak deposited USD across the whole reconstructed history.
  // Use the "before" balance too — the peak may only appear as a pre-image.
  const quoteMint = snapshots[0]?.quoteMint ?? MINT.USDC;
  // Reuse the price we already resolved while auditing the pool. Recomputing
  // here would issue a second round of network calls and could come back
  // empty (which would wrongly gate the verdict to UNKNOWN).
  const quotePriceUsd = poolQuotePrice > 0 ? poolQuotePrice : await quoteTokenPriceUsd(
    quoteMint,
    undefined,
    snapshots[0]?.baseMint,
  );
  const quoteDecimals = snapshots[0]?.vaults.find((v) => v.side === 'quote')?.decimals ?? 6;

  let peakDepositedUsd: number | undefined;
  let peakPoint: CurvePoint | undefined;
  for (const p of curve?.points ?? []) {
    const post = p.balances[quoteMint];
    const pre = p.before[quoteMint];
    for (const raw of [post, pre]) {
      if (raw === undefined) continue;
      const v = (Number(raw) / 10 ** quoteDecimals) * quotePriceUsd;
      if (peakDepositedUsd === undefined || v > peakDepositedUsd) {
        peakDepositedUsd = v;
        peakPoint = p;
      }
    }
  }

  // ── 6. verdict ───────────────────────────────────────────────────────────
  //
  // EVIDENCE GATING — the most important rule in this file.
  // A receipt that accuses a token when it simply FAILED to read the vaults
  // is worse than useless: it destroys the credibility of every other receipt
  // we publish. Therefore:
  //
  //   • no quote-side vault located  → we have no deposit evidence → UNKNOWN
  //   • no quote price available      → we cannot value the deposit → UNKNOWN
  //   • only then may we issue an adverse verdict
  //
  // The impact the quote actually reported. `undefined` means the quote
  // reported none, which is NOT the same as "the maximum" and NOT the same
  // as "the quote failed" - three different facts that used to collapse
  // into one number and then into a printed "100% price impact".
  const reportedImpact =
    buyQuote &&
    !buyQuote.error &&
    typeof buyQuote.priceImpactPct === 'number' &&
    Number.isFinite(buyQuote.priceImpactPct)
      ? buyQuote.priceImpactPct
      : undefined;

  // The verdict arithmetic below uses THIS value, and it is deliberately
  // the value it has always been: a quote that reported no impact counts
  // as 0, a quote that failed counts as 1. No verdict changes.
  const impact = buyQuote && !buyQuote.error ? (buyQuote.priceImpactPct ?? 0) : 1;
  const quoteVaultFound = !!snapshots[0]?.vaults.some((v) => v.side === 'quote');
  const quotePriced = quotePriceUsd > 0;
  const hasDepositEvidence = quoteVaultFound && quotePriced;

  // ── the tradeability oracle, and why it needs corroboration ──────────────
  //
  // A quote API's price-impact field is a ratio, and it is not
  // self-describing. We verified this against four known pools: a dead BAT
  // pool returns 1.0, a healthy bluechip returns 0.0007, a healthy but
  // one-sided pool returns 0.00005.
  //
  // A price-impact number tells you how the ROUTER priced the route; it does
  // not tell you whether the pool behind it holds anything. A consumer that
  // thresholds on that one field will block healthy routes and wave through
  // empty ones - we have seen both failure modes in our own tool, which is
  // why the rule below exists.
  //
  // THE RULE: the oracle is a WITNESS, not a JUDGE. `impact === 1` is never
  // a verdict on its own. It is only evidence when the on-chain depth
  // independently agrees that there is almost nothing to trade against.
  // Two channels must corroborate each other, or there is no verdict.
  const quoteUsable = !!buyQuote && !buyQuote.error && Number(buyQuote.outAmount ?? 0) > 0;
  const impactSevere = quoteUsable && impact >= 0.95;

  /**
   * THE VERDICT PREDICATES.
   *
   * They live in `src/verdicts.ts` as PURE functions, so that:
   *
   *   • the engine, the tests and the mutation proof all call the SAME
   *     implementation, and cannot drift apart; and
   *   • a test can drive them with synthetic evidence, with no network, no
   *     RPC and no rate limit.
   *
   * MEASURED DEFECT, found in the 2026-12-10 audit: these predicates used
   * to be inline here, so the only way to test them was to grep the source
   * text for a pattern - which proves the text is there and nothing about
   * the behaviour. The DRAINED predicate had a real hole (a historical peak
   * valued at the quote token's CURRENT price, so a non-dollar quote could
   * manufacture the "it was ever funded" evidence) and the string-matching
   * test would have kept passing after it was introduced.
   *
   * The thresholds and the reasoning behind each of them are in
   * `src/verdicts.ts`.
   */
  const verdictInputs: VerdictInputs = {
    hasDepositEvidence,
    quoteUsable,
    impactSevere,
    buyQuoteError: buyQuote?.error != null,
    depositedUsd,
    claimedLiquidityUsd,
    coverage,
    quotePriceUsd,
    hasDrainEvent: !!curve?.drain,
    peakDepositedUsd: peakDepositedUsd ?? null,
  };

  const noDepth = noDepthPredicate(verdictInputs);
  const noRoute = noRoutePredicate(verdictInputs);
  const soldOut = drainedPredicate(verdictInputs);
  const fake = fakePredicate(verdictInputs);
  const quoteIsUsdDenominated = isUsdDenominated(quotePriceUsd);

  /**
   * UNBACKED_LIQUIDITY — the money is not there, but we will not call the
   * token fake.
   *
   * This is the verdict we issue when the liquidity gap is real but the
   * token itself is NOT an impostor — either because we resolved it to the
   * canonical mint, or because we could not resolve the canonical mint at
   * all and therefore refuse to accuse.
   *
   * It is a DIFFERENT claim and it is deliberately weaker:
   *
   *   FAKE_LIQUIDITY  = "this pool's advertised number is not backed by
   *                      deposits, and this mint is not the genuine token"
   *   UNBACKED_LIQUIDITY = "this pool's advertised number is not backed by
   *                      deposits" — and nothing about the token's identity
   *
   * We hit exactly this case on the official Chiliz mint
   * (6eftxVbSA…): its Meteora pool advertises $39,099 and holds $124.12 of
   * USDC. The number is wrong, but Chiliz is Chiliz, and a receipt that
   * said "FAKE_LIQUIDITY" there would be a lie about a real project.
   */
  /**
   * THE GATE. Every accusation a receipt can issue passes through it, and
   * it is a pure function so that every branch can be pinned by a test.
   *
   * The five conditions it enforces are written out in `src/canonical.ts`.
   * The short version: both canonical sources must be available and agree
   * that this mint is not the genuine token, the pool must have been audited
   * base-side, and a finding that names the token's own market must also
   * have a NAMED counterpart to name.
   *
   * ── WHY THE SECOND SOURCE EXISTS (measured on 2026-12-08) ──────────────────
   *
   * The canonical index is CoinGecko's platform map, which carries 6,967
   * Solana mints. It lists Bittensor with NO Solana platform at all, so the
   * real Bittensor mint (taoC6xyv2v8tDL..., verified by Jupiter, 11,115
   * holders) is NOT in the index - and "not in the index" was being read as
   * "not canonical". A scan of the real Bittensor could therefore have
   * accused it. Jupiter's registry knows the genuine mint, so an accusation
   * now needs BOTH sources to agree.
   *
   * The registry is consulted for every receipt, and the answer is cached on
   * disk for six hours per ticker, so a scan pays for it once per ticker and
   * a re-run pays nothing. When the registry cannot be reached the gate
   * stays shut: a source we could not ask is not a source that said yes.
   */
  const jupiter = await resolveJupiterTicker(identitySymbol);
  const jupiterSaysThisMintIsCanonical = jupiter.owner?.mint === mint;
  /**
   * Is the audited mint one of the tokens Jupiter itself verifies for this
   * ticker?
   *
   * Only possible when the registry gives the ticker to more than one token.
   * If it is, this mint must never be accused, and no counterpart may be
   * named for it - see `jupiterVerifiesThisMint` in the gate's input.
   */
  const jupiterVerifiesThisMint = jupiter.owners.some((o) => o.mint === mint);
  const jupiterAvailable = jupiter.available;

  /**
   * What the second source ACTUALLY said.
   *
   * The gate and the receipt both need this, and they need the exact state:
   * "the registry could not be reached" and "the registry verified nobody
   * for this ticker" are different facts, and a receipt that merges them
   * would be claiming a corroboration it never got.
   */
  const jupiterState: JupiterSourceState = !jupiter.available
    ? 'unavailable'
    : jupiterSaysThisMintIsCanonical || jupiterVerifiesThisMint
      ? 'names-this-mint'
      : jupiter.ambiguous
        ? 'ambiguous'
        : jupiter.owner
          ? 'named-an-owner'
          : 'no-verified-owner';

  /**
   * The canonical token this mint is wearing the name of.
   *
   * Jupiter's verified owner wins when the two sources name DIFFERENT
   * mints: a token Jupiter itself verifies is a stronger statement than a
   * ticker collision in a name map. Measured on 2026-12-08: our index gave
   * the ticker TAO to "The Anthropic Order", while Jupiter gives it to
   * Bittensor - and the two mints we publish as TAO copies are copies of
   * Bittensor's supply.
   *
   * When both sources name the SAME mint, CoinGecko's entry wins, because it
   * carries the project's own name ("Tether") where Jupiter's registry often
   * carries the ticker ("USDT"). The Jupiter confirmation is still recorded,
   * in `secondSource`.
   *
   * ── THE AMBIGUOUS CASE ─────────────────────────────────────────────────────
   *
   * When Jupiter cannot pick ONE verified owner of the ticker, the two
   * sources are put through `resolveAmbiguousTicker`, and the answer can be
   * "we disagree, so nothing is named". MEASURED on 2026-12-08: Jupiter
   * verifies TWO tokens carrying the ticker ELON. If the canonical index
   * names a third mint for that ticker, the two sources disagree about who
   * owns it - and naming a counterpart then would be a false accusation
   * built on a disagreement.
   */
  const ambiguity = resolveAmbiguousTicker({
    coinGeckoCounterpart: canonical.impersonates ?? null,
    jupiterOwners: jupiter.owners,
    jupiterAmbiguous: jupiter.ambiguous,
    ticker: jupiter.ticker,
  });

  /**
   * Can Jupiter's verified owner NAME a counterpart on its own?
   *
   * Only when this mint claims that project's NAME. The registry says who
   * owns the TICKER; it says nothing about who this mint is. A mint whose
   * on-chain name is "TAO" is not Bittensor, and the project's own rule is
   * that a ticker collision gets its own grade and is never published as
   * fraud.
   *
   * MEASURED DEFECT, found by the 2026-12-12 model reviews: the published
   * TAO receipts carried IMPERSONATION and FAKE_LIQUIDITY on the ticker
   * alone, while the README said a ticker is not a name. The index-named
   * case is untouched - when the index already named a counterpart, the two
   * sources are corroborating each other, not inventing.
   */
  const onChainNameNorm = normalizeSymbol(identityName);
  const jupiterOwnerNameMatches =
    jupiter.owner !== null &&
    onChainNameNorm.length > 0 &&
    normalizeSymbol(jupiter.owner.name) === onChainNameNorm;

  const counterpartEntry: CanonicalEntry | null =
    tokenIsCanonical || jupiterSaysThisMintIsCanonical || jupiterVerifiesThisMint
      ? null
      : canonical.impersonates && jupiter.owner && canonical.impersonates.mint === jupiter.owner.mint
        ? canonical.impersonates
        : jupiter.owner !== null
          ? canonical.impersonates !== null || jupiterOwnerNameMatches
            ? jupiterEntryToCanonical(jupiter.owner)
            : null
          : ambiguity.counterpart;

  /**
   * The FINAL identity resolution: what BOTH canonical sources together say
   * about this mint.
   *
   * The two sources are kept separate in the output on purpose. A reader
   * can see which source said what, and a disagreement between them is
   * visible rather than smoothed over.
   *
   * ── FAIL CLOSED, IN THE ACCUSATORY DIRECTION ───────────────────────────────
   *
   * The gate above already refuses to ACCUSE when the second source could
   * not be asked. But the receipt's identity block used to keep saying
   * "impersonator" in that case, and the machine-readable IMPERSONATION flag
   * went with it - so a receipt could name a token an impostor while its own
   * verdict was the cautious UNBACKED_LIQUIDITY. That is a contradiction in
   * the one artefact that must not contain contradictions, and it is exactly
   * the shape of the mistake this product exists to prevent.
   *
   * So the identity claim now needs the second source to have been ASKED.
   * The protective direction is untouched: if the index says this mint IS
   * canonical, the receipt still says canonical, whether or not Jupiter
   * answered.
   */
  const identityIsCanonical = tokenIsCanonical || jupiterSaysThisMintIsCanonical;

  const identityStatus: 'canonical' | 'impersonator' | 'unresolved' = identityIsCanonical
    ? 'canonical'
    : !jupiterAvailable
      ? 'unresolved'
      : counterpartEntry !== null
        ? 'impersonator'
        : 'unresolved';

  /**
   * How strong the identity evidence is.
   *
   * 'visual' is its own level and is NOT merged into 'confirmed': the
   * receipt must say that the ticker was found in look-alike characters,
   * because that is a materially different fact from "the name is
   * registered to another project", and a reader deciding whether to act
   * needs to know which one they are looking at.
   */
  const identityConfidence: 'confirmed' | 'symbol-only' | 'visual' | 'unresolved' =
    identityStatus === 'unresolved'
      ? 'unresolved'
      : identityIsCanonical
        ? 'confirmed'
        : counterpartEntry !== null
          ? counterpartEntry.source === 'jupiter-registry' || canonical.confidence === 'confirmed'
            ? 'confirmed'
            : canonical.confidence === 'visual'
              ? 'visual'
              : 'symbol-only'
          : 'unresolved';

  const identityMethod =
    identityStatus === 'unresolved' && !identityIsCanonical && !jupiterAvailable
      ? `the canonical index names ${counterpartEntry ? counterpartEntry.name : 'a different token'} for this name, ` +
        `but Jupiter's token registry could not be consulted, so no identity claim is made and the finding stays about the pool`
      : identityIsCanonical && jupiterSaysThisMintIsCanonical
        ? `${canonical.method}; Jupiter's token registry also gives the ticker ${jupiter.ticker} to this mint, verified`
        : counterpartEntry !== null && counterpartEntry.source === 'jupiter-registry'
          ? `${jupiter.method}; this mint is not that mint`
          : counterpartEntry !== null && jupiter.owner !== null
            ? `${canonical.method}; Jupiter's token registry agrees, and verifies ${jupiter.owner.name} (${jupiter.owner.mint}) as the owner of the ticker ${jupiter.ticker}`
            : ambiguity.conflict
              ? ambiguity.method
              : canonical.method;

  /**
   * EVERY verdict that can read as an accusation goes through the SAME gate.
   *
   * This gate used to protect FAKE_LIQUIDITY only. DRAINED and NO_DEPTH were
   * issued without it, which is how the canonical USDB mint
   * (9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD) ended up in the
   * published dataset as NO_DEPTH on a $500M claim - one real project, one
   * accusation we never meant to make, and exactly the class of mistake this
   * product exists to avoid.
   *
   * The rule is now the rule it always should have been: a verdict that
   * names the token as fake, drained or untradeable is only issued against a
   * mint that is NOT the canonical token, AND only when BOTH canonical
   * sources were available and agreed, AND only when the audited mint is the
   * base side of the pool. Everything else is a finding about a POOL and is
   * reported as UNBACKED_LIQUIDITY.
   *
   * And the two verdicts that name the TOKEN's own market additionally need
   * a NAMED counterpart: FAKE_LIQUIDITY and NO_DEPTH are claims about a
   * token, and to make one we have to say which token it is wearing the name
   * of. DRAINED is exempt because it is a fact about a pool and a
   * transaction - here is the signature that emptied it - and a pool can be
   * emptied whichever token trades in it.
   *
   * The gate itself is a pure function in `src/canonical.ts`, so every one
   * of these branches is pinned by an offline test.
   */
  const gate = accusationGate({
    canonicalIndexAvailable,
    tokenIsCanonical,
    jupiterAvailable,
    jupiterSaysThisMintIsCanonical,
    jupiterVerifiesThisMint,
    jupiterState,
    orientation,
    hasCounterpart: counterpartEntry !== null,
    kind: 'token',
  });
  const canAccuse = gate.canAccuse;
  const canAccuseToken = gate.canAccuseToken;
  const accusation = fake || soldOut || noDepth;

  /**
   * THIN - a fact, not an accusation.
   *
   * Less than 10% of the advertised value is real money. This is NOT proof
   * of wrongdoing: a constant-product AMM naturally becomes one-sided when
   * the price moves, and we measured a perfectly tradable pool at 4%.
   * We publish it because a trader needs to know: "the headline number is
   * mostly not cash, and here is how much is actually there."
   *
   * The rule applies to every positive claim. A $27.82 claim with no
   * deposit is not backed either, and must not be published as CONSISTENT.
   */
  const thin = thinPredicate(verdictInputs);

  // The verdict itself. The ORDER is the rule, and it lives in
  // `src/verdicts.ts` so that the engine and the tests cannot disagree
  // about which charge wins.
  let verdict: Verdict = decideVerdict({ inputs: verdictInputs, canAccuse, canAccuseToken });

  // ── flags: short machine-readable findings ───────────────────────────────
  //
  // A flag is a FACT, never an accusation. CREATOR_LINEAGE says "this mint
  // was deployed by the same wallet as N other tokens" — which is true of
  // every launchpad in the market and is therefore not, by itself, a
  // finding. The accusation lives in the verdict, and it is earned by the
  // on-chain money evidence plus a cited canonical mint.
  const flags: string[] = [];
  if (identityStatus === 'impersonator') {
    // Three levels of impersonation evidence, and the receipt says which:
    //   IMPERSONATION          — the NAME is already owned by a cited canonical mint
    //   VISUAL_IMPERSONATION   — the TICKER is written in look-alike characters
    //                             that render as a cited canonical mint's ticker
    //   TICKER_COLLISION       — only the TICKER matched; real, but weaker
    flags.push(
      identityConfidence === 'confirmed'
        ? 'IMPERSONATION'
        : identityConfidence === 'visual'
          ? 'VISUAL_IMPERSONATION'
          : 'TICKER_COLLISION',
    );
  }
  if (operator) flags.push('CREATOR_LINEAGE');
  if (selfDenominatedPct > 0.99) flags.push('SELF_DENOMINATED');
  if (identityStatus === 'canonical') flags.push('CANONICAL');

  /**
   * STALE_CLAIM_AFTER_DRAIN — the aggregator is still advertising a pool we
   * can prove was emptied.
   *
   * This is the strongest single signal LIQPROOF produces, because it needs
   * no interpretation: we link the transaction that took the money, and the
   * aggregator is still showing the number. Measured on 2026-12-04 on a
   * Raydium CLMM pool that GeckoTerminal still listed at $1,924,538,558.67
   * eleven hours after a single transaction moved the entire reserve to the
   * pool creator.
   *
   * It is a FACT about the data, not a claim about the token — and it is
   * exactly the shape of thing an aggregator's bug bounty pays for.
   */
  if (curve?.drain && claimedLiquidityUsd > 100_000 && depositedUsd < 100) {
    flags.push('STALE_CLAIM_AFTER_DRAIN');
  }
  if (orientation === 'quote') flags.push('COUNTERPARTY_POOL');

  const headline = buildHeadline({
    verdict,
    claimedLiquidityUsd,
    depositedUsd,
    coverage,
    divergenceRatio,
    impact: reportedImpact,
    executablePriceUsd,
    displayedPriceUsd,
    priceDivergence,
    selfDenominatedPct,
    identityName,
    identitySymbol,
    canonicalName: counterpartEntry?.name,
    canonicalConfirmed: identityConfidence === 'confirmed',
    tokenIsCanonical: identityIsCanonical,
  });

  const summary = buildSummary({
    verdict,
    claimedLiquidityUsd,
    depositedUsd,
    coverage,
    divergenceRatio,
    impact: reportedImpact,
    priceDivergence,
    peakDepositedUsd,
    selfDenominatedPct,
    flags,
    tokenIsCanonical: identityIsCanonical,
  });

  const timelinePoints = (curve?.points ?? []).map((p) => {
    const raw = p.balances[quoteMint] ?? '0';
    const deposited = (Number(raw) / 10 ** quoteDecimals) * quotePriceUsd;
    return {
      at: p.timestamp ? new Date(p.timestamp * 1000).toISOString() : `slot:${p.slot}`,
      slot: p.slot,
      signature: p.signature,
      depositedUsd: deposited,
      deltaUsd: p.deltaUsd,
      note: p.deltaUsd < -100 ? 'LIQUIDITY_REMOVED' : undefined,
    };
  });

  const evidence: Array<{ kind: string; url: string; label: string }> = [];
  for (const s of snapshots) {
    evidence.push({
      kind: 'pool',
      url: `https://solscan.io/account/${s.pool}`,
      label: `pool ${s.pool}`,
    });
    for (const v of s.vaults) {
      evidence.push({
        kind: 'vault',
        url: `https://solscan.io/account/${v.address}`,
        label: `${v.side} vault ${v.address}`,
      });
    }
  }
  if (curve?.drain) {
    evidence.push({
      kind: 'tx',
      url: `https://solscan.io/tx/${curve.drain.signature}`,
      label: `drain tx ${curve.drain.signature.slice(0, 12)}…`,
    });
  }
  evidence.push({
    kind: 'source',
    url: `https://dexscreener.com/solana/${mint}`,
    label: 'aggregator claim',
  });

  // Identity evidence. The metadata account is the token's own statement;
  // the canonical proof is the receipt for that statement being false.
  if (meta?.metadataPda) {
    evidence.push({
      kind: 'metadata',
      url: `https://solscan.io/account/${meta.metadataPda}`,
      label: `on-chain metadata "${meta.name}" / "${meta.symbol}"`,
    });
  }
  if (canonical.impersonates) {
    evidence.push({
      kind: 'canonical',
      url: canonical.impersonates.proof,
      label: `canonical ${canonical.impersonates.name} (${canonical.impersonates.source})`,
    });
    evidence.push({
      kind: 'canonical-mint',
      url: `https://solscan.io/account/${canonical.impersonates.mint}`,
      label: `canonical mint ${canonical.impersonates.mint}`,
    });
  }
  for (const c of meta?.creators ?? []) {
    evidence.push({
      kind: 'creator',
      url: `https://solscan.io/account/${c.address}`,
      label: `metadata creator ${c.address.slice(0, 12)}…`,
    });
  }

  // ── provenance: what was read, and what was not ───────────────────────────
  //
  // A receipt that does not say where its numbers came from asks the reader
  // to trust it. This block is the opposite: it names every source that was
  // consulted, says whether it answered, and lists the checks that were not
  // performed. The one check that can be skipped is the historical curve,
  // because it needs a transaction history that some hosts cannot read.
  const limitations: string[] = [];

  // The impact figure is the quote API's, not ours, and it is recorded
  // exactly as it was reported. Saying so in the receipt is what keeps the
  // number from being read as something LIQPROOF measured.
  limitations.push(
    'The price impact shown is the ratio the quote API reported for the route, recorded exactly as ' +
      'reported. LIQPROOF never reads it as a verdict on its own, and every depth figure in this ' +
      'receipt is read from the chain.',
  );

  if (opts.curveOmissionReason) {
    limitations.push(opts.curveOmissionReason);
  } else if (includeCurve && !curve) {
    limitations.push(
      'No transaction history was readable for this pool from the RPC endpoints this server could reach, ' +
        'so this receipt reports the pool\'s CURRENT on-chain vault balances only. An empty timeline here ' +
        'means "history not read", not "the pool has no history".',
    );
  }

  // When the money test fires but the gate is shut, the receipt must say
  // WHY the finding stayed a pool finding. A reader who sees only
  // UNBACKED_LIQUIDITY could not tell the difference between "we checked
  // and this is the genuine token" and "we could not check".
  if (accusation && !canAccuse) {
    limitations.push(
      `The liquidity gap in this pool is real, but no accusation is issued against this mint because: ${gate.reason}.`,
    );
  }

  // The historical peak is valued with the quote token's CURRENT price. That
  // is exact for a dollar stable and an estimate for anything else, so the
  // receipt has to say which one it was - and, when it was not a dollar
  // stable, that the DRAINED verdict was withheld for exactly that reason.
  if (!quoteIsUsdDenominated) {
    limitations.push(
      "This pool's quote token is not priced in dollars, so the historical peak deposit is valued at that " +
        "token's CURRENT price and the true value at the time may be lower. The DRAINED verdict, which claims " +
        'the pool once held real money, is therefore withheld and the finding stays at the weaker charge the ' +
        'current balances support.',
    );
  }

  const consulted: ReceiptProvenance['consulted'] = [];

  const claimSourceNames = new Set<string>();
  for (const v of views) {
    for (const s of v.sources) claimSourceNames.add(s);
  }
  for (const name of claimSourceNames) {
    consulted.push({
      source: name,
      role: 'claim',
      status: 'ok',
      detail: 'the advertised liquidity figure this receipt tests',
    });
  }
  if (snapshots.length > 0) {
    consulted.push({
      source: 'solana-rpc',
      role: 'chain',
      status: 'ok',
      detail: `${snapshots.length} pool vault set(s) read directly from Solana mainnet`,
    });
  }
  const oracleAnswered =
    (buyQuote && !buyQuote.error) || (sellQuote && !sellQuote.error) || (solToToken && !solToToken.error);
  consulted.push({
    source: 'jupiter',
    role: 'oracle',
    status: oracleAnswered ? 'ok' : 'empty',
    detail: oracleAnswered
      ? 'live swap quote - the price a real trade would pay'
      : 'no routable quote for this mint; the execution oracle is unavailable',
  });
  // The SECOND canonical source. It is consulted only when an accusation is
  // about to be made, and it is recorded either way, because an accusation
  // needs both sources to agree and a reader has to be able to see that.
  consulted.push({
    source: 'jupiter-registry',
    role: 'identity',
    status: jupiter.available ? 'ok' : 'unavailable',
    detail: jupiter.method,
  });
  if (curve) {
    // The status must not overstate what was read.
    //
    // MEASURED on 2026-12-08: `getSignaturesForAddress` on the free tiers
    // can answer successfully with an EMPTY array for a pool that has
    // history, so "empty" is only allowed to mean "no history" when a
    // second independent provider said the same thing.
    const status =
      curve.points.length > 0
        ? 'ok'
        : curve.historyStatus === 'empty-corroborated'
          ? 'empty'
          : curve.historyStatus === 'empty-uncorroborated'
            ? 'unavailable'
            : 'unavailable';
    const detail =
      curve.points.length > 0
        ? `${curve.scanned} transaction(s) scanned (${curve.strategy} strategy)`
        : curve.historyStatus === 'empty-corroborated'
          ? curve.historyDetail
          : curve.historyStatus === 'empty-uncorroborated'
            ? `the transaction history of this pool is UNKNOWN, not empty: ${curve.historyDetail}`
            : `the transaction history of this pool could not be read: ${curve.historyDetail}`;
    consulted.push({
      source: 'solana-rpc',
      role: 'history',
      status,
      detail,
    });
  } else {
    consulted.push({
      source: 'solana-rpc',
      role: 'history',
      status: 'unavailable',
      detail:
        opts.curveOmissionReason ??
        'no transaction history was readable for this pool from the endpoints this server could reach',
    });
  }

  // ── methodology: describe what THIS receipt did ──────────────────────────
  //
  // The published methodology must match the receipt it ships with. A receipt
  // without a curve must not claim that a curve was reconstructed.
  const methodology = [
    METHODOLOGY[0]!,
    METHODOLOGY[1]!,
    curve
      ? METHODOLOGY[2]!
      : 'No historical liquidity curve is included in this receipt: the pool\'s transaction history was not read. ' +
        'The verdict below is decided by the pool\'s CURRENT on-chain vault balances.',
    METHODOLOGY[3]!,
    METHODOLOGY[4]!,
  ];

  const generatedAt = new Date().toISOString();

  return {
    version: '1.0',
    generatedAt,
    // A live build measures now, so the measurement time IS the build time.
    measured_at: generatedAt,
    mint,
    symbol: identitySymbol || report.symbol,
    name: identityName || report.name,
    verdict,
    headline,
    summary,
    identity: {
      onChainName: meta?.name,
      onChainSymbol: meta?.symbol,
      metadataPda: meta?.metadataPda,
      creators: meta?.creators,
      canonical: {
        status: identityStatus,
        isCanonical: identityIsCanonical,
        method: identityMethod,
        confidence: identityConfidence,
        impersonates: counterpartEntry
          ? {
              mint: counterpartEntry.mint,
              name: counterpartEntry.name,
              symbol: counterpartEntry.symbol,
              source: counterpartEntry.source,
              proof: counterpartEntry.proof,
              proofLabel: counterpartEntry.proofLabel,
            }
          : undefined,
        secondSource: {
          source: 'jupiter-registry',
          status: jupiter.available ? 'ok' : 'unavailable',
          ticker: jupiter.ticker,
          detail: jupiter.method,
        },
      },
      operator: operator
        ? {
            creator: operator.creator,
            link: operator.link,
            cluster: operator.cluster.id,
            clusterSize: operator.cluster.members.length,
            note: lineageNote(operator.cluster.members.length),
            peers: operator.peers,
          }
        : undefined,
    },
    flags,
    claimed: {
      liquidityUsd: claimedLiquidityUsd,
      priceUsd: displayedPriceUsd,
      sources: claimSources,
    },
    real: {
      depositedUsd,
      heldTokens,
      coverage,
      divergenceRatio,
      selfDenominatedPct,
      peakDepositedUsd,
      peakAt: peakPoint?.timestamp
        ? new Date(peakPoint.timestamp * 1000).toISOString()
        : peakPoint
          ? `slot:${peakPoint.slot}`
          : undefined,
      drainAt: curve?.drain?.timestamp
        ? new Date(curve.drain.timestamp * 1000).toISOString()
        : curve?.drain
          ? `slot:${curve.drain.slot}`
          : undefined,
      drainSlot: curve?.drain?.slot,
      drainSignature: curve?.drain?.signature,
      drainDeltaUsd: curve?.drain?.deltaUsd,
    },
    oracle,
    timeline: {
      points: timelinePoints,
      scanned: curve?.scanned ?? 0,
      unavailable: curve?.unavailable ?? 0,
      truncated: curve?.truncated ?? false,
      strategy: curve?.strategy ?? 'none',
      totalSignatures: curve?.totalSignatures ?? 0,
      /**
       * What the providers said about this pool's history.
       *
       * 'empty-corroborated' - two independent providers each said there is
       * no history, so "no timeline" is a fact.
       * 'empty-uncorroborated' - one provider said so and no second one could
       * be asked, so the history is UNKNOWN. The receipt must not claim the
       * pool never had one.
       */
      historyStatus: curve?.historyStatus ?? 'unavailable',
      historyDetail: curve?.historyDetail ?? '',
    },
    pools: snapshots,
    audited: {
      pool: focusView?.address ?? '',
      dexId: focusView?.dexId ?? '',
      name: focusView?.name ?? '',
      orientation,
      counterpartyOnly: orientation === 'quote',
      candidatePools: views.length,
      baseSidePools: baseSidePools.length,
    },
    evidence,
    provenance: { origin: 'live', measuredAt: generatedAt, consulted, limitations },
    methodology,
    disclaimer: DISCLAIMER,
  };
}

function buildHeadline(x: {
  verdict: Verdict;
  claimedLiquidityUsd: number;
  depositedUsd: number;
  coverage: number;
  divergenceRatio: number;
  impact?: number;
  executablePriceUsd?: number;
  displayedPriceUsd?: number;
  priceDivergence?: number;
  selfDenominatedPct: number;
  identityName?: string;
  identitySymbol?: string;
  canonicalName?: string;
  canonicalConfirmed?: boolean;
  tokenIsCanonical?: boolean;
}): string {
  switch (x.verdict) {
    case 'FAKE_LIQUIDITY':
      if (x.canonicalName && x.canonicalConfirmed) {
        return `Market claims ${fmtUsd(x.claimedLiquidityUsd)} for "${x.identityName}". The pool holds ${fmtUsd(x.depositedUsd)}. This mint is not ${x.canonicalName}.`;
      }
      if (x.selfDenominatedPct > 0.9) {
        return `${fmtUsd(x.claimedLiquidityUsd)} advertised — but ${pct(x.selfDenominatedPct)} of it is the token itself. Only ${fmtUsd(x.depositedUsd)} is real money.`;
      }
      return `Market claims ${fmtUsd(x.claimedLiquidityUsd)}. The pool actually holds ${fmtUsd(x.depositedUsd)}.`;
    case 'UNBACKED_LIQUIDITY':
      // A canonical mint gets the plainest possible sentence: the NUMBER is
      // wrong, the TOKEN is not. The reader must never be able to quote this
      // receipt as an accusation against a real project.
      if (x.tokenIsCanonical) {
        return `${fmtUsd(x.claimedLiquidityUsd)} advertised, ${fmtUsd(x.depositedUsd)} deposited — a finding about this pool, not about the token.`;
      }
      return `${fmtUsd(x.claimedLiquidityUsd)} advertised, ${fmtUsd(x.depositedUsd)} deposited — ${Number.isFinite(x.divergenceRatio) ? fmtRatio(x.divergenceRatio) + ' overstated' : 'unbacked'}.`;
    case 'NO_DEPTH':
      return (
        `${fmtUsd(x.claimedLiquidityUsd)} claimed, but a $1 buy is quoted with an ` +
        `impact of ${impactText(x.impact)} and the pool holds only ${fmtUsd(x.depositedUsd)}.`
      );
    case 'DRAINED':
      return `Pool drained to ${fmtUsd(x.depositedUsd)} while still advertising ${fmtUsd(x.claimedLiquidityUsd)}.`;
    case 'THIN':
      return `Only ${pct(x.coverage)} of the claimed ${fmtUsd(x.claimedLiquidityUsd)} is actually deposited.`;
    case 'CONSISTENT':
      return `${fmtUsd(x.claimedLiquidityUsd)} claimed, ${fmtUsd(x.depositedUsd)} verified on-chain.`;
    default:
      return 'Insufficient on-chain data to form a verdict.';
  }
}

/**
 * The sentence that says what a creator lineage IS.
 *
 * A launchpad, a bridge and a football club all deploy many tokens from one
 * wallet, so a shared creator is NOT evidence of wrongdoing - we measured
 * that, and it is why the lineage block only ever says "these tokens share
 * a deployer".
 *
 * It lives in one place so the JSON receipt, the markdown receipt and the
 * CI check can never drift apart.
 */
export function lineageNote(clusterSize: number): string {
  return (
    `This wallet deployed ${clusterSize} tokens. A shared creator is a lineage, not evidence of ` +
    `wrongdoing: launchpads, bridges and football clubs all deploy many tokens from one wallet. ` +
    `The finding in this receipt is about the pool's vault balances, not about this wallet.`
  );
}

function buildSummary(x: {
  verdict: Verdict;
  claimedLiquidityUsd: number;
  depositedUsd: number;
  coverage: number;
  divergenceRatio: number;
  impact?: number;
  priceDivergence?: number;
  peakDepositedUsd?: number;
  selfDenominatedPct: number;
  flags: string[];
  tokenIsCanonical?: boolean;
}): string {
  const parts: string[] = [];
  parts.push(`claimed ${fmtUsd(x.claimedLiquidityUsd)} vs deposited ${fmtUsd(x.depositedUsd)}`);
  parts.push(`coverage ${pct(x.coverage)}`);
  if (x.tokenIsCanonical) {
    parts.push('canonical token — pool finding only, never an accusation');
  }
  if (x.selfDenominatedPct > 0.5) {
    parts.push(`${pct(x.selfDenominatedPct)} of the claim is the token itself`);
  }
  if (Number.isFinite(x.divergenceRatio) && x.divergenceRatio > 1.5) {
    parts.push(`${fmtRatio(x.divergenceRatio)} overstated`);
  }
  if (x.peakDepositedUsd !== undefined && x.peakDepositedUsd > x.depositedUsd * 1.5) {
    parts.push(`peak ever deposited ${fmtUsd(x.peakDepositedUsd)}`);
  }
  // The impact is printed as the quote API reported it, and the formatter
  // never turns the field's maximum into "a 100% price impact". A receipt
  // that says its $1 buy cost the whole position while its own evidence
  // shows that $1 bought tokens is a receipt that contradicts itself.
  parts.push(`buy price impact ${impactText(x.impact)}`);
  if (x.priceDivergence && x.priceDivergence > 10) {
    parts.push(
      `displayed price ${Math.round(x.priceDivergence).toLocaleString('en-US')}× the executable price`,
    );
  }
  if (x.flags.length) parts.push(x.flags.join(' + '));
  return parts.join(' · ');
}
