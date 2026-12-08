/**
 * canonical.ts — resolve the REAL token behind a name or ticker.
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 *
 * LIQPROOF makes accusations. On 2026-12-04 we nearly shipped one of the
 * worst kinds: our falsifiability harness labelled
 *
 *     6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw   "CHZ copycat trap"
 *
 * and the very next probe proved that mint is the OFFICIAL Chiliz:
 *
 *   • Chiliz's own documentation lists it as the Solana $CHZ contract
 *     https://docs.chiliz.com/quick-start/token-contract-addresses
 *   • CoinGecko's platform map for `chiliz` points at it
 *   • Jupiter prices it at $0.0109 — a real, live market price
 *   • its mint AND freeze authority are still active, under one custodial
 *     key (ER5dRbG8FA…) — exactly what a real project's own mint looks like
 *   • every impersonator we found has the OPPOSITE fingerprint: supply
 *     rounded to exactly 1,000,000,000, mint authority revoked, and a
 *     creator address from one shared vanity-key family
 *
 * One wrong accusation against a top-30 project destroys LIQPROOF's entire
 * credibility — and, worse, a scanner that cries wolf is worthless even when
 * it is right. So before this tool is allowed to call ANYTHING fake, it has
 * to know who the genuine article is.
 *
 * ── THE RULE ────────────────────────────────────────────────────────────────
 *
 * A ticker is not an identity. Two mints can both be called "CHZ". Only the
 * canonical mint identifies the project. Everything in this file exists to
 * answer one question per mint:
 *
 *     "is this mint the canonical one, or is it wearing its name?"
 *
 * and, when the answer is "wearing its name", to produce the RECEIPT for
 * that claim: the canonical mint, who says so, and a URL a reader can open.
 *
 * ── WHERE THE TRUTH COMES FROM ───────────────────────────────────────────────
 *
 * Three tiers, all keyless and free:
 *
 *   1. first-party        — the project's OWN documentation. Highest trust.
 *   2. coingecko-platform — CoinGecko's coin→Solana-mint mapping, which is
 *                           the industry reference and the thing every
 *                           other aggregator in the room already agrees on.
 *   3. jupiter-registry   — Jupiter's token registry, consulted per ticker,
 *                           for the tokens it has VERIFIED. This tier exists
 *                           because tier 2 has a measured hole: it carries
 *                           no Solana platform for Bittensor, so the real
 *                           Bittensor mint is absent from it (see
 *                           `resolveJupiterTicker`).
 *
 * When the tiers disagree we do NOT guess: we report the disagreement. We
 * also never infer canonicality from our own heuristics — that would be the
 * tool marking its own homework.
 */

import { DiskCache, fetchJson } from './util.js';
import { coingeckoTarget } from './sources.js';

// ── first-party registry ─────────────────────────────────────────────────────

/**
 * Canonical mints confirmed against the project's OWN documentation.
 *
 * Each entry carries the URL we actually opened to verify it. A first-party
 * claim is the only kind we are willing to publish as "this is the real one"
 * without a second source agreeing.
 */
export const FIRST_PARTY_CANONICAL: CanonicalEntry[] = [
  {
    mint: '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw',
    name: 'Chiliz',
    symbol: 'CHZ',
    source: 'first-party',
    proof: 'https://docs.chiliz.com/quick-start/token-contract-addresses',
    proofLabel: "Chiliz official docs — Token Contract Addresses",
  },
];

export type CanonicalSource = 'first-party' | 'coingecko-platform' | 'jupiter-registry';

export interface CanonicalEntry {
  mint: string;
  name: string;
  symbol: string;
  source: CanonicalSource;
  /** a URL a reader can open to verify the claim */
  proof: string;
  proofLabel: string;
  /** CoinGecko coin id, when the entry came from CoinGecko */
  coinId?: string;
  /** how many holders the registry counted, when it said */
  holderCount?: number;
  /** the registry's own score, when it said */
  organicScore?: number;
}

// ── normalisation ────────────────────────────────────────────────────────────

/**
 * Words that carry no identity when comparing a token's on-chain name to a
 * registry name. "Basic Attention Token" and "Basic Attention" are the same
 * project; "Chiliz" and "Chiliz Token" are the same project. Without this,
 * the registry would miss the most obvious impersonation of all.
 *
 * ── WHAT IS *NOT* IN HERE, AND WHY ──────────────────────────────────────────
 *
 * This list is a loaded gun, and every word in it creates name collisions
 * that are not collisions at all. We removed four words after measuring the
 * damage on the live 9,053-mint sweep:
 *
 *   'swap'  → "Solana Swap" became "solana", so every Solana memecoin named
 *              "Solana" looked like an impersonation of it. 14 tokens,
 *              $35 BILLION of advertised liquidity, wrongly attributed.
 *   'x'     → "Sol X" became "sol", so every token named "SOL" looked like
 *              an impersonation of it. 4 tokens, $6.1B, wrongly attributed.
 *   'coin'  → "USD Coin" became "usd", so a token named "USD Coin" matched a
 *              stablecoin literally called "USD+" instead of the real USDC.
 *   'inu'   → "Super Inu" became "super", so any token called "Super"
 *              looked like it.
 *
 * A word only belongs here if removing it NEVER changes which project a
 * name refers to. "Token" does: "Chiliz Token" is Chiliz. "Coin" does not:
 * "USD Coin" is USDC, "Useless Coin" is Useless, "a coin" is not "a".
 */
const NOISE_WORDS = new Set([
  'token', 'network', 'protocol', 'finance', 'official', 'the', 'io',
]);

/** Lowercase, strip everything but letters and digits. */
export function normalizeName(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * The "core" of a name: normalised, with identity-free words removed.
 * Used as the registry key so "Basic Attention Token" === "Basic Attention".
 */
export function coreName(s: string): string {
  const words = normalizeName(s).split(' ').filter(Boolean);
  const kept = words.filter((w) => !NOISE_WORDS.has(w));
  return (kept.length ? kept : words).join('');
}

/** Normalised ticker. */
export function normalizeSymbol(s: string): string {
  return (s ?? '').trim().toUpperCase();
}

// ── representations: when a registered name is not an identity ───────────────

/**
 * Words that mark a registered token as a REPRESENTATION of an asset that
 * lives on another chain, rather than as the project's own identity.
 *
 * This matters because representations are legitimate and MANY. The market
 * contains several different "Wormhole Bridged USDT" mints, several
 * "Wrapped SOL" mints, several bridged TRX mints. If a registry entry can
 * own a name, then every one of those honest bridge mints looks like a
 * counterfeit of the other one — and the loudest victims are the projects
 * whose assets are bridged the most (TRX, LUNC, HYPE, AVAX, DYDX, ZEC).
 *
 * So: a representation owns NOTHING. It cannot be impersonated, and it
 * cannot be the victim of an impersonation. Its mint is still perfectly
 * canonical when you query that mint directly — the distinction only
 * matters for NAME and TICKER ownership.
 */
const REPRESENTATION_WORDS = new Set([
  'wormhole', 'bridged', 'wrapped', 'portal', 'bridge', 'omnibridge',
  'stargate', 'layerzero', 'axlr', 'renbtc', 'wombat', 'allbridge',
]);

/**
 * Is this registered name a bridge/wrapper representation?
 *
 * "Solana Bridged TRX (Solana)", "Terra Classic (Wormhole)",
 * "Wormhole Bridged HYPE", "OKX Wrapped BTC" — all representations.
 */
export function isRepresentationName(name: string): boolean {
  const words = normalizeName(name).split(' ').filter(Boolean);
  return words.some((w) => REPRESENTATION_WORDS.has(w));
}

// ── the SECOND source: Jupiter's token registry ──────────────────────────────

/**
 * A token as Jupiter's registry knows it.
 *
 * Jupiter is the router every Solana user already has open. Its registry
 * marks the tokens it has VERIFIED - the ones a real project's community
 * has agreed is the genuine mint - and it scores the rest.
 */
export interface JupiterRegistryEntry {
  mint: string;
  name: string;
  symbol: string;
  verified: boolean;
  organicScore: number | null;
  holderCount: number | null;
  liquidityUsd: number | null;
}

/**
 * What Jupiter's registry says about one ticker.
 */
export interface JupiterTickerResolution {
  /** the ticker we asked about */
  ticker: string;
  /**
   * false when the registry could NOT be consulted.
   *
   * This is the load-bearing flag. An accusation needs both sources to
   * agree, so a registry that cannot be reached means NO accusation is
   * issued - the safe direction, and the same direction the canonical index
   * already takes when it cannot be read whole.
   */
  available: boolean;
  /** every registry entry carrying this ticker */
  matches: JupiterRegistryEntry[];
  /** the VERIFIED owners of this ticker */
  owners: JupiterRegistryEntry[];
  /** the single verified owner, when there is exactly one */
  owner: JupiterRegistryEntry | null;
  /** true when more than one verified token claims the ticker */
  ambiguous: boolean;
  /** how the answer was obtained, for the receipt */
  method: string;
}

const jupiterCache = new DiskCache<JupiterTickerResolution>(6 * 60 * 60_000, '.liqproof/cache');

const JUPITER_SEARCH = 'https://lite-api.jup.ag/tokens/v2/search';

/**
 * Ask Jupiter's registry who owns a ticker.
 *
 * ── WHY A SECOND SOURCE IS NEEDED ───────────────────────────────────────────
 *
 * On 2026-12-08 we measured a hole in our own guard.
 *
 * CoinGecko's platform map is the reference everyone uses, and it carries
 * 6,967 Solana mints. But it lists Bittensor with NO Solana platform at
 * all, so Bittensor's real Solana mint
 *
 *     taoC6xyv2v8tDLcev4uaGUgV4vdQsWJrGft2kcBRrBY
 *
 * is absent from our index. Jupiter's registry has it: verified, 11,115
 * holders, $243,945 of liquidity.
 *
 * Until this second source existed, "this mint is not in the index" was
 * being read as "this mint is not canonical". That is not the same thing,
 * and on this evidence it was wrong. A tool that accuses a real project
 * because a third-party map has not caught up yet is worse than a tool that
 * says nothing.
 *
 * ── WHY IT IS ASKED BY TICKER, NOT BY MINT ───────────────────────────────────
 *
 * A lookup by mint address proved unreliable: the registry's search is
 * fuzzy, and the real Bittensor did NOT come back from a search for its own
 * full address. A lookup by ticker did come back. So the question we ask is
 * the one the registry can answer reliably:
 *
 *     "who owns this ticker?"
 *
 * and we compare the answer with the mint under inspection.
 *
 * ── LIMITS, STATED PLAINLY ──────────────────────────────────────────────────
 *
 * The registry's search returns at most 20 rows for one query, and it is
 * rate-limited (HTTP 429). Both are handled: a ticker whose verified owner
 * falls outside the 20 rows is reported as having no known owner, and a
 * registry that cannot be reached is reported as UNAVAILABLE, which blocks
 * the accusation.
 */
export async function resolveJupiterTicker(
  ticker: string,
): Promise<JupiterTickerResolution> {
  const sym = normalizeSymbol(ticker);
  if (!sym) {
    return {
      ticker: sym,
      available: false,
      matches: [],
      owners: [],
      owner: null,
      ambiguous: false,
      method:
        'this mint carries no ticker, so the second canonical source could not be asked who owns it; no accusation is issued',
    };
  }

  const key = `jupiter:ticker:v1:${sym}`;
  const cached = jupiterCache.get(key);
  if (cached) return cached;

  let resolution: JupiterTickerResolution;
  try {
    const raw = await fetchJson<any>(`${JUPITER_SEARCH}?query=${encodeURIComponent(sym)}`, {
      retries: 2,
      timeoutMs: 15_000,
    });
    const rows: any[] = Array.isArray(raw) ? raw : (raw?.results ?? []);

    const matches: JupiterRegistryEntry[] = [];
    for (const r of rows) {
      const mint = String(r?.id ?? r?.address ?? '');
      const rowSymbol = normalizeSymbol(String(r?.symbol ?? ''));
      if (!mint || rowSymbol !== sym) continue;
      const tags: string[] = Array.isArray(r?.tags) ? r.tags.map((t: unknown) => String(t)) : [];
      matches.push({
        mint,
        name: String(r?.name ?? ''),
        symbol: rowSymbol,
        verified: r?.isVerified === true || tags.includes('verified'),
        organicScore: typeof r?.organicScore === 'number' ? r.organicScore : null,
        holderCount: typeof r?.holderCount === 'number' ? r.holderCount : null,
        liquidityUsd: typeof r?.liquidity === 'number' ? r.liquidity : null,
      });
    }

    const owners = matches.filter((m) => m.verified);
    const owner = owners.length === 1 ? owners[0]! : null;
    const ambiguous = owners.length > 1;

    resolution = {
      ticker: sym,
      available: true,
      matches,
      owners,
      owner,
      ambiguous,
      method: ambiguous
        ? `Jupiter's registry gives the ticker ${sym} to ${owners.length} verified tokens (${owners
            .map((o) => o.name)
            .join(', ')}), so the genuine one cannot be told apart`
        : owner
          ? `Jupiter's registry gives the ticker ${sym} to ${owner.name} (${owner.mint}), verified`
          : `Jupiter's registry lists ${matches.length} token(s) with the ticker ${sym} and verifies none of them`,
    };
  } catch {
    // The registry could not be consulted. Fail CLOSED: an accusation needs
    // both sources, so no source means no accusation.
    return {
      ticker: sym,
      available: false,
      matches: [],
      owners: [],
      owner: null,
      ambiguous: false,
      method: `Jupiter's token registry could not be consulted for the ticker ${sym}, so no accusation is issued`,
    };
  }

  jupiterCache.set(key, resolution);
  return resolution;
}

/**
 * Turn a Jupiter registry entry into a canonical entry, so the receipt can
 * name it the same way it names a CoinGecko entry.
 *
 * The proof is the exact request we made: a reader can open it and see the
 * same registry entry we did. That is the whole point of a proof - it is
 * not a claim that the reader has to trust.
 */
export function jupiterEntryToCanonical(entry: JupiterRegistryEntry): CanonicalEntry {
  return {
    mint: entry.mint,
    name: entry.name,
    symbol: entry.symbol,
    source: 'jupiter-registry',
    proof: `${JUPITER_SEARCH}?query=${encodeURIComponent(entry.symbol)}`,
    proofLabel: `Jupiter — token registry, verified entry for ${entry.name} (${entry.symbol})`,
    holderCount: entry.holderCount ?? undefined,
    organicScore: entry.organicScore ?? undefined,
  };
}

/**
 * The gate every accusation passes through.
 *
 * ── WHY IT IS A PURE FUNCTION ───────────────────────────────────────────────
 *
 * A guard that can only be tested by running it against mainnet is a guard
 * that is rarely tested. This one takes what the two canonical sources said
 * and returns whether an accusation may be issued, with no network and no
 * chain, so every branch can be pinned by a test.
 *
 * ── WHAT IT GUARDS ──────────────────────────────────────────────────────────
 *
 * Five independent conditions, all of which must hold:
 *
 *   1. the canonical index loaded at all;
 *   2. this mint is NOT the canonical token according to that index;
 *   3. Jupiter's token registry could be consulted;
 *   4. Jupiter's registry does not give this ticker to a verified token that
 *      IS this mint;
 *   5. the audited pool is one where the mint is the BASE token.
 *
 * Plus, for the findings that name the TOKEN's own market, a sixth: there
 * must be a NAMED counterpart - a canonical token whose name or ticker this
 * mint spells. "This mint's liquidity is fake" is a claim about a token, and
 * to make it we have to say WHICH token it is pretending to be. Without one
 * there is no identity claim to make, and the finding stays about the pool.
 *
 * The findings that do NOT name the token's market (DRAINED: a pool and a
 * transaction, with the signature that emptied it) do not need a
 * counterpart. A pool can be emptied whichever token trades in it.
 */
export interface AccusationGateInput {
  /** the canonical index loaded at all */
  canonicalIndexAvailable: boolean;
  /** this mint IS the canonical token according to the index */
  tokenIsCanonical: boolean;
  /** Jupiter's token registry could be consulted */
  jupiterAvailable: boolean;
  /** Jupiter's registry gives this ticker to a verified token that IS this mint */
  jupiterSaysThisMintIsCanonical: boolean;
  /** the audited pool: 'base', 'quote' or 'unknown' */
  orientation: string;
  /** a named canonical counterpart exists for this mint */
  hasCounterpart: boolean;
  /**
   * What the finding is about.
   *
   *   'token' - the finding names the token's own market (FAKE_LIQUIDITY,
   *             NO_DEPTH). It needs a named counterpart.
   *   'pool'  - the finding is about the pool alone (DRAINED). It does not.
   */
  kind: 'token' | 'pool';
}

export interface AccusationGateResult {
  /** may ANY accusation be issued against this mint? */
  canAccuse: boolean;
  /** may a finding that names the token's own market be issued? */
  canAccuseToken: boolean;
  /** why, in plain words - printed on the receipt when the gate is shut */
  reason: string;
}

export function accusationGate(input: AccusationGateInput): AccusationGateResult {
  const blocked: string[] = [];

  if (!input.canonicalIndexAvailable) {
    blocked.push('the canonical index could not be loaded, so nothing is known about the genuine token');
  }
  if (input.tokenIsCanonical) {
    blocked.push('this mint is the canonical token, so a real project is never accused');
  }
  if (!input.jupiterAvailable) {
    blocked.push(
      "Jupiter's token registry could not be consulted, so a source we could not ask is not a source that said yes",
    );
  }
  if (input.jupiterSaysThisMintIsCanonical) {
    blocked.push("Jupiter's token registry gives this ticker to this mint, verified");
  }
  if (input.orientation === 'quote') {
    blocked.push(
      'the audited pool holds this mint as the counterparty, not as the base token, so it says nothing about this mint',
    );
  }

  const canAccuse = blocked.length === 0;

  let canAccuseToken = canAccuse;
  if (canAccuse && input.kind === 'token' && !input.hasCounterpart) {
    canAccuseToken = false;
    blocked.push(
      'no canonical token is named for this ticker, so there is no identity claim to make and the finding stays about the pool',
    );
  }

  const reason = blocked.length
    ? blocked.join('; ')
    : 'both canonical sources agree this mint is not the genuine token, and the pool was audited base-side';

  return { canAccuse, canAccuseToken, reason };
}

// ── the index ────────────────────────────────────────────────────────────────

export interface CanonicalIndex {
  entries: CanonicalEntry[];
  byMint: Map<string, CanonicalEntry>;
  bySymbol: Map<string, CanonicalEntry[]>;
  byCoreName: Map<string, CanonicalEntry[]>;
  /** when the index was built */
  loadedAt: string;
  /** how many entries each source contributed */
  counts: Record<string, number>;
  /**
   * Is this the WHOLE market's canonical map?
   *
   * This is the difference between "we know which mint is the real one" and
   * "we know about one mint for sure and nothing else". Only a complete
   * index can support an accusation: with a partial one, a token whose
   * canonical mint is missing from the index looks like an impostor, and a
   * receipt that calls a real project a counterfeit is the one failure this
   * product must never produce.
   *
   * It is false when the live list could not be read and only the
   * first-party tier was available.
   */
  complete: boolean;
}

function push<K>(map: Map<K, CanonicalEntry[]>, key: K, entry: CanonicalEntry): void {
  const list = map.get(key);
  if (list) {
    if (!list.some((e) => e.mint === entry.mint)) list.push(entry);
  } else {
    map.set(key, [entry]);
  }
}

function indexOf(entries: CanonicalEntry[], complete = true): CanonicalIndex {
  const byMint = new Map<string, CanonicalEntry>();
  const bySymbol = new Map<string, CanonicalEntry[]>();
  const byCoreName = new Map<string, CanonicalEntry[]>();
  const counts: Record<string, number> = {};

  for (const e of entries) {
    byMint.set(e.mint, e);
    push(bySymbol, normalizeSymbol(e.symbol), e);
    push(byCoreName, coreName(e.name), e);
    counts[e.source] = (counts[e.source] ?? 0) + 1;
  }
  return {
    entries,
    byMint,
    bySymbol,
    byCoreName,
    loadedAt: new Date().toISOString(),
    counts,
    complete,
  };
}

/** The cached shape of the canonical index: the entries plus how complete they are. */
interface CachedCanonicalIndex {
  entries: CanonicalEntry[];
  complete: boolean;
}

const indexCache = new DiskCache<CachedCanonicalIndex | CanonicalEntry[]>(6 * 60 * 60_000, '.liqproof/cache');

/**
 * Read a cached index, whatever shape it was written in.
 *
 * Older cache files hold a bare array of entries - those were only ever
 * written after a COMPLETE read, so they count as complete. Newer files
 * carry the completeness flag.
 */
function readCachedIndex(value: CachedCanonicalIndex | CanonicalEntry[]): CanonicalIndex {
  if (Array.isArray(value)) return indexOf(value, true);
  return indexOf(value.entries, value.complete !== false);
}

/**
 * Build the canonical index.
 *
 * CoinGecko's `/coins/list?include_platform=true` returns every coin with
 * its per-chain contract addresses in ONE keyless request (~21,000 coins,
 * ~7,000 of them on Solana, ~1.7 s). That is the whole market's canonical
 * map for the cost of nothing, so the index is always fresh enough.
 */
export async function loadCanonicalIndex(): Promise<CanonicalIndex> {
  const key = 'canonical:index:v1';
  const cached = indexCache.get(key);
  if (cached) return readCachedIndex(cached);

  const entries: CanonicalEntry[] = [...FIRST_PARTY_CANONICAL];
  const seen = new Set(entries.map((e) => e.mint));
  let complete = false;

  try {
    const cg = coingeckoTarget();
    const list = await fetchJson<any[]>(`${cg.base}/coins/list?include_platform=true`, {
      retries: 4,
      timeoutMs: 60_000,
      headers: cg.headers,
    });
    for (const c of list ?? []) {
      const mint = c?.platforms?.solana;
      if (!mint || typeof mint !== 'string') continue;
      if (seen.has(mint)) continue;
      seen.add(mint);
      entries.push({
        mint,
        name: String(c.name ?? ''),
        symbol: normalizeSymbol(String(c.symbol ?? '')),
        source: 'coingecko-platform',
        proof: `https://www.coingecko.com/en/coins/${c.id}`,
        proofLabel: `CoinGecko — ${c.name} (${c.symbol})`,
        coinId: String(c.id ?? ''),
      });
    }
    // The whole list was read: this index covers the market.
    complete = true;
  } catch {
    // CoinGecko is down or rate-limited. We still have the first-party tier,
    // and the receipt will say so rather than pretending the index is whole.
    //
    // IMPORTANT: fall back to the LAST GOOD index. An empty index would make
    // every canonical token look like an impostor, and a receipt that cannot
    // tell a real project from a fake one must not issue accusations at all.
    const stale = indexCache.getStale(key);
    if (stale) return readCachedIndex(stale.value);
  }

  if (!entries.length) {
    const stale = indexCache.getStale(key);
    if (stale) return readCachedIndex(stale.value);
  }

  // A partial index is cached, but it is cached AS PARTIAL: the next reader
  // must be able to see that it cannot support an accusation.
  indexCache.set(key, { entries, complete });
  return indexOf(entries, complete);
}

// ── resolution ───────────────────────────────────────────────────────────────

export type CanonicalStatus = 'canonical' | 'impersonator' | 'unresolved';

export interface CanonicalResolution {
  mint: string;
  status: CanonicalStatus;
  /** true only when this mint IS the canonical token for its name */
  isCanonical: boolean;
  /** the canonical token this mint appears to be impersonating */
  impersonates?: CanonicalEntry;
  /** how strong the impersonation evidence is */
  confidence: 'confirmed' | 'symbol-only' | 'unresolved';
  /** how we got here — printed in the receipt so a reader can audit it */
  method: string;
  /** every canonical entry sharing this ticker (audit trail) */
  symbolMatches: CanonicalEntry[];
  /** every canonical entry sharing this name (audit trail) */
  nameMatches: CanonicalEntry[];
}

export interface MintIdentity {
  name: string;
  symbol: string;
}

/**
 * Resolve a mint against the canonical index.
 *
 * The decision ladder, ordered so that the SAFEST answer is the default:
 *
 *   1. The mint is in the index                → CANONICAL. Stop.
 *   2. A canonical token already owns this NAME → IMPERSONATOR (confirmed).
 *   3. Exactly one canonical token owns this
 *      TICKER, and the mint spells that ticker
 *      as its own on-chain NAME               → IMPERSONATOR (symbol-only).
 *   4. Otherwise                                → UNRESOLVED. We say nothing.
 *
 * ── WHY STEP 3 IS NOT STEP 2 ────────────────────────────────────────────────
 *
 * A ticker is not an identity. Two mints can both be called "CHZ"; 49
 * CoinGecko coins share the ticker "USDC". A NAME collision says "this mint
 * is wearing another project's name". A TICKER collision says only "this
 * mint spells another project's ticker". The first is an accusation; the
 * second is an observation, and the receipt labels it TICKER_COLLISION
 * rather than IMPERSONATION so nobody can mistake it for the stronger
 * claim.
 *
 * Two extra guards keep the ticker path honest:
 *
 *   • The canonical entry must not be a bridge/wrapper REPRESENTATION
 *     (see REPRESENTATION_WORDS). Several honest "Wormhole Bridged USDT"
 *     mints exist; calling one of them a copycat of another is nonsense.
 *
 *   • The ticker must be owned by exactly ONE registered token. "USDC"
 *     belongs to one; "DOG" belongs to six; "BP" to three. An ambiguous
 *     ticker proves nothing and we publish nothing.
 *
 * Step 4 is the important one. The cost of staying quiet is one missed
 * headline. The cost of guessing is a false accusation against a real
 * project, which costs the product.
 */
export function resolveCanonical(
  mint: string,
  identity: MintIdentity | null | undefined,
  index: CanonicalIndex,
): CanonicalResolution {
  const symbol = normalizeSymbol(identity?.symbol ?? '');
  const name = (identity?.name ?? '').trim();

  const direct = index.byMint.get(mint);
  if (direct) {
    return {
      mint,
      status: 'canonical',
      isCanonical: true,
      confidence: 'confirmed',
      method: `mint is the canonical ${direct.name} (${direct.source})`,
      symbolMatches: index.bySymbol.get(symbol) ?? [],
      nameMatches: index.byCoreName.get(coreName(name)) ?? [],
    };
  }

  const symbolMatches = index.bySymbol.get(symbol) ?? [];
  const nameMatches = index.byCoreName.get(coreName(name)) ?? [];

  // ── 2. a canonical token already owns this NAME ──────────────────────────
  //
  // A canonical NAME is strong evidence: two mints cannot both be "Chiliz".
  // We require the core names to be equal, so "Chiliz" matches "Chiliz
  // Token" but "XRP" does NOT match "XRP (Wormhole)" — two bridge
  // representations of one asset are both legitimate, and we must never
  // call the second one a counterfeit of the first.
  const nameOwners = nameMatches.filter((e) => !isRepresentationName(e.name));
  if (nameOwners.length === 1) {
    const c = nameOwners[0];
    return {
      mint,
      status: 'impersonator',
      isCanonical: false,
      impersonates: c,
      confidence: 'confirmed',
      method: `on-chain name "${name}" is the registered name of ${c.name} (${c.source}); different mint`,
      symbolMatches,
      nameMatches,
    };
  }

  // ── 3. a unique canonical token owns this TICKER ─────────────────────────
  //
  // We accept this only when the mint spells that ticker as its own
  // on-chain NAME — a token that merely happens to carry the ticker in its
  // symbol field is not claiming the name, so we say nothing. And we
  // require the ticker to be unique among registered tokens that actually
  // own identities (representations are excluded).
  const tickerOwners = symbolMatches.filter((e) => !isRepresentationName(e.name));
  if (tickerOwners.length === 1) {
    const c = tickerOwners[0];
    if (coreName(name) === coreName(c.symbol)) {
      return {
        mint,
        status: 'impersonator',
        isCanonical: false,
        impersonates: c,
        confidence: 'symbol-only',
        method: `on-chain ticker ${symbol} is registered to ${c.name} (${c.source}); this mint spells that ticker as its own name; different mint`,
        symbolMatches,
        nameMatches,
      };
    }
  }

  // ── 4. say nothing ───────────────────────────────────────────────────────
  return {
    mint,
    status: 'unresolved',
    isCanonical: false,
    confidence: 'unresolved',
    method:
      symbolMatches.length > 1
        ? `ticker ${symbol} is shared by ${symbolMatches.length} registered tokens — not distinguishable`
        : nameMatches.length > 0
          ? `on-chain name "${name}" matches only a bridge/wrapper representation — not an identity claim`
          : 'no registered token claims this name or ticker',
    symbolMatches,
    nameMatches,
  };
}

/**
 * Are two names close enough to be the same project?
 *
 * Used for the NAME-ownership comparison, and deliberately strict: after
 * removing identity-free words, the two names must be EQUAL. We do NOT
 * accept substring matches, because "XRP" is a substring of "XRP
 * (Wormhole)" and two different bridge representations of the same asset
 * are both legitimate. Treating a substring as a match would accuse every
 * honest wrapped asset in the market.
 *
 * We also do NOT accept "the canonical's ticker is a prefix of its name"
 * matches, because that is how "Basic Attention" would start matching
 * "BAT" and how "Solana Swap" would start matching "Solana". Equality of
 * the whole core name is the only rule that survived measurement.
 */
export function namesCompatible(a: string, b: string): boolean {
  const ca = coreName(a);
  const cb = coreName(b);
  if (!ca || !cb) return false;
  return ca === cb;
}
