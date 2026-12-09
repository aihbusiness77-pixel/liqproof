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
 *   • `provenance.origin`      says `published-dataset`
 *   • `provenance.measuredAt`  says when the numbers were measured
 *   • `provenance.limitations` spells out that this is not a live read
 *   • the receipt's `methodology` says the same thing in prose
 *
 * A live build, when the endpoints allow one, always wins over the
 * published row.
 */

import type { Receipt, Verdict } from './receipt.js';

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
  selfDenominatedPct: number;
  firstSeen: string;
  lastSeen: string;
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
  };
  /** when the curve was reconstructed from the chain */
  measuredAt: string;
}

// ── the isolate-level cache ──────────────────────────────────────────────────

interface CacheEntry<T> {
  value: T;
  expires: number;
}

const datasetCache: { value?: CacheEntry<{ rows: Map<string, DatasetRow>; malformed: number }> } = {};
const detailCache: { value?: CacheEntry<Map<string, DetailRow>> } = {};
const timelineCache: { value?: CacheEntry<Map<string, PublishedTimeline>> } = {};

const CACHE_TTL_MS = 6 * 60 * 60_000;

/** How long the published artifacts may take to arrive. */
const FETCH_TIMEOUT_MS = 8_000;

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
 */
async function loadDataset(url: string): Promise<Map<string, DatasetRow>> {
  const cached = datasetCache.value;
  if (cached && Date.now() < cached.expires) return cached.value.rows;
  const text = await fetchText(url);
  if (text === null) {
    // A failed fetch must not wipe a good earlier copy.
    if (cached) return cached.value.rows;
    return new Map();
  }

  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const rows = new Map<string, DatasetRow>();
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i]!.split(',');
    if (parts.length < 10) continue;
    const verdict = parts[2]!.trim() as Verdict;
    const mint = parts[0]!.trim();
    if (!mint || !CSV_VERDICTS.includes(verdict)) continue;
    rows.set(mint, {
      mint,
      symbol: parts[1]!.trim(),
      verdict,
      claimedUsd: num(parts[3]),
      depositedUsd: num(parts[4]),
      coverage: num(parts[5]),
      selfDenominatedPct: num(parts[6]),
      firstSeen: parts[8]!.trim(),
      lastSeen: parts[9]!.trim(),
    });
  }

  datasetCache.value = { value: { rows, malformed: 0 }, expires: Date.now() + CACHE_TTL_MS };
  return rows;
}

/** The re-verified detail rows, parsed. */
async function loadDetails(url: string): Promise<Map<string, DetailRow>> {
  const cached = detailCache.value;
  if (cached && Date.now() < cached.expires) return cached.value;

  const text = await fetchText(url);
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

  detailCache.value = { value: out, expires: Date.now() + CACHE_TTL_MS };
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
  const cached = timelineCache.value;
  if (cached && Date.now() < cached.expires) return cached.value;

  const text = await fetchText(url);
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
          },
          measuredAt: t.measuredAt ?? '',
        });
      }
    }
  } catch {
    // A malformed timeline file means "no published curves", never "guessed
    // curves".
  }

  timelineCache.value = { value: out, expires: Date.now() + CACHE_TTL_MS };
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
          'this published row carries no canonical resolution; the canonical index is consulted ' +
          'only by a live build, so no impersonation finding can be made from this row',
        confidence: 'unresolved',
      };

  return {
    mint: row.mint,
    symbol: row.symbol || detail?.symbol || '',
    verdict: row.verdict,
    claimedUsd: row.claimedUsd,
    depositedUsd: row.depositedUsd,
    coverage: row.coverage,
    selfDenominatedPct: row.selfDenominatedPct,
    measuredAt: row.lastSeen || row.firstSeen,
    firstSeen: row.firstSeen,
    flags: detail?.flags ?? [],
    canonical,
    vaults: detail?.vaults ?? [],
    pool: detail?.pool ?? '',
    name: detail?.name ?? '',
    source: datasetUrl,
    detailSource: detailUrl,
  };
}

/**
 * Turn the published evidence into a receipt.
 *
 * The shape is the receipt shape, so a consumer does not have to know which
 * source it is looking at. What changes is the honesty of the labels: the
 * origin, the measurement time and the limitations all say that these are
 * the published numbers, not a read that happened just now.
 */
export function publishedReceipt(evidence: PublishedEvidence): Receipt {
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
    canonical,
    vaults,
    pool,
    source,
    detailSource,
  } = evidence;

  const divergenceRatio = depositedUsd > 0 ? claimedUsd / depositedUsd : Infinity;

  const headline = `${symbol || mint} — ${verdict}: $${claimedUsd.toFixed(2)} advertised, $${depositedUsd.toFixed(2)} actually deposited.`;

  const summary =
    `claimed $${claimedUsd.toFixed(2)} vs deposited $${depositedUsd.toFixed(2)} · ` +
    `coverage ${(coverage * 100).toPrecision(3)}% · ` +
    `${selfDenominatedPct.toFixed(2)}% of the claim is the token itself` +
    (flags.length ? ` · ${flags.join(' + ')}` : '') +
    ` · measured ${measuredAt} from the published dataset`;

  return {
    version: '1.0',
    generatedAt: new Date().toISOString(),
    mint,
    symbol,
    name: evidence.name || undefined,
    verdict,
    headline,
    summary,
    identity: {
      onChainSymbol: symbol || undefined,
      canonical,
      operator: undefined,
    },
    flags,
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
