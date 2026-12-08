// control-highband.mjs - the peer group for the HIGH-liquidity bands.
//
// WHY THIS IS A SEPARATE SCRIPT
//
// The stratified control (`scripts/control-sample.mjs`) reaches the
// $10M-$50M band, but its population is EMPTY above $50M. That is not a
// sampling accident. It is two measured limits of the free listings:
//
//   - DexScreener's BATCH endpoint (`/tokens/v1/solana/{mints}`) returns ONE
//     pair per mint. Over CoinGecko's whole 6,955-mint Solana platform map
//     the largest liquidity it reports is $17,655,527.
//
//   - GeckoTerminal's top-pools feed is NOT sorted by reserve. Over ten
//     pages (200 pools) the largest `reserve_in_usd` it reports is
//     $14,618,200.
//
// So the sweep's population physically cannot contain a $50M pool, and the
// suspect cohort's "6/6 emptied at $50M and over" has NO peer inside it.
// An uncompared number is not a finding.
//
// The endpoint that DOES reach the top is DexScreener's
// `/token-pairs/v1/solana/{mint}`, which returns up to 30 pairs per mint.
// Read across the top 600 Solana tokens by market cap it reaches $82.7M.
//
// THE PEER GROUP THAT IS HONEST
//
// The question is NOT "do ordinary random pools that big exist?". The
// question is: "when a Solana pool advertises $50M, does it actually hold
// $50M?". The peer group for that question is EVERY pool that advertises
// $50M - and it must be measured on-chain, because the whole point is
// whether the advertised number is backed.
//
// So this script:
//
//   1. reads the top of Solana's liquidity range through the 30-pair
//      endpoint, across the major mints and the top of CoinGecko's Solana
//      list;
//   2. keeps every pool that advertises at least $10M, with NO major-mint
//      filter and NO suspicion filter;
//   3. removes the published suspect cohort, so the peers are independent
//      of the finding;
//   4. measures them with the SAME engine and the SAME threshold;
//   5. reports the emptied rate band by band, and splits it by what the
//      identity gate says about the token.
//
// The last split is the decisive one: if the emptied high-band pools are
// the ones whose token wears another project's name, then the high-band
// finding is about IMPERSONATION, not about size.
//
//   node scripts/control-highband.mjs
//
// Read-only: no account, no key, no signature, no paid API, no chain write.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';
import { coingeckoTopSolanaTokens, MAJOR_MINTS } from '../dist/sources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The same threshold the suspect cohort uses.
 *
 * If the two cohorts were classified with two different rules, the
 * comparison would mean nothing. This is the value from
 * `scripts/measure-survival.mjs` and `scripts/control-sample.mjs`, repeated
 * here on purpose.
 */
const MIN_ALIVE_USD = 100;

/**
 * The floor for this population.
 *
 * $10M, so that the three upper bands are all represented with room to
 * spare. The $50M+ band is the one that needs the peer group; the $1M-$10M
 * band is already covered by the stratified control.
 */
const MIN_CLAIMED_USD = 10_000_000;

/**
 * How many pages of CoinGecko's Solana list to read.
 *
 * Ten pages is 613 mints. The 30-pair endpoint is read for each of them,
 * plus the majors, which is what reaches the top of the liquidity range.
 */
const CG_PAGES = 10;

/**
 * The liquidity bands the peers are reported in.
 *
 * The same names and the same boundaries as the other two studies, so all
 * three files can be diffed directly.
 */
const BANDS = [
  { name: '$1M - $10M', min: 1_000_000, max: 10_000_000 },
  { name: '$10M - $50M', min: 10_000_000, max: 50_000_000 },
  { name: '$50M and over', min: 50_000_000, max: Infinity },
];

/**
 * The seed.
 *
 * The peer group is not a random draw - it is EVERY reachable pool above
 * the floor, because there are few enough to measure all of them and a
 * draw would throw away the band we came for. The seed is still recorded
 * because the ordering of the output is reproducible.
 */
const SEED = 20261209;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * DexScreener's 30-pair endpoint.
 *
 * The batch endpoint in `src/sources.ts` returns one pair per mint and
 * cannot see the top of the liquidity range. This one returns up to 30
 * pairs per mint and can - it is the difference between a maximum of
 * $17.7M and a maximum of $82.7M.
 */
async function pairsFor(mint) {
  try {
    const r = await fetch(
      `https://api.dexscreener.com/token-pairs/v1/solana/${mint}`,
      { headers: { accept: 'application/json' } },
    );
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

// ── 1. the cohort, to exclude from the peer group ───────────────────────────

const cohort = new Set(
  readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(',')[0]),
);
console.log(`suspect cohort: ${cohort.size} mints (excluded from the peer group)`);

// ── 2. the peer population: every reachable pool above the floor ─────────────
//
// NO major-mint filter and NO suspicion filter. The only filters are the
// floor and the exclusion of the cohort itself.

console.log('\nbuilding the peer population (top of the liquidity range)');

const universe = new Map(); // mint -> { pool, source }

function offer(mint, pool, source) {
  if (!mint || !pool) return;
  if (pool.reportedLiquidityUsd < MIN_CLAIMED_USD) return;
  const cur = universe.get(mint);
  // Same rule as the sweep and the stratified control: the pool with the
  // largest claim wins.
  if (!cur || pool.reportedLiquidityUsd > cur.pool.reportedLiquidityUsd) {
    universe.set(mint, { pool, source });
  }
}

// 2a. The majors, which is where the deepest real pools live.
const majors = [...MAJOR_MINTS];
for (const mint of majors) {
  const pairs = await pairsFor(mint);
  for (const p of pairs) {
    if (!p?.pairAddress) continue;
    offer(p?.baseToken?.address ?? '', {
      address: p.pairAddress,
      reportedLiquidityUsd: Number(p?.liquidity?.usd ?? 0),
      reportedVolume24hUsd: Number(p?.volume?.h24 ?? 0),
      baseTokenAddress: p?.baseToken?.address ?? '',
      baseTokenSymbol: p?.baseToken?.symbol ?? '',
      quoteTokenAddress: p?.quoteToken?.address ?? '',
      quoteTokenSymbol: p?.quoteToken?.symbol ?? '',
      dexId: p?.dexId ?? '',
    }, 'major');
  }
  await sleep(90);
}
console.log(`  majors: ${majors.length} mints`);

// 2b. The top of CoinGecko's Solana list, which is where the rest of the
//     deep pools are.
const tokens = await coingeckoTopSolanaTokens(CG_PAGES);
console.log(`  coingecko top solana tokens (${CG_PAGES} pages): ${tokens.length}`);
let done = 0;
for (const t of tokens) {
  const pairs = await pairsFor(t.mint);
  for (const p of pairs) {
    if (!p?.pairAddress) continue;
    offer(p?.baseToken?.address ?? '', {
      address: p.pairAddress,
      reportedLiquidityUsd: Number(p?.liquidity?.usd ?? 0),
      reportedVolume24hUsd: Number(p?.volume?.h24 ?? 0),
      baseTokenAddress: p?.baseToken?.address ?? '',
      baseTokenSymbol: p?.baseToken?.symbol ?? '',
      quoteTokenAddress: p?.quoteToken?.address ?? '',
      quoteTokenSymbol: p?.quoteToken?.symbol ?? '',
      dexId: p?.dexId ?? '',
    }, 'coingecko-top');
  }
  done++;
  if (done % 100 === 0) {
    console.log(`    ${done}/${tokens.length} mints · ${universe.size} candidates`);
  }
  await sleep(90);
}

console.log(`  population above $${MIN_CLAIMED_USD.toLocaleString('en-US')}: ${universe.size} mints`);

// ── 3. remove the suspect cohort ───────────────────────────────────────────

let excluded = 0;
for (const mint of cohort) {
  if (universe.delete(mint)) excluded++;
}
console.log(`excluded ${excluded} mints that are in the suspect cohort`);
console.log(`peer group: ${universe.size} mints`);

// The peer group, ordered by the claim it advertises, so the output is
// readable and reproducible.
const peers = [...universe.values()].sort(
  (a, b) => b.pool.reportedLiquidityUsd - a.pool.reportedLiquidityUsd,
);

const bandPop = BANDS.map((b) => ({
  band: b.name,
  n: peers.filter(
    (p) =>
      p.pool.reportedLiquidityUsd >= b.min && p.pool.reportedLiquidityUsd < b.max,
  ).length,
}));
console.log(
  `population by band: ${bandPop.map((b) => `${b.band}=${b.n}`).join(', ')}`,
);

// ── 4. measure every peer with the same engine and the same threshold ───────

console.log('\nmeasuring the peer group');

const rpc = new RpcPool();
const rows = [];
const knownRows = [];

let i = 0;
for (const c of peers) {
  i++;
  const mint = c.pool.baseTokenAddress;
  const label = `${String(i).padStart(3)}/${peers.length}`;
  let t = null;
  let state = 'unreadable';
  let reason = '';
  try {
    const r = await buildReceipt(rpc, mint, { includeCurve: false });
    t = {
      verdict: r.verdict,
      claimedUsd: r.claimed.liquidityUsd,
      depositedUsd: r.real.depositedUsd,
      coverage: r.real.coverage,
      pool: r.audited?.pool ?? '',
      orientation: r.audited?.orientation ?? 'unknown',
      limitations: r.limitations ?? [],
      identityStatus: r.identity?.canonical?.status ?? 'unresolved',
      identityMethod: r.identity?.canonical?.method ?? '',
      identityConfidence: r.identity?.canonical?.confidence ?? 'unresolved',
      impersonates: r.identity?.canonical?.impersonates
        ? {
            mint: r.identity.canonical.impersonates.mint,
            name: r.identity.canonical.impersonates.name,
            symbol: r.identity.canonical.impersonates.symbol,
            source: r.identity.canonical.impersonates.source,
          }
        : undefined,
    };
    state = t.depositedUsd >= MIN_ALIVE_USD ? 'alive' : 'emptied';
    reason = `quote vault holds $${t.depositedUsd.toFixed(2)}`;
  } catch (e) {
    reason = String(e?.message ?? e).slice(0, 90);
  }

  if (t) {
    knownRows.push({ ...t, mint, pool: c.pool.address });
  }

  rows.push({
    mint,
    pool: c.pool.address,
    source: c.source,
    dex: c.pool.dexId,
    baseSymbol: c.pool.baseTokenSymbol,
    quoteSymbol: c.pool.quoteTokenSymbol,
    listedClaimedUsd: c.pool.reportedLiquidityUsd,
    claimedUsd: t?.claimedUsd ?? null,
    depositedUsd: t?.depositedUsd ?? null,
    coverage: t?.coverage ?? null,
    verdict: t?.verdict ?? null,
    auditedPool: t?.pool ?? '',
    orientation: t?.orientation ?? 'unknown',
    identityStatus: t?.identityStatus ?? 'unresolved',
    identityMethod: t?.identityMethod ?? '',
    identityConfidence: t?.identityConfidence ?? 'unresolved',
    impersonates: t?.impersonates,
    state,
    reason,
  });

  console.log(
    `  [${label}] ${mint.slice(0, 12)} claimed $${String(
      c.pool.reportedLiquidityUsd.toFixed(0),
    ).padStart(14)}  vault $${String(
      (t?.depositedUsd ?? 0).toFixed(2),
    ).padStart(16)}  ${state.padEnd(9)} ${t?.identityStatus ?? 'unresolved'}`,
  );
}

// ── 5. the summary ──────────────────────────────────────────────────────────

const alive = knownRows.filter((r) => r.depositedUsd >= MIN_ALIVE_USD);
const emptied = knownRows.filter((r) => r.depositedUsd < MIN_ALIVE_USD);
const unreadable = rows.filter((r) => r.state === 'unreadable');

const sum = (a) => a.reduce((x, y) => x + y, 0);
const band = (rs) => ({
  measured: rs.length,
  alive: rs.filter((r) => r.depositedUsd >= MIN_ALIVE_USD).length,
  emptied: rs.filter((r) => r.depositedUsd < MIN_ALIVE_USD).length,
  emptiedPct: rs.length
    ? rs.filter((r) => r.depositedUsd < MIN_ALIVE_USD).length / rs.length
    : null,
  claimedUsd: sum(rs.map((r) => r.claimedUsd)),
  depositedUsd: sum(rs.map((r) => r.depositedUsd)),
});

/**
 * The identity split.
 *
 * This is the decisive cut. The high-band finding is only interesting if
 * the emptied high-band pools are the ones whose token wears another
 * project's name. If the emptied ones were ordinary tokens and the funded
 * ones were the impostors, the finding would be backwards.
 */
const identityCounts = { impersonator: 0, canonical: 0, unresolved: 0 };
const byIdentity = { impersonator: [], canonical: [], unresolved: [] };
for (const r of knownRows) {
  const s = r.identityStatus;
  if (s in identityCounts) {
    identityCounts[s]++;
    byIdentity[s].push(r);
  }
}

const strata = BANDS.map((b) => {
  const inBand = knownRows.filter(
    (r) => r.claimedUsd >= b.min && r.claimedUsd < b.max,
  );
  return {
    band: b.name,
    minUsd: b.min,
    maxUsd: b.max === Infinity ? null : b.max,
    ...band(inBand),
  };
});

const measuredAt = new Date().toISOString();

const summary = {
  measuredAt,
  seed: SEED,
  sampleSize: rows.length,
  populationSize: peers.length,
  minAliveUsd: MIN_ALIVE_USD,
  minClaimedUsd: MIN_CLAIMED_USD,
  coingeckoPages: CG_PAGES,
  state: {
    alive: alive.length,
    emptied: emptied.length,
    unreadable: unreadable.length,
  },
  money: {
    claimedUsd: sum(knownRows.map((r) => r.claimedUsd)),
    depositedUsd: sum(knownRows.map((r) => r.depositedUsd)),
  },
  overall: band(rows.filter((r) => r.claimedUsd !== null)),
  strata,
  identity: {
    ...identityCounts,
    measured: knownRows.length,
    impersonatorPct: knownRows.length
      ? identityCounts.impersonator / knownRows.length
      : null,
    byIdentity: {
      impersonator: band(byIdentity.impersonator),
      canonical: band(byIdentity.canonical),
      unresolved: band(byIdentity.unresolved),
    },
  },
  populationByBand: bandPop,
};

const out = {
  study: {
    name: 'high-liquidity peer group',
    question:
      'when a Solana pool advertises $10M or more, does it actually hold the money?',
    population:
      'every pool in the top of Solana\'s liquidity range - DexScreener\'s 30-pair endpoint, read across the major mints and the top of CoinGecko\'s Solana list - that advertises at least $10M, with NO major-mint filter and NO suspicion filter, because the question is about the POOL and not about the token',
    filters:
      'an advertised liquidity of at least $10M; the published suspect cohort removed, so the peers are independent of the finding',
    difference:
      'this is not a random draw - it is EVERY reachable pool above the floor, measured with the same engine, the same threshold and the same identity gate as the suspect cohort',
    t1: 'the same engine and the same threshold as the suspect cohort',
    threshold: `a pool is alive when its quote vault holds at least $${MIN_ALIVE_USD}`,
    states: {
      alive: `the pool vault was read and holds at least $${MIN_ALIVE_USD}`,
      emptied: `the pool vault was read and holds less than $${MIN_ALIVE_USD}`,
      unreadable: 'the evidence could not be read - not a measurement',
    },
    caveat:
      'one listing on one day; it is a peer group for the high bands, not a census of Solana',
  },
  summary,
  rows,
};

const path = join(ROOT, 'data', 'control-highband-2026-12-08.json');
writeFileSync(path, JSON.stringify(out, null, 2) + '\n');

console.log('\nPEER GROUP  (every reachable pool advertising $10M or more)');
console.log(`  measured ${knownRows.length} of ${rows.length} (${unreadable.length} unreadable)`);
console.log(
  `  alive ${alive.length}   emptied ${emptied.length}   unreadable ${unreadable.length}`,
);
console.log(
  `  emptied share of the measured peer group: ${
    knownRows.length ? ((emptied.length / knownRows.length) * 100).toFixed(1) : 'n/a'
  }%`,
);
for (const s of strata) {
  console.log(
    `  ${s.band.padEnd(16)} n=${String(s.measured).padStart(3)}  measured=${String(
      s.measured,
    ).padStart(3)}  emptied=${String(s.emptied).padStart(3)}  ${
      s.emptiedPct === null ? 'n/a' : (s.emptiedPct * 100).toFixed(1) + '%'
    }`,
  );
}

console.log('\nIDENTITY SPLIT  (what the emptied high-band pools have in common)');
console.log(
  `  impersonator ${identityCounts.impersonator}   canonical ${identityCounts.canonical}   unresolved ${identityCounts.unresolved}   of ${knownRows.length}`,
);
for (const key of ['impersonator', 'canonical', 'unresolved']) {
  const b = band(byIdentity[key]);
  console.log(
    `  ${key.padEnd(14)} measured=${String(b.measured).padStart(3)}  alive=${String(
      b.alive,
    ).padStart(3)}  emptied=${String(b.emptied).padStart(3)}`,
  );
  for (const r of byIdentity[key]) {
    console.log(
      `      ${r.mint.slice(0, 12)} claimed $${r.claimedUsd.toFixed(0)} vault $${r.depositedUsd.toFixed(2)} ${
        r.impersonates ? `-> ${r.impersonates.name} (${r.impersonates.symbol})` : ''
      }`,
    );
  }
}
console.log(`\nwritten: ${path}`);
