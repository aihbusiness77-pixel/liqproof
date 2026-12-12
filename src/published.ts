/**
 * published.ts — the published evidence, as a receipt.
 *
 * WHY THIS EXISTS
 *
 * The hosted server runs on Cloudflare's free tier, and the free Solana RPC
 * endpoints reachable from Cloudflare's shared egress are, MEASURED from the
 * Worker's own edge on 2026-12-07:
 *
 *   solana-mainnet.gateway.tatum.io   5 sequential calls, then HTTP 429
 *                                     with `retry-after: 60` for a minute
 *   solana-rpc.publicnode.com         ~30 ms when it works, ~50% of the time;
 *                                     the misses take 3 s to answer -32005
 *
 * A receipt needs three RPC calls. So the hosted server can build roughly
 * one fresh receipt per minute, and a second request that arrives while the
 * endpoint is closed cannot be served from the chain at all.
 *
 * That is a property of the free tier, not of the evidence. The evidence
 * itself is already published: the dataset the public dashboard is built
 * from is committed to the repository, and 66 of its rows were re-checked
 * against the chain and the canonical index by the test suite.
 *
 * So the hosted server serves the PUBLISHED MEASUREMENT when it cannot make
 * a fresh one - clearly labelled as such. A reader is never left guessing
 * whether the numbers in front of them were measured now or earlier, or
 * where they came from:
 *
 *   • `provenance.origin`      says `published-dataset` or `published-receipt`
 *   • `provenance.measuredAt`  says when the numbers were measured
 *   • `measured_at`            says the same thing at the top level
 *   • `provenance.limitations` spells out that this is not a live read
 *   • the receipt's `methodology` says the same thing in prose
 *
 * MEASURED DEFECT D14, found on 2026-12-09: the first two of those were
 * DOCUMENTED right here and DID NOT EXIST. Across all twenty-seven
 * committed published receipts the count was zero. A promise in a comment
 * is not a field in the payload.
 *
 * WHICH PUBLISHED SOURCE WINS
 *
 * The published receipt set is the committed receipt file when there is one
 * - it carries the timeline, the drain transaction and the identity proof.
 * The committed dataset row is the fallback for a mint that has no receipt
 * file. A live build is available on demand (`?fresh=1` on the HTTP route,
 * `fresh: true` on the MCP tool); it is not the default, because the free
 * RPC endpoints this server can reach are closed most of the time and a
 * reader who asks for a receipt should get one.
 */

import type { Receipt, Verdict } from './receipt.js';
import { parsePublishedCsv } from './csv.js';
/** The dataset the public dashboard is built from. */
export const DEFAULT_DATASET_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/out/dataset.csv';

/**
 * The detail file: the rows of the dataset that were re-verified against
 * the chain, with their flags, their canonical resolution and their vault
 * addresses. It is committed to the repository next to the dataset.
 */
export const DEFAULT_DETAIL_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/data/verified-impersonators.json';

/**
 * The published liquidity curves.
 *
 * MEASURED on 2026-12-07, from the Worker's own edge: Solana's public RPC
 * refuses Cloudflare's shared egress range with HTTP 403, and the free tiers
 * of the alternatives do not serve `getSignaturesForAddress` at all. So the
 * hosted server cannot reconstruct a curve for any mint.
 *
 * The CLI, run from an unrestricted network, can. So the curve is measured
 * once, on a machine that can reach the chain, committed to the repository,
 * and served from here - the same pattern the dataset already uses.
 *
 * A published curve is a DATED measurement. The pool keeps trading, so the
 * current balances move; the curve itself does not. Every entry carries its
 * own `measuredAt`, and that date travels with the answer.
 */
export const DEFAULT_TIMELINES_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/data/timelines.json';

const CSV_VERDICTS: Verdict[] = [
  'FAKE_LIQUIDITY',
  'UNBACKED_LIQUIDITY',
  'NO_DEPTH',
  'DRAINED',
  'THIN',
  'CONSISTENT',
  'NO_ROUTE',
  'UNKNOWN',
];

/** One row of the published dataset. */
interface DatasetRow {
  mint: string;
  symbol: string;
  verdict: Verdict;
  claimedUsd: number;
  depositedUsd: number;
  coverage: number;
  /** A FRACTION (0..1). The CSV column is a percentage; see `src/csv.ts`. */
  selfDenominatedPct: number;
  firstSeen: string;
  lastSeen: string;
  /** when this row's numbers were measured */
  measuredAt: string;
  /**
   * The canonical token this mint is wearing the name of, as the row itself
   * records it ("Bittensor (TAO)"). Empty when the row names none.
   *
   * This is the published counterpart, and it is what makes a TOKEN-level
   * accusation checkable from the published artefacts alone: "this mint's
   * liquidity is fake" is a claim about a token, and to make it somebody
   * has to say WHICH token it is pretending to be.
   */
  impersonates: string;
}

/** The detail record for a re-verified row, when there is one. */
interface DetailRow {
  mint: string;
  name?: string;
  symbol?: string;
  verdict?: Verdict;
  claimed?: number;
  deposited?: number;
  coverage?: number;
  self?: number;
  flags?: string[];
  canonicalName?: string;
  canonicalMint?: string;
  canonicalSymbol?: string;
  proof?: string;
  source?: string;
  confidence?: string;
  canonicalMethod?: string;
  canonicalStatus?: 'canonical' | 'impersonator' | 'unresolved';
  canonicalConfidence?: 'confirmed' | 'symbol-only' | 'visual' | 'unresolved';
  pool?: string;
  vaults?: Array<{
    address: string;
    mint: string;
    side: string;
    amount: string;
    uiAmount: number;
    decimals: number;
  }>;
}

/** Everything the published evidence says about one mint. */
export interface PublishedEvidence {
  mint: string;
  symbol: string;
  verdict: Verdict;
  claimedUsd: number;
  depositedUsd: number;
  coverage: number;
  selfDenominatedPct: number;
  /** when the numbers were measured */
  measuredAt: string;
  firstSeen: string;
  flags: string[];
  /** the canonical token the published row names, if it names one */
  impersonates: string;
  canonical: {
    status: 'canonical' | 'impersonator' | 'unresolved';
    isCanonical: boolean;
    method: string;
    confidence: 'confirmed' | 'symbol-only' | 'visual' | 'unresolved';
    impersonates?: {
      mint: string;
      name: string;
      symbol: string;
      source: string;
      proof: string;
      proofLabel: string;
    };
  };
  vaults: DetailRow['vaults'];
  pool: string;
  name: string;
  source: string;
  detailSource: string;
  /** how many rows of the published dataset could not be read */
  malformedRowsSkipped: number;
}

/**
 * One published liquidity curve.
 *
 * The shape is the receipt's timeline shape, so a consumer does not have to
 * know whether the curve came from the chain just now or from a committed
 * file. What changes is the honesty of the labels: `measuredAt` says when
 * the curve was reconstructed, and the receipt that carries it says in prose
 * that this is a dated measurement.
 */
export interface PublishedTimeline {
  mint: string;
  symbol: string;
  verdict: Verdict;
  claimedUsd: number;
  depositedUsd: number;
  coverage: number;
  selfDenominatedPct: number;
  peakDepositedUsd: number | null;
  peakAt: string | null;
  drainAt: string | null;
  drainSlot: number | null;
  drainSignature: string | null;
  drainDeltaUsd: number | null;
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
     * Whether the pool's history was actually READ.
     *
     * MEASURED DEFECT, found on 2026-12-10: `data/timelines.json` carries
     * this for all nineteen curves (four carried from a receipt, fifteen
     * derived), and the hosted MCP payload DROPPED it - so the rule "an
     * empty signature list is not evidence of no history" was enforced in
     * the published file and lost at the hosted consumer boundary, exactly
     * where a reader would have needed it.
     */
    historyStatus?: 'read' | 'empty-corroborated' | 'empty-uncorroborated' | 'unavailable';
    /** where that status came from: the receipt, or derived from the curve */
    historyStatusSource?: 'receipt' | 'derived';
    /** the evidence behind the status, when there is any */
    historyDetail?: string;
  };
  /** when the curve was reconstructed from the chain */
  measuredAt: string;
}

// ── the isolate-level cache ──────────────────────────────────────────────────

/**
 * The isolate-level cache.
 *
 * MEASURED DEFECT, found on 2026-12-10: the caches were keyed by nothing
 * at all - one dataset, one detail file, one timeline file, whatever the URL
 * was. A process that changed `LIQPROOF_DATASET_URL` (a test, a staging
 * environment, a second deployment) kept serving the artefact it had cached
 * from the PREVIOUS source, and a receipt could carry the wrong verdict or
 * the wrong measurement date with no trace.
 *
 * So every cache is keyed by the complete source URL, and the receipt cache
 * is keyed by both base URLs plus the mint.
 */
interface CacheEntry<T> {
  value: T;
  expires: number;
}

const datasetCache = new Map<string, CacheEntry<{ rows: Map<string, DatasetRow>; malformed: number }>>();
const detailCache = new Map<string, CacheEntry<Map<string, DetailRow>>>();
const timelineCache = new Map<string, CacheEntry<Map<string, PublishedTimeline>>>();

const CACHE_TTL_MS = 6 * 60 * 60_000;

/** How long the published artifacts may take to arrive. */
const FETCH_TIMEOUT_MS = 8_000;

/**
 * Are we running on Cloudflare's edge?
 *
 * The check is deliberately narrow. Node 22 has a `caches` global too, and a
 * test that caches its own loopback responses would serve stale data to
 * itself. Cloudflare's Workers runtime identifies itself, so that is what
 * this looks for.
 */
function isCloudflareWorker(): boolean {
  const g = globalThis as {
    caches?: unknown;
    navigator?: { userAgent?: string };
  };
  return (
    typeof g.caches !== 'undefined' &&
    typeof g.navigator?.userAgent === 'string' &&
    /cloudflare/i.test(g.navigator.userAgent)
  );
}

/**
 * Fetch a published artefact, through the EDGE CACHE when there is one.
 *
 * MEASURED on 2026-12-09, from the deployed Worker: the first request for a
 * published receipt took 519 ms and the ones after it took 181-210 ms. The
 * 519 ms was the fetch of a 122 KB receipt file from `raw.githubusercontent`,
 * and the published set is read on every request that does not hit the
 * isolate cache - which is every request after the isolate is recycled.
 *
 * Cloudflare's Cache API is free, it is already on the edge, and a cached
 * published artefact is a cached MEASUREMENT: the bytes are immutable for
 * as long as the commit they came from is. So they are cached, and the
 * source of truth stays the repository.
 *
 * A cache failure is never a request failure: if anything here throws, the
 * plain fetch is used instead.
 */
/** The shape of the Cache API this file uses. */
interface EdgeCache {
  match: (request: string | URL) => Promise<Response | undefined>;
  put: (request: string | URL, response: Response) => Promise<void>;
}

/** The shape of the Cache API this file uses. */
interface EdgeCacheStorage {
  default?: EdgeCache;
  open?: (name: string) => Promise<EdgeCache>;
}

async function fetchTextCached(url: string): Promise<string | null> {
  if (!isCloudflareWorker()) return fetchText(url);
  try {
    const caches = (globalThis as { caches?: EdgeCacheStorage }).caches;
    // `caches.default` is Cloudflare's own CDN cache. It is the right one
    // here: a NAMED cache is keyed by the Request's headers, and
    // raw.githubusercontent sends `Vary: Accept-Encoding`, so a named cache
    // misses on a manually-built Request. The default cache is keyed by the
    // URL and handles the encoding variants itself - which is what the
    // runtime does when it stores a third-party response.
    const cache = caches?.default ?? (caches?.open ? await caches.open('liqproof-published-v1') : null);
    if (!cache) return fetchText(url);

    const hit = await cache.match(url);
    if (hit) return await hit.text();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          accept: 'text/csv,application/json,text/plain',
          'user-agent': 'liqproof/0.1 (+read-only on-chain receipts)',
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      // The clone is stored, the original is read. If the store fails the
      // reader still gets the text.
      await cache.put(url, res.clone());
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return fetchText(url);
  }
}

function num(s: string | undefined): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

async function fetchText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        accept: 'text/csv,application/json,text/plain',
        'user-agent': 'liqproof/0.1 (+read-only on-chain receipts)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The published dataset, parsed.
 *
 * A malformed row is skipped and counted, never guessed at: the published
 * CSV is the same artifact the public dashboard is built from, so a row that
 * cannot be read is a defect in the artifact, not something to paper over.
 *
 * THE PARSER IS SHARED. `src/csv.ts` holds the one parser, and it reads by
 * HEADER NAME. That is not tidiness: defect D11 (measured 2026-12-09) was
 * exactly this code reading the dataset by POSITION, so a reader that
 * counted columns rejected every row of the committed twelve-column file
 * and the hosted server answered "total: 0, fake: 0" for a dataset of
 * sixty-six rows with five accusatory ones.
 */
async function loadDataset(url: string): Promise<Map<string, DatasetRow>> {
  const cached = datasetCache.get(url);
  if (cached && Date.now() < cached.expires) return cached.value.rows;
  const text = await fetchTextCached(url);
  if (text === null) {
    // A failed fetch must not wipe a good earlier copy.
    if (cached) return cached.value.rows;
    return new Map();
  }

  const { rows: parsed, skipped } = parsePublishedCsv(text);
  const rows = new Map<string, DatasetRow>();
  let malformed = skipped;
  for (const row of parsed) {
    const verdict = row.verdict as Verdict;
    if (!row.mint || !CSV_VERDICTS.includes(verdict)) {
      malformed++;
      continue;
    }
    rows.set(row.mint, {
      mint: row.mint,
      symbol: row.symbol,
      verdict,
      claimedUsd: row.claimedUsd,
      depositedUsd: row.depositedUsd,
      coverage: row.coverage,
      // A FRACTION, because the CSV column is a percentage and every
      // consumer of this number wants a fraction. See defect D13.
      selfDenominatedPct: row.selfDenominatedPct,
      firstSeen: row.firstSeenIso,
      lastSeen: row.lastSeenIso,
      // `measured_at` is the row's own date. The old code fell back to
      // `last_seen_iso`, which is the same fact for an unpatched row but
      // NOT the same fact for a row that was re-measured.
      measuredAt: row.measuredAt || row.lastSeenIso || row.firstSeenIso,
      impersonates: row.impersonates ?? '',
    });
  }

  datasetCache.set(url, { value: { rows, malformed }, expires: Date.now() + CACHE_TTL_MS });
  return rows;
}

/**
 * How many rows of ONE published dataset could not be read.
 *
 * MEASURED DEFECT, found on 2026-12-10: the loader parsed the CSV, counted
 * the rows it had to skip, and then threw the count away - it always stored
 * `malformed: 0`. A malformed published row could therefore disappear from
 * the hosted path with no number and no limitation, while the MCP reader
 * (which has its own loader) reported the same file honestly. The count is
 * part of the artefact now, and it travels with the answer.
 *
 * The count belongs to the DATASET, not to the process. The old accessor
 * returned the largest count seen in any cached dataset, so after one
 * malformed source had been read, every later receipt - including receipts
 * from a clean source - said that rows had been skipped. The number now
 * comes from the cache entry for the exact source URL.
 */
export function publishedDatasetMalformed(datasetUrl: string): number {
  return datasetCache.get(datasetUrl)?.value.malformed ?? 0;
}

/** The re-verified detail rows, parsed. */
async function loadDetails(url: string): Promise<Map<string, DetailRow>> {
  const cached = detailCache.get(url);
  if (cached && Date.now() < cached.expires) return cached.value;

  const text = await fetchTextCached(url);
  if (text === null) {
    if (cached) return cached.value;
    return new Map();
  }

  const out = new Map<string, DetailRow>();
  try {
    const parsed = JSON.parse(text);
    const list: DetailRow[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.results)
        ? parsed.results
        : [];
    for (const row of list) {
      if (row && typeof row.mint === 'string' && row.mint) out.set(row.mint, row);
    }
  } catch {
    // A malformed detail file means "no detail", never "guessed detail".
  }

  detailCache.set(url, { value: out, expires: Date.now() + CACHE_TTL_MS });
  return out;
}

/**
 * The published curves, parsed.
 *
 * A malformed file means "no published curves", never a guessed curve. The
 * loader never invents a point, never fills a gap and never reorders the
 * series: a curve that cannot be read is not a curve.
 */
async function loadTimelines(url: string): Promise<Map<string, PublishedTimeline>> {
  const cached = timelineCache.get(url);
  if (cached && Date.now() < cached.expires) return cached.value;

  const text = await fetchTextCached(url);
  if (text === null) {
    if (cached) return cached.value;
    return new Map();
  }

  const out = new Map<string, PublishedTimeline>();
  try {
    const parsed = JSON.parse(text);
    const list = parsed?.timelines;
    if (list && typeof list === 'object') {
      for (const [mint, entry] of Object.entries(list as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object') continue;
        const t = entry as Partial<PublishedTimeline>;
        if (typeof t.mint !== 'string' || !t.mint) continue;
        if (!t.timeline || !Array.isArray(t.timeline.points)) continue;
        out.set(mint, {
          mint: t.mint,
          symbol: t.symbol ?? '',
          verdict: (t.verdict ?? 'UNKNOWN') as Verdict,
          claimedUsd: num(String(t.claimedUsd ?? 0)),
          depositedUsd: num(String(t.depositedUsd ?? 0)),
          coverage: num(String(t.coverage ?? 0)),
          selfDenominatedPct: num(String(t.selfDenominatedPct ?? 0)),
          peakDepositedUsd: t.peakDepositedUsd ?? null,
          peakAt: t.peakAt ?? null,
          drainAt: t.drainAt ?? null,
          drainSlot: t.drainSlot ?? null,
          drainSignature: t.drainSignature ?? null,
          drainDeltaUsd: t.drainDeltaUsd ?? null,
          timeline: {
            points: t.timeline.points as PublishedTimeline['timeline']['points'],
            scanned: t.timeline.scanned ?? 0,
            unavailable: t.timeline.unavailable ?? 0,
            truncated: t.timeline.truncated === true,
            strategy: t.timeline.strategy ?? '',
            totalSignatures: t.timeline.totalSignatures ?? 0,
            // The history status is part of the published curve and travels
            // with it. Dropping it here would throw away the difference
            // between "this pool has no history" and "this pool's history
            // could not be read", which is a distinction the whole tool is
            // built on.
            historyStatus: t.timeline.historyStatus,
            historyStatusSource: t.timeline.historyStatusSource,
            historyDetail: t.timeline.historyDetail,
          },
          measuredAt: t.measuredAt ?? '',
        });
      }
    }
  } catch {
    // A malformed timeline file means "no published curves", never "guessed
    // curves".
  }

  timelineCache.set(url, { value: out, expires: Date.now() + CACHE_TTL_MS });
  return out;
}

/**
 * The published curve for one mint, or null when there is none.
 *
 * Null is a real answer and must be reported as one: it means "this mint's
 * history has not been reconstructed and published", NOT "this mint has no
 * history". The hosted server says which one it is.
 */
export async function fetchPublishedTimeline(
  mint: string,
  opts: { timelinesUrl?: string } = {},
): Promise<PublishedTimeline | null> {
  const url = opts.timelinesUrl ?? process.env.LIQPROOF_TIMELINES_URL ?? DEFAULT_TIMELINES_URL;
  const timelines = await loadTimelines(url);
  return timelines.get(mint) ?? null;
}

/**
 * The committed RECEIPT FILES.
 *
 * The dataset row is a summary; a receipt file is the whole evidence - the
 * timeline, the drain transaction, the identity proof, the vault addresses.
 * The hosted server serves the receipt file when there is one, so that the
 * receipt it hands a reader is the same artefact a judge can download from
 * the repository and check byte for byte.
 */
export const DEFAULT_RECEIPTS_BASE_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/data/receipts';

/**
 * The receipt files that sit beside the published dataset.
 *
 * Four mints have a receipt in `out/` and not in `data/receipts/`; they are
 * the rows the dataset names. Both sets are tried, and the newer generation
 * wins - see `scripts/reconcile-published-receipts.mjs`, which keeps the two
 * directories in step so the two can never disagree.
 */
export const DEFAULT_OUT_RECEIPTS_BASE_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/out';

const receiptFileCache = new Map<string, { value: PublishedReceiptLookup; expires: number }>();

/**
 * The identity fact a published receipt file carried when it was REFUSED.
 *
 * Only ONE fact is carried across: whether the file says this mint IS the
 * canonical token. MEASURED DEFECT, found by the second 2026-12-12
 * adversarial review: a file that accused the canonical token was refused,
 * and the server then fell back to the DATASET row for the same mint - a row
 * whose own identity evidence was missing - and served the accusation
 * anyway. The accusation came back through the other door.
 *
 * So the file's identity evidence is inherited by the fallback: a mint that
 * one published artefact resolves to the canonical token is not accused by
 * another published artefact that says nothing about it.
 */
export interface PublishedIdentityEvidence {
  /** the canonical status the refused file carried */
  canonicalStatus: 'canonical' | 'impersonator' | 'unresolved';
  /** why the file was refused */
  reason: string;
}

/** What the published receipt files say about one mint. */
export interface PublishedReceiptLookup {
  /** the receipt, when a file passed every check */
  receipt: Receipt | null;
  /** the identity evidence of a file that was refused, when there was one */
  rejected: PublishedIdentityEvidence | null;
}

/**
 * The published receipt for one mint, or null when there is none.
 *
 * Null is a real answer: it means "this mint's receipt has not been
 * published", NOT "this mint has nothing to say". The caller decides what to
 * do about it - the hosted server falls back to a live build.
 *
 * A published receipt file is normalised on the way out, so that EVERY
 * receipt this server serves carries the same three facts:
 *
 *   • `measured_at`             - when the numbers were measured
 *   • `provenance.origin`       - 'published-receipt'
 *   • `provenance.measuredAt`   - the same date
 *
 * The committed files predate those fields, so a file that lacks them gets
 * them filled in from its own `generatedAt`, which for a published receipt
 * IS the moment it was measured.
 */
export async function fetchPublishedReceipt(
  mint: string,
  opts: { receiptsBaseUrl?: string; outBaseUrl?: string } = {},
): Promise<Receipt | null> {
  return (await lookupPublishedReceipt(mint, opts)).receipt;
}

/**
 * The published receipt for one mint, AND the identity evidence of a file
 * that was refused.
 *
 * The caller needs both: the receipt to serve, and the evidence to carry
 * into the fallback so a refused accusation cannot come back through the
 * dataset path.
 */
export async function lookupPublishedReceipt(
  mint: string,
  opts: { receiptsBaseUrl?: string; outBaseUrl?: string } = {},
): Promise<PublishedReceiptLookup> {
  const bases = [
    opts.receiptsBaseUrl ?? process.env.LIQPROOF_RECEIPTS_BASE_URL ?? DEFAULT_RECEIPTS_BASE_URL,
    opts.outBaseUrl ?? process.env.LIQPROOF_OUT_RECEIPTS_BASE_URL ?? DEFAULT_OUT_RECEIPTS_BASE_URL,
  ];
  // The cache is keyed by BOTH base URLs and the mint, so a process that
  // points at a different set of receipt files cannot be served the old
  // one's receipt for the same mint.
  const cacheKey = `${bases[0]}|${bases[1]}|${mint}`;
  const cached = receiptFileCache.get(cacheKey);
  if (cached && Date.now() < cached.expires) return cached.value;

  // The identity evidence of a file that was read for this mint and refused.
  let rejected: PublishedIdentityEvidence | null = null;

  for (const base of bases) {
    const url = `${base.replace(/\/+$/, '')}/${mint}.json`;
    const text = await fetchTextCached(url);
    if (text === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    const receipt = parsed as Partial<Receipt> | null;
    if (!receipt || typeof receipt !== 'object') continue;
    // A receipt that is not about this mint is not this mint's receipt.
    if (receipt.mint !== mint) continue;
    if (typeof receipt.verdict !== 'string') continue;
    // An unknown verdict is not a verdict.
    const verdict = receipt.verdict as Verdict;
    if (!CSV_VERDICTS.includes(verdict)) continue;

    /**
     * The accusation gate applies to the RECEIPT FILE too.
     *
     * MEASURED DEFECT, found by the 2026-12-12 adversarial review: the
     * dataset path applied `publishedAccusationGate`, but the receipt-file
     * path - the one the hosted server serves BY DEFAULT - returned the
     * committed file before anything checked it. A committed file is
     * exactly the thing that can drift, which is the project's own
     * rationale for gating the dataset.
     *
     * A file that fails its own gate is NOT served: the caller falls
     * through to the dataset path, which applies the same gate and
     * regenerates the text, or to a live build. Serving it with the verdict
     * patched but the headline left alone would put a contradiction inside
     * one artefact - the exact thing this product exists to prevent.
     */
    const canonicalStatus = receipt.identity?.canonical?.status ?? 'unresolved';
    const hasNamedCounterpart = Boolean(
      receipt.identity?.canonical?.impersonates?.name ||
        receipt.identity?.canonical?.impersonates?.mint,
    );
    const gate = publishedAccusationGate({ verdict, canonicalStatus, hasNamedCounterpart });
    if (gate.servedVerdict !== verdict) {
      rejected = {
        canonicalStatus,
        reason:
          'the file carries an accusation the published accusation gate does not allow, so it was not served',
      };
      continue;
    }

    /**
     * The gate checks the VERDICT, but the file carries more than a verdict:
     * a headline, flags and an identity block. MEASURED DEFECT, found by the
     * second 2026-12-12 adversarial review: a file with a non-accusatory
     * verdict could still carry an accusing headline and an IMPERSONATION
     * flag against the canonical token, and was served untouched.
     *
     * A file that says the mint IS canonical may not carry an impersonation
     * flag at all. The dataset path cannot have this problem, because it
     * regenerates the text from the gated fields.
     */
    const accusingFlag = (receipt.flags ?? []).some((f) =>
      /IMPERSONATION|TICKER_COLLISION/.test(String(f)),
    );
    if (canonicalStatus === 'canonical' && accusingFlag) {
      rejected = {
        canonicalStatus,
        reason:
          'the file carries an impersonation flag against a mint it also resolves to the canonical token',
      };
      continue;
    }

    /**
     * And it must have the shape the readers dereference. A file missing
     * `identity`, `canonical`, `claimed` or `real` renders fine as JSON and
     * crashes as Markdown - MEASURED in the same review.
     */
    const shapeOk =
      (canonicalStatus === 'canonical' ||
        canonicalStatus === 'impersonator' ||
        canonicalStatus === 'unresolved') &&
      typeof receipt.claimed === 'object' &&
      receipt.claimed !== null &&
      typeof receipt.claimed.liquidityUsd === 'number' &&
      typeof receipt.real === 'object' &&
      receipt.real !== null &&
      typeof receipt.real.depositedUsd === 'number';
    if (!shapeOk) {
      rejected = {
        canonicalStatus,
        reason: 'the file does not have the shape a receipt reader dereferences',
      };
      continue;
    }

    const measuredAt = receipt.measured_at ?? receipt.generatedAt ?? '';
    const normalised: Receipt = {
      ...(receipt as Receipt),
      measured_at: measuredAt,
      provenance: {
        ...(receipt.provenance ?? { consulted: [], limitations: [] }),
        origin: receipt.provenance?.origin ?? 'published-receipt',
        measuredAt: receipt.provenance?.measuredAt ?? measuredAt,
      },
    };
    receiptFileCache.set(cacheKey, {
      value: { receipt: normalised, rejected: null },
      expires: Date.now() + CACHE_TTL_MS,
    });
    return { receipt: normalised, rejected: null };
  }

  receiptFileCache.set(cacheKey, {
    value: { receipt: null, rejected },
    expires: Date.now() + CACHE_TTL_MS,
  });
  return { receipt: null, rejected };
}

/**
 * The published evidence for one mint, or null when the dataset does not
 * cover it.
 */
export async function fetchPublishedEvidence(
  mint: string,
  opts: { datasetUrl?: string; detailUrl?: string } = {},
): Promise<PublishedEvidence | null> {
  const datasetUrl = opts.datasetUrl ?? process.env.LIQPROOF_DATASET_URL ?? DEFAULT_DATASET_URL;
  const detailUrl = opts.detailUrl ?? DEFAULT_DETAIL_URL;

  const rows = await loadDataset(datasetUrl);
  const row = rows.get(mint);
  if (!row) return null;

  const details = await loadDetails(detailUrl);
  const detail = details.get(mint);

  const canonical: PublishedEvidence['canonical'] = detail?.canonicalStatus
    ? {
        status: detail.canonicalStatus,
        isCanonical: detail.canonicalStatus === 'canonical',
        method: detail.canonicalMethod ?? '',
        confidence: detail.canonicalConfidence ?? 'unresolved',
        impersonates:
          detail.canonicalStatus === 'impersonator' && detail.canonicalMint
            ? {
                mint: detail.canonicalMint,
                name: detail.canonicalName ?? '',
                symbol: detail.canonicalSymbol ?? '',
                source: detail.source ?? 'coingecko-platform',
                proof: detail.proof ?? '',
                proofLabel: detail.proof
                  ? `CoinGecko — ${detail.canonicalName ?? ''} (${detail.canonicalSymbol ?? ''})`
                  : '',
              }
            : undefined,
      }
    : {
        status: 'unresolved',
        isCanonical: false,
        method:
          'this published row carries no detailed canonical resolution; the canonical index is consulted ' +
          'only by a live build, so no impersonation finding can be made from this row' +
          (row.impersonates
            ? `. The row itself names ${row.impersonates} as the token this mint imitates, and the receipt ` +
              'file published beside it carries the resolution'
            : ''),
        confidence: 'unresolved',
      };

  const malformed = publishedDatasetMalformed(datasetUrl);

  return {
    mint: row.mint,
    symbol: row.symbol || detail?.symbol || '',
    verdict: row.verdict,
    claimedUsd: row.claimedUsd,
    depositedUsd: row.depositedUsd,
    coverage: row.coverage,
    selfDenominatedPct: row.selfDenominatedPct,
    measuredAt: row.measuredAt || row.lastSeen || row.firstSeen,
    firstSeen: row.firstSeen,
    flags: detail?.flags ?? [],
    impersonates: row.impersonates,
    canonical,
    vaults: detail?.vaults ?? [],
    pool: detail?.pool ?? '',
    name: detail?.name ?? '',
    source: datasetUrl,
    detailSource: detailUrl,
    malformedRowsSkipped: malformed,
  };
}

/**
 * The gate the PUBLISHED path applies before it serves an accusation.
 *
 * MEASURED DEFECT, found on 2026-12-10. The live engine routes every
 * accusatory verdict through `accusationGate`, but the published path
 * copied the CSV's verdict straight into the receipt: it never checked that
 * the mint is not the canonical token, and it never checked that a
 * token-level accusation names a counterpart. A published row is a COMMITTED
 * file, and a committed file is exactly the thing that can drift, so the
 * path that serves it has to check the gate itself rather than trust that
 * the file was written by a correct engine.
 *
 * THE RULE, and it is asymmetric on purpose:
 *
 *   • POSITIVE evidence of a false accusation blocks it. If the published
 *     artefacts say the mint IS the canonical token, the verdict is
 *     downgraded to UNBACKED_LIQUIDITY and the receipt says why.
 *   • The ABSENCE of corroboration does not block it. A published row with
 *     no detailed resolution beside it is still the measurement the project
 *     published, and the CI assertion re-derives every accusatory row from
 *     the chain and the index on every push. Silently downgrading a
 *     published finding because a second file is missing would make the
 *     hosted server disagree with the dataset, which is its own kind of
 *     dishonesty.
 *
 * The token-level rule is the one the engine uses: FAKE_LIQUIDITY and
 * NO_DEPTH name the TOKEN's own market, so they need a NAMED counterpart.
 * DRAINED is about a pool and a transaction and does not.
 */
export interface PublishedGateResult {
  /** the verdict as published */
  publishedVerdict: Verdict;
  /** the verdict as served, after the gate */
  servedVerdict: Verdict;
  /** why the verdict was changed, when it was */
  downgradedBecause: string;
  /** what the gate checked */
  checked: string[];
}

const TOKEN_LEVEL_VERDICTS = new Set<Verdict>(['FAKE_LIQUIDITY', 'NO_DEPTH']);

export function publishedAccusationGate(input: {
  verdict: Verdict;
  canonicalStatus: 'canonical' | 'impersonator' | 'unresolved';
  hasNamedCounterpart: boolean;
}): PublishedGateResult {
  const checked: string[] = [];
  let servedVerdict = input.verdict;
  let downgradedBecause = '';

  const isAccusatory =
    input.verdict === 'FAKE_LIQUIDITY' ||
    input.verdict === 'NO_DEPTH' ||
    input.verdict === 'DRAINED';

  if (!isAccusatory) {
    return {
      publishedVerdict: input.verdict,
      servedVerdict: input.verdict,
      downgradedBecause: '',
      checked: ['the verdict makes no accusation, so the accusation gate does not apply'],
    };
  }

  checked.push('the verdict is accusatory, so the accusation gate applies');

  if (input.canonicalStatus === 'canonical') {
    servedVerdict = 'UNBACKED_LIQUIDITY';
    downgradedBecause =
      'the published artefacts resolve this mint to the canonical token, so a real project is never accused';
  } else {
    checked.push(
      `the published artefacts do not resolve this mint to the canonical token (status: ${input.canonicalStatus})`,
    );
  }

  if (servedVerdict === input.verdict && TOKEN_LEVEL_VERDICTS.has(input.verdict)) {
    if (!input.hasNamedCounterpart) {
      servedVerdict = 'UNBACKED_LIQUIDITY';
      downgradedBecause =
        'this finding names the token\'s own market, and no canonical token is named for it, ' +
        'so there is no identity claim to make and the finding stays about the pool';
    } else {
      checked.push('a named canonical counterpart is published beside the row');
    }
  }

  if (servedVerdict === input.verdict && input.verdict === 'DRAINED') {
    checked.push(
      'DRAINED is a fact about a pool and a transaction, so it does not need a named counterpart',
    );
  }

  return {
    publishedVerdict: input.verdict,
    servedVerdict,
    downgradedBecause,
    checked,
  };
}

/**
 * Turn the published evidence into a receipt.
 *
 * The shape is the receipt shape, so a consumer does not have to know which
 * source it is looking at. What changes is the honesty of the labels: the
 * origin, the measurement time and the limitations all say that these are
 * the published numbers, not a read that happened just now.
 *
 * `inherited` is the identity evidence of a published RECEIPT FILE that was
 * refused for this mint. MEASURED DEFECT, found by the second 2026-12-12
 * adversarial review: a file that accused the canonical token was refused,
 * and the server then served the DATASET row for the same mint - whose own
 * identity evidence was missing - with the accusation back on it. The
 * accusation came back through the other door. So when a refused file says
 * the mint IS the canonical token, this receipt says so too, and the gate
 * downgrades the verdict to the pool finding.
 */
export function publishedReceipt(
  evidence: PublishedEvidence,
  inherited?: PublishedIdentityEvidence | null,
): Receipt {
  const {
    mint,
    symbol,
    verdict,
    claimedUsd,
    depositedUsd,
    coverage,
    selfDenominatedPct,
    measuredAt,
    flags,
    impersonates,
    canonical,
    vaults,
    pool,
    source,
    detailSource,
    malformedRowsSkipped,
  } = evidence;

  /**
   * The gate runs BEFORE the receipt is written, not after. A published
   * accusation that the published artefacts contradict is downgraded to the
   * pool finding, and the receipt says why in plain words.
   *
   * The canonical status the gate sees is the one this evidence carries, or
   * the one a REFUSED receipt file carried for the same mint. A refused file
   * that says the mint IS the canonical token is positive evidence, and the
   * dataset path must not contradict it by omission.
   */
  const inheritedCanonical = inherited?.canonicalStatus === 'canonical';
  const canonicalStatus: 'canonical' | 'impersonator' | 'unresolved' = inheritedCanonical
    ? 'canonical'
    : canonical.status;
  const canonicalBlock = inheritedCanonical
    ? {
        ...canonical,
        status: 'canonical' as const,
        isCanonical: true,
        method:
          'the published receipt file for this mint resolves it to the canonical token, so no accusation can be made against it',
        impersonates: undefined,
      }
    : canonical;
  const gate = publishedAccusationGate({
    verdict,
    canonicalStatus,
    hasNamedCounterpart: !!(impersonates || canonical.impersonates?.name),
  });
  const servedVerdict = gate.servedVerdict;
  const servedFlags =
    servedVerdict === verdict ? flags : flags.filter((f) => !/IMPERSONATION|VISUAL_IMPERSONATION/.test(f));

  const divergenceRatio = depositedUsd > 0 ? claimedUsd / depositedUsd : Infinity;
  // Infinity serialises as `null` in JSON, so a consumer must treat a
  // non-finite value OR null as "unbounded", never as zero.

  const headline = `${symbol || mint} — ${servedVerdict}: $${claimedUsd.toFixed(2)} advertised, $${depositedUsd.toFixed(2)} actually deposited.`;

  const summary =
    `claimed $${claimedUsd.toFixed(2)} vs deposited $${depositedUsd.toFixed(2)} · ` +
    `coverage ${(coverage * 100).toPrecision(3)}% · ` +
    // `selfDenominatedPct` is a FRACTION everywhere in this codebase (see
    // `src/receipt.ts`), and the CSV column it came from is a percentage.
    // The conversion happens in `src/csv.ts`. Printing the fraction as if it
    // were a percentage is defect D13: it printed "9999.998%" and it made
    // the flag thresholds fire on a number 100 times too large.
    `${(selfDenominatedPct * 100).toFixed(2)}% of the claim is the token itself` +
    (servedFlags.length ? ` · ${servedFlags.join(' + ')}` : '') +
    ` · measured ${measuredAt} from the published dataset`;

  return {
    version: '1.0',
    generatedAt: new Date().toISOString(),
    // The measurement time is the ROW's date, not the moment this receipt
    // was rendered. A receipt rendered today from a row measured last week
    // must say last week.
    measured_at: measuredAt,
    mint,
    symbol,
    name: evidence.name || undefined,
    verdict: servedVerdict,
    headline,
    summary,
    identity: {
      onChainSymbol: symbol || undefined,
      canonical: canonicalBlock,
      operator: undefined,
    },
    flags: servedFlags,
    claimed: {
      liquidityUsd: claimedUsd,
      priceUsd: 0,
      sources: [],
    },
    real: {
      depositedUsd,
      heldTokens: 0,
      coverage,
      divergenceRatio,
      selfDenominatedPct,
    },
    oracle: {},
    timeline: {
      points: [],
      scanned: 0,
      unavailable: 0,
      truncated: false,
      strategy: 'published-dataset',
      totalSignatures: 0,
      historyStatus: 'unavailable',
      historyDetail:
        'this receipt was served from the published dataset, which carries no transaction history; ' +
        'the history is UNKNOWN here, not empty',
    },
    pools: [],
    audited: {
      pool,
      dexId: '',
      name: '',
      orientation: 'unknown',
      counterpartyOnly: false,
      candidatePools: 0,
      baseSidePools: 0,
    },
    evidence: [
      { kind: 'dataset', url: source, label: 'published dataset (committed to the repository)' },
      ...(flags.length
        ? [{ kind: 'verification', url: detailSource, label: 're-verified detail row' }]
        : []),
    ],
    provenance: {
      origin: 'published-dataset' as const,
      measuredAt,
      consulted: [
        {
          source: 'published dataset',
          role: 'claim' as const,
          status: 'ok' as const,
          detail: `the row for ${mint} in the committed dataset, measured ${measuredAt}`,
        },
        ...(flags.length
          ? [
              {
                source: 're-verified detail rows',
                role: 'chain' as const,
                status: 'ok' as const,
                detail: 'the row was re-checked against the chain and the canonical index',
              },
            ]
          : []),
        {
          source: 'accusation gate',
          role: 'identity' as const,
          status: servedVerdict === verdict ? ('ok' as const) : ('blocked' as const),
          detail:
            servedVerdict === verdict
              ? `the published row was checked before it was served: ${gate.checked.join('; ')}`
              : `the published row carried ${verdict}, and the accusation gate downgraded it to ${servedVerdict} because ${gate.downgradedBecause}`,
        },
      ],
      limitations: [
        'These numbers are the PUBLISHED measurement from ' +
          measuredAt +
          ', not a read taken at this moment. The free RPC endpoints this server can reach are ' +
          'rate-limited (measured: five calls per minute, then HTTP 429 for sixty seconds), so the ' +
          'server served the committed dataset rather than failing.',
        'The pool-level detail, the transaction timeline and the executable-price oracle are not part ' +
          'of a published row. Run `npx liqproof receipt ' +
          mint +
          '` on a machine with a working RPC for a full live receipt.',
        ...(gate.downgradedBecause
          ? [
              `The published row carried the verdict ${gate.publishedVerdict}, and the accusation gate ` +
                `downgraded it to ${gate.servedVerdict} before it was served, because ${gate.downgradedBecause}.`,
            ]
          : []),
        ...(malformedRowsSkipped > 0
          ? [
              `${malformedRowsSkipped} row(s) of the published dataset could not be read and were skipped. ` +
                'A row that cannot be read is never guessed at.',
            ]
          : []),
      ],
    },
    methodology: [
      'This receipt was served from the published dataset, which is committed to the public repository and is the same artifact the public dashboard is built from.',
      `It reports the measurement made at ${measuredAt}: claimed liquidity $${claimedUsd.toFixed(2)} against $${depositedUsd.toFixed(2)} actually deposited in the pool's quote-side vault.`,
      'It is NOT a live chain read. A live receipt, built by the npm CLI, reads the vaults directly and is labelled `provenance.origin: live`.',
    ],
    disclaimer:
      'LIQPROOF reports on-chain measurements only. It does not issue investment advice or legal conclusions. ' +
      'Values are derived from public chain state at the stated time and may differ from the state at the time of reading.',
  };
}
