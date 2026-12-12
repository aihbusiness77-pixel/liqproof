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

// ── visual impersonation: a ticker written in look-alike characters ─────────

/**
 * The characters a token symbol can use to LOOK like an ASCII ticker while
 * being a different string.
 *
 * MEASURED, not assumed. On 2026-12-09 a Solana pool advertising
 * $16,600,032 with $3.16 in its quote vault was found carrying the symbol
 * "ՍЅⅮΤ" - four characters from four different Unicode blocks. Rendered in
 * a monospace font it is pixel-identical to "USDT" (the difference was
 * confirmed by rendering the two strings side by side and comparing the
 * glyphs). Its codepoints are:
 *
 *     U+054D  ARMENIAN CAPITAL LETTER SE        -> U
 *     U+0405  CYRILLIC CAPITAL LETTER DZE       -> S
 *     U+216E  ROMAN NUMERAL FIVE HUNDRED        -> D
 *     U+03A4  GREEK CAPITAL LETTER TAU          -> T
 *
 * The exact-match resolver cannot see it: "ՍЅⅮΤ" is not "USDT", so the
 * lookup misses, the gate stays shut and the tool reports UNRESOLVED. The
 * pool behind it is real enough to be listed by two aggregators and empty
 * enough to be worth $16 million of fake liquidity.
 *
 * WHY A SHORT TABLE AND NOT UTS #39
 *
 * The full Unicode confusables skeleton table is thousands of entries and
 * would be a dependency, and this project has zero dependencies by design.
 * The table below is the whole set that can matter here: the ASCII letters
 * a token ticker is made of, and the non-ASCII characters that render as
 * those letters. Every entry was read off a live token or is a standard
 * Greek / Cyrillic / Armenian / Roman-numeral letter with that shape.
 *
 * The table is deliberately SHORT and EXPLICIT, because a long fuzzy table
 * would create false positives - and the one thing this product must never
 * do is accuse a real project.
 */
export const CONFUSABLE_SKELETONS: Record<string, string> = {
  // Armenian
  '\u0550': 'O', // ARMENIAN CAPITAL LETTER REH
  '\u054D': 'U', // ARMENIAN CAPITAL LETTER SEH
  '\u053F': 'S', // ARMENIAN CAPITAL LETTER KEN
  '\u0553': 'U', // ARMENIAN CAPITAL LETTER PIWR
  '\u0531': 'C', // ARMENIAN CAPITAL LETTER AYB
  '\u053B': 'C', // ARMENIAN CAPITAL LETTER INI
  // Greek
  '\u0391': 'A', // Α GREEK CAPITAL LETTER ALPHA
  '\u0392': 'B', // Β GREEK CAPITAL LETTER BETA
  '\u0395': 'E', // Ε GREEK CAPITAL LETTER EPSILON
  '\u0396': 'Z', // Ζ GREEK CAPITAL LETTER ZETA
  '\u0397': 'H', // Η GREEK CAPITAL LETTER ETA
  '\u0399': 'I', // Ι GREEK CAPITAL LETTER IOTA
  '\u039A': 'K', // Κ GREEK CAPITAL LETTER KAPPA
  '\u039C': 'M', // Μ GREEK CAPITAL LETTER MU
  '\u039D': 'N', // Ν GREEK CAPITAL LETTER NU
  '\u039F': 'O', // Ο GREEK CAPITAL LETTER OMICRON
  '\u03A1': 'P', // Ρ GREEK CAPITAL LETTER RHO
  '\u03A4': 'T', // Τ GREEK CAPITAL LETTER TAU
  '\u03A5': 'Y', // Υ GREEK CAPITAL LETTER UPSILON
  '\u03A7': 'X', // Χ GREEK CAPITAL LETTER CHI
  '\u0393': 'G', // Γ GREEK CAPITAL LETTER GAMMA
  '\u0394': 'D', // Δ GREEK CAPITAL LETTER DELTA
  '\u03A3': 'E', // Σ GREEK CAPITAL LETTER SIGMA
  '\u03A0': 'P', // Π GREEK CAPITAL LETTER PI
  // Cyrillic
  '\u0410': 'A', // А CYRILLIC CAPITAL LETTER A
  '\u0412': 'B', // В CYRILLIC CAPITAL LETTER VE
  '\u0415': 'E', // Е CYRILLIC CAPITAL LETTER IE
  '\u041A': 'K', // К CYRILLIC CAPITAL LETTER KA
  '\u041C': 'M', // М CYRILLIC CAPITAL LETTER EM
  '\u041D': 'H', // Н CYRILLIC CAPITAL LETTER EN
  '\u041E': 'O', // О CYRILLIC CAPITAL LETTER O
  '\u0420': 'R', // Р CYRILLIC CAPITAL LETTER ER
  '\u0421': 'S', // С CYRILLIC CAPITAL LETTER ES
  '\u0422': 'T', // Т CYRILLIC CAPITAL LETTER TE
  '\u0425': 'X', // Х CYRILLIC CAPITAL LETTER HA
  '\u0405': 'S', // Ѕ CYRILLIC CAPITAL LETTER DZE
  '\u0406': 'I', // І CYRILLIC CAPITAL LETTER BYELORUSSIAN-UKRAINIAN I
  '\u0408': 'J', // Ј CYRILLIC CAPITAL LETTER JE
  '\u0418': 'I', // И CYRILLIC CAPITAL LETTER I
  // Roman numerals (UPPERCASE, which is how a ticker is written)
  '\u2160': 'I', // Ⅰ ROMAN NUMERAL ONE
  '\u2161': 'II', // Ⅱ
  '\u2162': 'III', // Ⅲ
  '\u2163': 'IV', // Ⅳ
  '\u2164': 'V', // Ⅴ
  '\u2165': 'VI', // Ⅵ
  '\u2166': 'VII', // Ⅶ
  '\u2167': 'VIII', // Ⅷ
  '\u2168': 'IX', // Ⅸ
  '\u2169': 'X', // Ⅹ
  '\u216A': 'XI', // Ⅺ
  '\u216B': 'XII', // Ⅻ
  '\u216C': 'L', // Ⅼ
  '\u216D': 'C', // Ⅽ
  '\u216E': 'D', // Ⅾ ROMAN NUMERAL FIVE HUNDRED - renders as C in most
  //                       fonts, but is the standard D-shaped confusable
  '\u216F': 'M', // Ⅿ
};

export interface ConfusableFold {
  /** the ASCII string the input is trying to look like */
  folded: string;
  /** true when at least one character was substituted */
  changed: boolean;
  /** every substitution that was made, for the receipt's audit trail */
  substitutions: Array<{ codepoint: string; from: string; to: string }>;
}

/**
 * Fold a symbol onto the ASCII ticker it is trying to look like.
 *
 * The result is only ever used as a LOOKUP KEY, never as a replacement for
 * the observed value: the receipt always prints the symbol exactly as the
 * chain reported it, and the substitutions are printed next to it.
 */
export function foldConfusables(s: string): ConfusableFold {
  const input = s ?? '';
  const substitutions: ConfusableFold['substitutions'] = [];
  let folded = '';
  for (const ch of input) {
    const to = CONFUSABLE_SKELETONS[ch];
    if (to === undefined) {
      folded += ch;
      continue;
    }
    substitutions.push({
      codepoint: 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'),
      from: ch,
      to,
    });
    folded += to;
  }
  return { folded, changed: substitutions.length > 0, substitutions };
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
 * Read one Jupiter registry response.
 *
 * An HTTP 200 is not automatically an answer. Jupiter can return an error
 * object with a success status, and that object has no token rows. Treating
 * it as "the registry verified nobody" would make a source that never spoke
 * look like a source that spoke against the accusation.
 *
 * So the response shape is checked BEFORE it is interpreted. An unexpected
 * shape throws, and the caller turns that into `available: false`, which
 * closes the accusation gate.
 */
export function parseJupiterRegistryMatches(
  raw: unknown,
  ticker: string,
): JupiterRegistryEntry[] {
  const rows = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { results?: unknown } | null)?.results)
      ? (raw as { results: unknown[] }).results
      : null;
  if (!rows) {
    throw new Error(
      `Jupiter's registry returned an unexpected shape (${typeof raw}: ${JSON.stringify(raw)?.slice(0, 120)})`,
    );
  }
  // A NON-EMPTY list with no token in it is not an answer either:
  // `[{error: 'rate limit'}]` is the same non-answer as an error body, one
  // nesting level deeper. An EMPTY list IS a real answer - nobody owns the
  // ticker - so only a non-empty, token-less list is rejected.
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review.
  if (
    rows.length > 0 &&
    !rows.some(
      (r: any) =>
        typeof r?.id === 'string' ||
        typeof r?.address === 'string' ||
        typeof r?.symbol === 'string',
    )
  ) {
    throw new Error('Jupiter registry returned rows with no token in them');
  }

  const sym = normalizeSymbol(ticker);
  const matches: JupiterRegistryEntry[] = [];
  for (const r of rows as any[]) {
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
  return matches;
}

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
    // An HTTP 200 with an error body is NOT an answer. `{"error": "rate
    // limit"}` has no `results`, and reading it as "the registry verified
    // nobody" would OPEN the gate on a source that never spoke -
    // MEASURED DEFECT, found by the 2026-12-12 adversarial review. An
    // unexpected shape is a failed read, and the catch below fails closed.
    const matches = parseJupiterRegistryMatches(raw, sym);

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
 * What the two canonical sources say together about a ticker that Jupiter
 * could not resolve to ONE owner.
 *
 * ── THE CASE ─────────────────────────────────────────────────────────────────
 *
 * MEASURED on 2026-12-08, from this machine:
 *
 *   ELON   Jupiter's registry lists 4 tokens with this ticker and verifies
 *          2 of them, so the genuine one cannot be told apart
 *   BCH    Jupiter's registry lists 8 tokens with this ticker and verifies
 *          NONE of them
 *   DAI    2 tokens, 0 verified
 *   IFC    14 tokens, 0 verified
 *   OKXE   2 tokens, 0 verified
 *
 * The first case is the dangerous one. Jupiter says "two different projects
 * own this ticker" and CoinGecko's map says "this third mint owns it".
 * Those two statements can both be true only if one of them is wrong, and
 * the tool cannot tell which - so it must not name a counterpart.
 *
 * ── THE RULE ─────────────────────────────────────────────────────────────────
 *
 *   Jupiter is NOT ambiguous (0 or 1 verified owner)
 *       -> Jupiter's answer is used. This is the existing rule and it is
 *          measured: Jupiter's verified owner wins when the two sources name
 *          different mints, because a token Jupiter itself verifies is a
 *          stronger statement than a ticker collision in a name map.
 *
 *   Jupiter IS ambiguous (2+ verified owners)
 *       -> Jupiter cannot pick, so CoinGecko's counterpart is considered:
 *
 *          · CoinGecko's counterpart IS one of Jupiter's verified owners
 *            -> the two sources AGREE that it is a real owner of the ticker.
 *               Name it. Confidence: confirmed - Jupiter verifies it.
 *
 *          · CoinGecko's counterpart is NOT one of Jupiter's verified owners
 *            -> the sources CONFLICT about who owns the ticker. The
 *               counterpart is NOT named and the identity stays UNRESOLVED.
 *               A pool finding may still be reported; an identity finding
 *               may not, because there is no counterpart to name.
 *
 * ── WHY THE CONFLICT CASE IS NOT NAMED ──────────────────────────────────────
 *
 * Naming a counterpart in the conflict case would mean saying "this mint
 * impersonates X" when the second source says X does not own the ticker.
 * That is exactly the false accusation this product must never produce, and
 * it would be produced on the strength of a disagreement between two
 * sources rather than on the strength of evidence.
 *
 * The cost is one missed finding. The benefit is that a receipt which names
 * a counterpart can always be checked: open the proof, and you will find
 * the named mint is a token the registry verifies for that ticker.
 */
export interface AmbiguousTickerInput {
  /** the counterpart the CoinGecko-side index named, if any */
  coinGeckoCounterpart: CanonicalEntry | null;
  /** Jupiter's VERIFIED owners of the ticker */
  jupiterOwners: JupiterRegistryEntry[];
  /** true when more than one verified token claims the ticker */
  jupiterAmbiguous: boolean;
  /** the ticker under inspection, for the message */
  ticker: string;
}

export interface AmbiguousTickerResolution {
  /** the counterpart to name, or null when there is none to name */
  counterpart: CanonicalEntry | null;
  /** 'impersonator' when a counterpart was named, 'unresolved' otherwise */
  status: 'impersonator' | 'unresolved';
  /** true when the two sources disagreed about who owns the ticker */
  conflict: boolean;
  /** why, in plain words */
  method: string;
}

export function resolveAmbiguousTicker(
  input: AmbiguousTickerInput,
): AmbiguousTickerResolution {
  const { coinGeckoCounterpart, jupiterOwners, jupiterAmbiguous, ticker } = input;

  // Not ambiguous: Jupiter's answer is used as it is.
  if (!jupiterAmbiguous) {
    const owner = jupiterOwners.length === 1 ? jupiterOwners[0]! : null;
    if (owner) {
      return {
        counterpart: jupiterEntryToCanonical(owner),
        status: 'impersonator',
        conflict: false,
        method: `Jupiter's token registry gives the ticker ${ticker} to ${owner.name} (${owner.mint}), verified`,
      };
    }
    // Jupiter verifies nobody for this ticker. That is not a positive claim,
    // so it does not contradict the index; the index's answer stands.
    return {
      counterpart: coinGeckoCounterpart,
      status: coinGeckoCounterpart ? 'impersonator' : 'unresolved',
      conflict: false,
      method:
        coinGeckoCounterpart
          ? `Jupiter's token registry lists ${ticker} and verifies none of the tokens carrying it; ` +
            `the canonical index names ${coinGeckoCounterpart.name} (${coinGeckoCounterpart.mint})`
          : `Jupiter's token registry lists ${ticker} and verifies none of the tokens carrying it, ` +
            `and the canonical index names no owner for it either`,
    };
  }

  // Ambiguous: Jupiter cannot pick, so the index is consulted.
  const names = jupiterOwners.map((o) => `${o.name} (${o.mint})`).join(', ');

  if (!coinGeckoCounterpart) {
    return {
      counterpart: null,
      status: 'unresolved',
      conflict: false,
      method:
        `Jupiter's token registry gives the ticker ${ticker} to ${jupiterOwners.length} verified tokens ` +
        `(${names}), so the genuine one cannot be told apart, and the canonical index names no owner either`,
    };
  }

  const agrees = jupiterOwners.some((o) => o.mint === coinGeckoCounterpart.mint);
  if (agrees) {
    return {
      counterpart: coinGeckoCounterpart,
      status: 'impersonator',
      conflict: false,
      method:
        `Jupiter's token registry gives the ticker ${ticker} to ${jupiterOwners.length} verified tokens ` +
        `(${names}) and the canonical index names ${coinGeckoCounterpart.name} (${coinGeckoCounterpart.mint}); ` +
        `the two sources agree that the canonical index's counterpart is one of Jupiter's verified owners`,
    };
  }

  // The conflict case. Nothing is named.
  return {
    counterpart: null,
    status: 'unresolved',
    conflict: true,
    method:
      `Jupiter's token registry gives the ticker ${ticker} to ${jupiterOwners.length} verified tokens ` +
      `(${names}), while the canonical index names ${coinGeckoCounterpart.name} ` +
      `(${coinGeckoCounterpart.mint}), which Jupiter does not verify for this ticker; the two sources ` +
      `disagree about who owns the ticker, so no counterpart is named and the identity stays unresolved`,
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
 *   5. the audited pool is one where the mint is the BASE token - and the
 *      pool's orientation has to be PROVEN to be base-side. An orientation we
 *      could not establish is weaker evidence than a counterparty pool, not
 *      stronger, so it shuts the gate too.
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
 *
 * ── WHAT THE REASON STRING MAY CLAIM ─────────────────────────────────────────
 *
 * The reason is printed on the receipt, so it may not claim more than was
 * checked. When Jupiter's registry verified nobody for the ticker, the two
 * sources did NOT "agree" - the registry said nothing - and the reason says
 * exactly that. The charge is still safe (the index names a different mint
 * and the registry did not contradict it); it is simply described correctly.
 */
/**
 * What Jupiter's token registry ACTUALLY said about a ticker.
 *
 * The distinction matters and was measured. "The registry could not be
 * reached" and "the registry verified nobody for this ticker" are two
 * completely different facts, and a receipt that merges them would be making
 * a claim it never checked. The gate therefore carries the exact state, and
 * the reason it prints describes that state - never a stronger one.
 */
export type JupiterSourceState =
  /** Jupiter verified exactly one owner for the ticker */
  | 'named-an-owner'
  /** Jupiter answered and verifies NO token carrying the ticker */
  | 'no-verified-owner'
  /** Jupiter verified MORE THAN ONE token carrying the ticker */
  | 'ambiguous'
  /** Jupiter verifies THIS mint for the ticker */
  | 'names-this-mint'
  /** Jupiter could not be consulted at all */
  | 'unavailable'
  /**
   * Jupiter was consulted and did NOT name this mint, but the caller did not
   * say WHICH of the three answers it gave.
   *
   * This is the CONSERVATIVE default, and it exists because the three
   * possible answers support different sentences:
   *
   *   named-an-owner     -> "both sources agree"
   *   no-verified-owner  -> "the registry verifies nobody for the ticker"
   *   ambiguous          -> "the registry gives the ticker to several tokens"
   *
   * MEASURED DEFECT, found in the 2026-12-10 audit. The default used to be
   * `named-an-owner`, which means a caller that did not state the exact
   * answer got the sentence "both canonical sources agree" - a claim of
   * corroboration that was never made. The default now says only what is
   * true under ALL THREE answers: the registry was consulted and it did not
   * give this ticker to this mint.
   */
  | 'did-not-name-this-mint';

export interface AccusationGateInput {
  /** the canonical index loaded at all */
  canonicalIndexAvailable: boolean;
  /** this mint IS the canonical token according to the index */
  tokenIsCanonical: boolean;
  /** Jupiter's token registry could be consulted */
  jupiterAvailable: boolean;
  /** Jupiter's registry gives this ticker to a verified token that IS this mint */
  jupiterSaysThisMintIsCanonical: boolean;
  /**
   * Jupiter's registry verifies this mint as an owner of the ticker, but the
   * registry gave the ticker to more than one token and this is one of them.
   *
   * MEASURED DEFECT, found by the 2026-12-12 adversarial review. In the
   * ambiguous case `jupiter.owner` is null, so the gate could not tell
   * whether the audited mint was one of the verified owners - it accused,
   * and the reason said the index "names one of them as the counterpart",
   * which a reader takes as "this mint is not one of them". Nothing had
   * checked that. A mint Jupiter itself verifies must never be accused.
   */
  jupiterVerifiesThisMint?: boolean;
  /**
   * What the registry actually said, when the caller knows it.
   *
   * Optional, and derived from the two booleans above when it is absent, so
   * an old caller cannot accidentally weaken the gate. The derived default is
   * the CONSERVATIVE one: it says only that the registry did not name this
   * mint, which is true under every answer the registry can give.
   */
  jupiterState?: JupiterSourceState;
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

/**
 * Why the gate is open, in words that do not claim more than was checked.
 *
 * The old wording said "both canonical sources agree" for every open gate.
 * That sentence is FALSE when Jupiter's registry verified nobody for the
 * ticker: the registry did not agree with the index, it said nothing. The
 * charge is still safe in that case (the index names a different mint, and
 * the registry did not contradict it), but the receipt must describe it
 * accurately.
 */
function openReason(jupiterState: JupiterSourceState): string {
  switch (jupiterState) {
    case 'named-an-owner':
      return 'both canonical sources agree this mint is not the genuine token, and the pool was audited base-side';
    case 'ambiguous':
      return "Jupiter's registry gives the ticker to several verified tokens and the canonical index names one of them as the counterpart; the pool was audited base-side";
    case 'no-verified-owner':
      return "the canonical index names a different token for this name, Jupiter's registry verifies nobody for the ticker and therefore does not contradict the index, and the pool was audited base-side";
    case 'did-not-name-this-mint':
      return "the canonical index does not name this mint as the genuine token, Jupiter's token registry was consulted and did not give the ticker to this mint, and the pool was audited base-side";
    default:
      return 'the pool was audited base-side';
  }
}

export function accusationGate(input: AccusationGateInput): AccusationGateResult {
  const blocked: string[] = [];

  // The second source's exact state. It is derived from the booleans when
  // the caller does not state it, and the derivation is the CONSERVATIVE
  // one: only an explicit `jupiterAvailable: true` counts as available.
  //
  // MEASURED DEFECT, found by the 2026-12-12 adversarial review: the check
  // was `=== false`, so a caller that simply FORGOT the field got an open
  // gate whose reason said the registry "was consulted". A gate whose
  // safety depends on a caller remembering one field is not a gate.
  const jupiterState: JupiterSourceState =
    input.jupiterAvailable !== true
      ? 'unavailable'
      : input.jupiterSaysThisMintIsCanonical || input.jupiterVerifiesThisMint
        ? 'names-this-mint'
        : (input.jupiterState ?? 'did-not-name-this-mint');

  if (!input.canonicalIndexAvailable) {
    blocked.push('the canonical index could not be loaded, so nothing is known about the genuine token');
  }
  if (input.tokenIsCanonical) {
    blocked.push('this mint is the canonical token, so a real project is never accused');
  }
  if (jupiterState === 'unavailable') {
    blocked.push(
      "Jupiter's token registry could not be consulted, so a source we could not ask is not a source that said yes",
    );
  }
  if (jupiterState === 'names-this-mint' || input.jupiterSaysThisMintIsCanonical) {
    blocked.push("Jupiter's token registry gives this ticker to this mint, verified");
  }
  if (input.orientation !== 'base') {
    blocked.push(
      input.orientation === 'quote'
        ? 'the audited pool holds this mint as the counterparty, not as the base token, so it says nothing about this mint'
        : "the audited pool's orientation could not be established as base-side for this mint, so it says nothing about this mint",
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

  const reason = blocked.length ? blocked.join('; ') : openReason(jupiterState);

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
 * The smallest index that can be the WHOLE market's canonical map.
 *
 * MEASURED (2026-12-11, `data/canonical-index.json`): the full list is
 * 20,961 coins, of which 6,936 carry a Solana mint, and the index holds
 * 6,946 entries. A thousand is well below that and well above anything a
 * TRUNCATED read produces.
 *
 * The number is not new: `scripts/build-canonical-index-snapshot.mjs`
 * already refuses to write a snapshot of fewer than a thousand entries, for
 * the same reason - "a partial list cannot support an accusation". The
 * engine now applies the same rule to itself, so the snapshot and the
 * engine cannot disagree about what "the whole market" means.
 */
export const MIN_COMPLETE_INDEX_ENTRIES = 1000;

/**
 * Is this index the whole market's canonical map?
 *
 * A partial index cannot support an accusation: a token whose canonical mint
 * is missing from the index looks like an impostor, and a receipt that calls
 * a real project a counterfeit is the one failure this product must never
 * produce.
 */
export function isWholeMarket(entries: CanonicalEntry[]): boolean {
  return entries.length >= MIN_COMPLETE_INDEX_ENTRIES;
}

/**
 * Read CoinGecko's complete coin list into canonical entries.
 *
 * An empty list is not a small market, and neither is a list where NOT ONE
 * coin carries a Solana platform. Both are failed reads, and treating either
 * as the whole market makes every real Solana token look non-canonical.
 * The caller therefore receives a non-empty list of Solana entries or an
 * exception.
 *
 * MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
 * first fix rejected only an EMPTY list. A non-empty list of junk - or a
 * schema change that drops `platforms.solana` - produced zero entries and
 * was still marked complete.
 */
export function parseCoinGeckoCanonicalEntries(list: unknown): CanonicalEntry[] {
  const entries: CanonicalEntry[] = [];
  if (Array.isArray(list)) {
    for (const c of list as any[]) {
      const mint = c?.platforms?.solana;
      if (!mint || typeof mint !== 'string') continue;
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
  }
  // ONE guard, because there is one rule: no Solana entry means no market.
  // An empty list, a malformed one, and a list with no Solana platform are
  // the same failed read, and two overlapping guards would let a mutation
  // remove one of them and still be covered by the other.
  if (entries.length === 0) {
    throw new Error('CoinGecko returned no usable Solana entry (an empty, malformed or Solana-less coin list)');
  }
  return entries;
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
    // An empty or malformed answer is not the whole market. Without this
    // check a 200 with `[]` produced an index of 1 entry marked COMPLETE,
    // and every real token then looked non-canonical - MEASURED DEFECT,
    // found by the 2026-12-12 adversarial review. Throwing here keeps
    // `complete` false and the gate closed.
    for (const entry of parseCoinGeckoCanonicalEntries(list)) {
      if (seen.has(entry.mint)) continue;
      seen.add(entry.mint);
      entries.push(entry);
    }
    /**
     * The list was read, but is it the WHOLE list?
     *
     * MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
     * non-empty but TRUNCATED answer - a proxy that cut the list short, or
     * a schema change that left a few hundred coins carrying a Solana
     * platform - was accepted as the whole market and marked COMPLETE. The
     * index then claimed to know which mint was the genuine one for every
     * name in the market, while it knew a fraction of it, and a token whose
     * canonical mint was in the missing part looked like an impostor.
     *
     * The rule is the one the committed snapshot already uses: an index of
     * fewer than a thousand entries is not the whole market. When the read
     * is partial the LAST GOOD index is kept instead - a partial read must
     * not replace a complete one - and the index is served as PARTIAL, so
     * the gate stays shut.
     */
    complete = isWholeMarket(entries);
    if (!complete) {
      const stale = indexCache.getStale(key);
      if (stale) return readCachedIndex(stale.value);
    }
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
  confidence: 'confirmed' | 'symbol-only' | 'visual' | 'unresolved';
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
 *   4. The ticker is written in LOOK-ALIKE characters that render as one
 *      canonical token's plain-ASCII ticker → IMPERSONATOR (visual).
 *   5. Otherwise                                → UNRESOLVED. We say nothing.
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
 * Step 5 is the important one. The cost of staying quiet is one missed
 * headline. The cost of guessing is a false accusation against a real
 * project, which costs the product.
 *
 * ── WHY STEP 4 IS SAFE ─────────────────────────────────────────────────────
 *
 * Step 4 fires only when the observed ticker CONTAINS a look-alike
 * character. A genuine token's own ticker is plain ASCII, so folding it
 * changes nothing and the branch never runs for it. On top of that the
 * folded string must exactly equal the plain-ASCII ticker of exactly one
 * different canonical mint. There is no edit distance and no similarity
 * score anywhere in it: an exact string equality after a character
 * substitution that the caller can read in the receipt's method string.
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

  // ── 4. a VISUAL impersonation: the ticker is written in look-alikes ───────
  //
  // A token can spell a real project's ticker with characters that render
  // as that ticker but are not it: "ՍЅⅮΤ" is pixel-identical to "USDT" in
  // a monospace font and is a different string. Exact matching cannot see
  // it, so without this step a $16M pool with $3.16 in it is reported as
  // UNRESOLVED and the market keeps the trick.
  //
  // THE RULE, and why it cannot accuse a real project:
  //
  //   1. the observed symbol must CONTAIN a look-alike character - an
  //      ordinary ASCII ticker is never folded, so a genuine token's own
  //      symbol can never trigger this branch;
  //   2. the folded string must EXACTLY equal the registered ticker of
  //      exactly one canonical token - no fuzzy matching, no edit distance;
  //   3. that canonical token must be written in PLAIN ASCII itself - a
  //      victim whose own ticker is also a look-alike proves nothing, and
  //      two look-alikes cannot accuse each other;
  //   4. it must not be a bridge/wrapper representation, for the reason
  //      every other path in this file keeps that rule; and
  //   5. it must be a DIFFERENT mint - the genuine mint returns at step 1
  //      and never reaches here at all.
  //
  // Every one of those five is a hard requirement, so the only way this
  // branch fires is on a token that spells someone else's ticker in
  // characters that look like it.
  const fold = foldConfusables(symbol);
  if (fold.changed) {
    const foldedOwners = (index.bySymbol.get(fold.folded) ?? []).filter(
      (e) =>
        e.mint !== mint &&
        !isRepresentationName(e.name) &&
        // The victim must be plain ASCII: two look-alikes cannot accuse
        // each other, and a genuine token's own ticker is plain ASCII.
        !foldConfusables(normalizeSymbol(e.symbol)).changed,
    );
    if (foldedOwners.length === 1) {
      const c = foldedOwners[0];
      return {
        mint,
        status: 'impersonator',
        isCanonical: false,
        impersonates: c,
        confidence: 'visual',
        method:
          `on-chain ticker "${symbol}" is written in ${fold.substitutions.length} look-alike character(s) ` +
          `(${fold.substitutions.map((x) => `${x.codepoint}->${x.to}`).join(', ')}) that render as ` +
          `"${fold.folded}", the registered ticker of ${c.name} (${c.source}); different mint`,
        symbolMatches,
        nameMatches,
      };
    }
  }

  // ── 5. say nothing ───────────────────────────────────────────────────────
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
