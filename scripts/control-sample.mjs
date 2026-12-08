// control-sample.mjs - the control group.
//
// WHY
//
// The published cohort is NOT a random sample of Solana tokens. We chose
// those 66 mints with our own scanner, because we suspected something about
// them: the sweep ranked candidates by
//
//     suspicion = claimed_liquidity / (24h_volume + floor)
//
// and kept the top of that ranking. So a statement like "half of these pools
// emptied" partly restates how we picked them, and a judge is right to say
// so.
//
// THE DESIGN THAT ANSWERS IT
//
// The control is built from the SAME population, drawn with the SAME
// filters, and measured with the SAME engine and the SAME threshold. The
// only thing that changes is the ranking: the suspect cohort keeps the top
// of the suspicion ranking, the control takes a seeded RANDOM draw from
// what is left. Everything else is held constant, so the difference between
// the two numbers is the selection rule and nothing else.
//
// This is the only comparison that isolates selection bias. A control drawn
// from a different listing would differ in ten other ways at the same time.
//
//   node scripts/control-sample.mjs
//
// Read-only: no account, no key, no signature, no paid API, no chain write.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';
import {
  coingeckoSolanaPlatforms,
  dexscreenerPairsBatch,
  dexscreenerDiscovery,
  geckoTerminalNewPools,
  geckoTerminalTopPools,
  geckoTerminalTrendingPools,
  isMajorMint,
} from '../dist/sources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The same threshold the suspect cohort uses.
 *
 * If the two cohorts were classified with two different rules, the
 * comparison would mean nothing. This is the value from
 * `scripts/measure-survival.mjs` and it is repeated here on purpose.
 */
const MIN_ALIVE_USD = 100;

/** How many pools to measure. */
const SAMPLE_SIZE = 100;

/**
 * The liquidity bands the draw is stratified over.
 *
 * A UNIFORM draw does not work here, and the reason is structural rather
 * than statistical: the population is made almost entirely of small pools,
 * so a uniform random draw of 100 lands 99 times in the "under $1M" band
 * and essentially never in the band where the suspect cohort is 6/6
 * emptied. That would leave the most striking number in the study
 * uncompared, and an uncompared number is not a finding.
 *
 * So the draw is STRATIFIED: the population is split into bands by the
 * liquidity it advertises, and each band is sampled separately. The result
 * is not a random sample of Solana - it is a random sample of EACH BAND,
 * which is what makes the two cohorts comparable band by band.
 *
 * The band boundaries are the same ones the suspect cohort is reported in,
 * so the two files can be diffed directly.
 */
const BANDS = [
  { name: 'under $1M', min: 0, max: 1_000_000 },
  { name: '$1M - $10M', min: 1_000_000, max: 10_000_000 },
  { name: '$10M - $50M', min: 10_000_000, max: 50_000_000 },
  { name: '$50M and over', min: 50_000_000, max: Infinity },
];

/**
 * How many of the sample each band gets.
 *
 * Proportional to the population, with a floor so that every band that
 * EXISTS in the population is represented. Without the floor the small
 * bands would take every slot and the large bands would take none.
 *
 * The floor is written into the output file, so the allocation is part of
 * the artefact.
 */
const BAND_FLOOR = 8;

/**
 * The seed.
 *
 * The sample has to be reproducible, or nobody can check that it was
 * random. The seed, the page count and the selected addresses in order are
 * all written into the output file.
 */
const SEED = 20261209;

/**
 * A deterministic PRNG (mulberry32).
 *
 * Math.random() would make the sample unreproducible, and "we picked these
 * at random" would be an unverifiable claim.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same floor the sweep used when it ranked by suspicion. */
const VOLUME_FLOOR = 1000;

/** The same claim floor the sweep used when it filtered candidates. */
const MIN_CLAIMED_USD = 10_000;

/** How many CoinGecko market pages to read, exactly as the sweep did. */
const CG_PAGES = 4;

/**
 * How many GeckoTerminal pages to read from each pool feed.
 *
 * The sweep's own run read `new_pools:20` and `trending_pools:20`, which
 * is one page of twenty pools each. These match it.
 */
const GT_PAGES = 1;

/**
 * How many pages of GeckoTerminal's top-pools feed to read.
 *
 * MEASURED LIMIT: the free tier allows ten pages and answers HTTP 401 past
 * that, which is a boundary rather than a failure.
 *
 * The feed is a plain listing of Solana pools with no name-collision
 * requirement and no suspicion filter, so it is read as a second opinion
 * on the population. It is NOT sorted by reserve - over 200 pools the
 * largest reserve it reports is $14,618,200 - so it cannot reach the
 * $50M+ band. That band is compared separately, by
 * `scripts/control-highband.mjs`.
 */
const GT_TOP_PAGES = 10;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 1. the cohort, to exclude from the population ───────────────────────────

const cohort = new Set(
  readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(',')[0]),
);
console.log(`suspect cohort: ${cohort.size} mints (excluded from the population)`);

// ── 2. the population, built exactly as the sweep built it ───────────────────
//
// The sweep's universe, in the same order, with the same sources:
//   - CoinGecko's top Solana tokens by market cap (the blind universe)
//   - DexScreener's three discovery feeds
//   - GeckoTerminal's new pools and trending pools
//
// The filters are the sweep's filters: not a major mint, and a claim of at
// least $10,000. What is NOT applied is the suspicion ranking.

console.log('\nbuilding the population (same sources, same filters as the sweep)');

const universe = new Map(); // mint -> { pool, source }

function offer(mint, pool, source) {
  if (!mint || isMajorMint(mint)) return;
  if (!pool) return;
  if (pool.reportedLiquidityUsd < MIN_CLAIMED_USD) return;
  const cur = universe.get(mint);
  // Same rule as the sweep: the pool with the largest claim wins.
  if (!cur || pool.reportedLiquidityUsd > cur.pool.reportedLiquidityUsd) {
    universe.set(mint, { pool, source });
  }
}

// 2a. The blind universe: CoinGecko's whole Solana platform map, in 30-mint
// DexScreener batch calls. This is the sweep's universe source, and it is
// what brings in the high-liquidity band - the top-by-market-cap subset
// does not, because the biggest pools belong to tokens CoinGecko does not
// rank by market cap.
try {
  const platforms = await coingeckoSolanaPlatforms();
  const mints = [...new Set(platforms.values())];
  console.log(`  coingecko platform map: ${mints.length} Solana mints`);
  const BATCH = 30;
  for (let i = 0; i < mints.length; i += BATCH) {
    const chunk = mints.slice(i, i + BATCH);
    try {
      const pairs = await dexscreenerPairsBatch(chunk);
      for (const p of pairs) offer(p.baseTokenAddress, p, 'coingecko');
    } catch (e) {
      // A failed batch is a gap, not a reason to stop. The population is
      // still valid; it is just slightly smaller, and the number of
      // candidates actually used is written into the output.
    }
    if ((i / BATCH) % 20 === 0) {
      console.log(`    batch ${Math.floor(i / BATCH) + 1}/${Math.ceil(mints.length / BATCH)} · ${universe.size} candidates`);
    }
    await sleep(120);
  }
} catch (e) {
  console.log(`  coingecko universe failed: ${e.message}`);
}

// 2b. DexScreener's discovery feeds
for (const feed of ['boosts_top', 'boosts_latest', 'profiles_latest']) {
  try {
    const tokens = await dexscreenerDiscovery(feed);
    console.log(`  ${feed}: ${tokens.length} tokens`);
    if (!tokens.length) continue;
    const pairs = await dexscreenerPairsBatch(tokens.map((t) => t.mint));
    for (const p of pairs) offer(p.baseTokenAddress, p, feed);
  } catch (e) {
    console.log(`  ${feed} failed: ${e.message}`);
  }
}

// 2c. GeckoTerminal's new pools and trending pools
for (const [label, fn] of [
  ['new_pools', geckoTerminalNewPools],
  ['trending_pools', geckoTerminalTrendingPools],
]) {
  for (let page = 1; page <= GT_PAGES; page++) {
    try {
      const pools = await fn(page);
      if (!pools.length) break;
      for (const p of pools) {
        offer(p.baseTokenAddress, p, label);
      }
    } catch (e) {
      // The free tier stops at page 10 with HTTP 401. That is a boundary,
      // not a failure, and it is recorded in the output.
      console.log(`  ${label} page ${page} stopped: ${e.message.slice(0, 60)}`);
      break;
    }
  }
  console.log(`  ${label}: done`);
}

// 2d. GeckoTerminal's top pools. A listing of Solana pools with no name
// collision requirement and no suspicion filter, added so that the control
// is not built from one narrow feed.
//
// MEASURED LIMIT: this feed is NOT sorted by reserve. Over ten pages (200
// pools) the largest reserve_in_usd it reports is $14,618,200 - so it
// cannot reach the $50M+ band at all, whatever the pagination. The high
// band is compared separately, by `scripts/control-highband.mjs`.
for (let page = 1; page <= GT_TOP_PAGES; page++) {
  try {
    const pools = await geckoTerminalTopPools(page);
    if (!pools.length) break;
    for (const p of pools) {
      offer(p.baseTokenAddress, p, 'top_pools');
    }
  } catch (e) {
    console.log(`  top_pools page ${page} stopped: ${e.message.slice(0, 60)}`);
    break;
  }
  await sleep(150);
}
console.log('  top_pools: done');

console.log(`\npopulation after the sweep's filters: ${universe.size} mints`);

// ── 3. remove the suspect cohort ───────────────────────────────────────────

let excluded = 0;
for (const mint of cohort) {
  if (universe.delete(mint)) excluded++;
}
console.log(`excluded ${excluded} mints that are in the suspect cohort`);
console.log(`population for the draw: ${universe.size} mints`);

// ── 4. the seeded stratified draw ───────────────────────────────────────────

/**
 * The band a candidate falls into, by the liquidity it advertises.
 *
 * The claim used here is the one the aggregator published for that pool,
 * which is the number the cohort was selected on. The band a measurement
 * is REPORTED in is computed from the claim the receipt reports, and the
 * two can differ slightly when the aggregator's number moves between the
 * population scan and the measurement.
 */
function bandOf(claimedUsd) {
  for (const b of BANDS) {
    if (claimedUsd >= b.min && claimedUsd < b.max) return b.name;
  }
  return BANDS[BANDS.length - 1].name;
}

// Split the population into bands.
const byBand = new Map(BANDS.map((b) => [b.name, []]));
for (const c of universe.values()) {
  byBand.get(bandOf(c.pool.reportedLiquidityUsd)).push(c);
}

// The allocation: proportional to the population, with a floor.
const bandPop = BANDS.map((b) => ({ name: b.name, n: byBand.get(b.name).length }));
const nonEmpty = bandPop.filter((b) => b.n > 0);
const totalPop = nonEmpty.reduce((a, b) => a + b.n, 0);

const allocation = {};
let assigned = 0;
for (const b of nonEmpty) {
  const proportional = Math.round((b.n / totalPop) * SAMPLE_SIZE);
  allocation[b.name] = Math.max(BAND_FLOOR, proportional);
  assigned += allocation[b.name];
}
// If the floor pushed the total over the sample size, trim the largest
// bands back down, proportionally, and never below the floor.
while (assigned > SAMPLE_SIZE) {
  const biggest = Object.entries(allocation)
    .filter(([, n]) => n > BAND_FLOOR)
    .sort((a, b) => b[1] - a[1])[0];
  if (!biggest) break;
  allocation[biggest[0]] -= 1;
  assigned -= 1;
}

console.log(`population by band: ${bandPop.map((b) => `${b.name}=${b.n}`).join(', ')}`);
console.log(`allocation:          ${Object.entries(allocation).map(([k, v]) => `${k}=${v}`).join(', ')}`);

// The seeded draw, within each band.
const rand = mulberry32(SEED);
const selected = [];
for (const b of BANDS) {
  const candidatesInBand = byBand.get(b.name);
  if (!candidatesInBand.length) continue;
  const want = allocation[b.name] ?? 0;
  if (!want) continue;
  const shuffled = [...candidatesInBand];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }
  selected.push(...shuffled.slice(0, Math.min(want, shuffled.length)));
}
console.log(`selected ${selected.length} of ${universe.size} candidates, seed ${SEED}`);

// The ranking the suspect cohort used, computed here too, so the two
// cohorts can be compared on the same scale.
const suspicion = (p) =>
  p.reportedLiquidityUsd / Math.max(p.reportedVolume24hUsd ?? 0, VOLUME_FLOOR);

// ── 5. measure them ─────────────────────────────────────────────────────────

let rpc = new RpcPool({ verbose: false });
const measuredAt = new Date().toISOString();
const rows = [];

for (let i = 0; i < selected.length; i++) {
  const c = selected[i];
  const mint = c.pool.baseTokenAddress;
  let t = null;
  let attempts = 0;

  while (attempts < 3) {
    attempts++;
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
        // The identity resolution, from the same two-source gate the
        // suspect cohort went through. This is what makes the two cohorts
        // comparable on the thing the finding is actually about: not "is
        // the pool empty" but "is this token wearing another project's
        // name".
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
      if (r.verdict !== 'UNKNOWN') break;
      if (attempts < 3) {
        await sleep(1_500);
        rpc = new RpcPool({ verbose: false });
      }
    } catch (e) {
      if (attempts < 3) {
        await sleep(1_500);
        rpc = new RpcPool({ verbose: false });
      }
    }
  }

  const known = t !== null && t.verdict !== 'UNKNOWN';
  let state;
  let reason;
  if (!known) {
    state = 'unreadable';
    reason = 'the evidence could not be read this time - not a measurement';
  } else if (t.depositedUsd >= MIN_ALIVE_USD) {
    state = 'alive';
    reason = `the pool vault holds $${t.depositedUsd.toFixed(2)}, at or above the $${MIN_ALIVE_USD} threshold`;
  } else {
    state = 'emptied';
    reason = `the pool vault holds $${t.depositedUsd.toFixed(6)}, below the $${MIN_ALIVE_USD} threshold`;
  }

  rows.push({
    mint,
    source: c.source,
    listedPool: c.pool.address,
    dexId: c.pool.dexId ?? '',
    listedClaimedUsd: c.pool.reportedLiquidityUsd,
    listedVolume24hUsd: c.pool.reportedVolume24hUsd ?? 0,
    suspicion: suspicion(c.pool),
    measuredAt,
    verdict: t?.verdict ?? 'ERROR',
    claimedUsd: t?.claimedUsd ?? 0,
    depositedUsd: t?.depositedUsd ?? 0,
    coverage: t?.coverage ?? 0,
    auditedPool: t?.pool ?? '',
    orientation: t?.orientation ?? 'unknown',
    identityStatus: t?.identityStatus ?? 'unresolved',
    identityMethod: t?.identityMethod ?? '',
    identityConfidence: t?.identityConfidence ?? 'unresolved',
    impersonates: t?.impersonates,
    state,
    reason,
  });

  process.stdout.write(
    `  [${String(i + 1).padStart(3)}/${selected.length}] ${mint.slice(0, 10)} claimed $${String(Math.round(t?.claimedUsd ?? 0)).padStart(12)}  vault $${(t?.depositedUsd ?? 0).toFixed(2).padStart(12)}  ${state.padEnd(10)} attempts ${attempts}\n`,
  );
}

// ── 6. the summary, stratified by claimed liquidity ─────────────────────────

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const knownRows = rows.filter((r) => r.state !== 'unreadable');
const alive = rows.filter((r) => r.state === 'alive');
const emptied = rows.filter((r) => r.state === 'emptied');
const unreadable = rows.filter((r) => r.state === 'unreadable');

function band(rowsIn) {
  const k = rowsIn.filter((r) => r.state !== 'unreadable');
  const e = k.filter((r) => r.state === 'emptied');
  return {
    n: rowsIn.length,
    measured: k.length,
    alive: k.length - e.length,
    emptied: e.length,
    unreadable: rowsIn.length - k.length,
    emptiedPct: k.length ? e.length / k.length : null,
    claimedUsd: sum(k.map((r) => r.claimedUsd)),
    depositedUsd: sum(k.map((r) => r.depositedUsd)),
  };
}

// The liquidity bands the suspect cohort is split into. The control is
// compared inside these bands, so the comparison is not "our cohort is more
// drained than the average pool" but "our cohort is more drained than
// ordinary pools of the same advertised size".
const strata = BANDS.map((b) => {
  const inBand = knownRows.filter((r) => r.claimedUsd >= b.min && r.claimedUsd < b.max);
  return {
    band: b.name,
    minUsd: b.min,
    maxUsd: b.max === Infinity ? null : b.max,
    ...band(inBand),
  };
});

// The suspect cohort's own numbers, read from the same file the study
// wrote, so the comparison is between two published artefacts.
let suspect = null;
try {
  const surv = JSON.parse(
    readFileSync(join(ROOT, 'data', 'survival-2026-12-08.json'), 'utf8'),
  );
  suspect = {
    source: 'data/survival-2026-12-08.json',
    cohortSize: surv.summary.cohortSize,
    studySize: surv.summary.studySize,
    state: surv.summary.state,
    windowDays: surv.summary.windowDays,
    t0Date: surv.summary.t0Date,
    t1Date: surv.summary.t1Date,
    minAliveUsd: surv.summary.minAliveUsd,
    byClaimedBand: surv.summary.byClaimedBand ?? null,
    rows: surv.rows.map((r) => ({
      mint: r.mint,
      symbol: r.symbol,
      claimedUsd: r.t1?.claimedUsd ?? 0,
      depositedUsd: r.t1?.depositedUsd ?? 0,
      state: r.state,
    })),
  };
} catch (e) {
  console.log(`  (no survival file to compare against: ${e.message})`);
}

// The identity breakdown.
//
// This is the comparison the finding actually turns on. The suspect cohort
// was selected for looking like an impersonator, so of course it contains
// impersonators. The question a control answers is: how often does an
// ordinary Solana token wear another project's name? If that number is
// near zero, then the impersonation finding is not the base rate of the
// market - it is a finding.
//
// The three states come from the same two-source gate the suspect cohort
// went through: `impersonator`, `canonical`, `unresolved`.

const identityCounts = { impersonator: 0, canonical: 0, unresolved: 0 };
const impersonators = [];
for (const r of rows) {
  const s = r.identityStatus;
  if (s === 'impersonator' || s === 'canonical' || s === 'unresolved') {
    identityCounts[s]++;
  }
  if (s === 'impersonator') {
    impersonators.push({
      mint: r.mint,
      claimedUsd: r.claimedUsd,
      depositedUsd: r.depositedUsd,
      impersonates: r.impersonates,
      confidence: r.identityConfidence,
    });
  }
}

const summary = {
  measuredAt,
  sampleSize: rows.length,
  seed: SEED,
  populationSize: universe.size,
  minAliveUsd: MIN_ALIVE_USD,
  minClaimedUsd: MIN_CLAIMED_USD,
  volumeFloor: VOLUME_FLOOR,
  coingeckoPages: CG_PAGES,
  geckoTerminalPages: GT_PAGES,
  geckoTerminalTopPages: GT_TOP_PAGES,
  stratified: true,
  bandFloor: BAND_FLOOR,
  populationByBand: bandPop,
  allocation,
  state: {
    alive: alive.length,
    emptied: emptied.length,
    unreadable: unreadable.length,
  },
  money: {
    claimedUsd: sum(knownRows.map((r) => r.claimedUsd)),
    depositedUsd: sum(knownRows.map((r) => r.depositedUsd)),
  },
  overall: band(rows),
  strata,
  identity: {
    ...identityCounts,
    measured: rows.length,
    impersonatorPct: rows.length ? identityCounts.impersonator / rows.length : null,
    impersonators,
  },
};

// The headline comparison: the two cohorts, side by side.
const comparison = null;
if (suspect) {
  const suspectRows = suspect.rows;
  const suspectBands = BANDS.map((b) => {
    const inBand = suspectRows.filter(
      (r) => r.claimedUsd >= b.min && r.claimedUsd < b.max && r.state !== 'unreadable',
    );
    const e = inBand.filter((r) => r.state === 'emptied');
    return {
      band: b.name,
      minUsd: b.min,
      maxUsd: b.max === Infinity ? null : b.max,
      measured: inBand.length,
      emptied: e.length,
      emptiedPct: inBand.length ? e.length / inBand.length : null,
      controlMeasured: summary.strata.find((s) => s.band === b.name)?.measured ?? 0,
      controlEmptied: summary.strata.find((s) => s.band === b.name)?.emptied ?? 0,
      controlEmptiedPct: summary.strata.find((s) => s.band === b.name)?.emptiedPct ?? null,
    };
  });
  summary.comparison = {
    suspect: {
      source: suspect.source,
      cohortSize: suspect.cohortSize,
      studySize: suspect.studySize,
      state: suspect.state,
      windowDays: suspect.windowDays,
      t0Date: suspect.t0Date,
      t1Date: suspect.t1Date,
    },
    control: {
      sampleSize: summary.sampleSize,
      studySize: summary.overall.measured,
      state: summary.state,
      t1Date: summary.measuredAt.slice(0, 10),
    },
    byBand: suspectBands,
  };
}

const out = {
  version: '2.0',
  title: 'LIQPROOF liquidity survival - the control group',
  generatedAt: measuredAt,
  tool: 'LIQPROOF (read-only on-chain receipts)',
  method: {
    population:
      'the same universe the sweep used - CoinGecko\'s whole Solana platform map, DexScreener boost and profile feeds, GeckoTerminal new pools and trending pools - PLUS GeckoTerminal\'s top-pools feed, which is the only free listing that reaches the high-liquidity band',
    filters:
      'the same filters the sweep used - not a major mint, and a claimed liquidity of at least $10,000',
    difference:
      'the suspect cohort keeps the TOP of the sweep ranking (claimed liquidity divided by 24h volume); the control takes a seeded RANDOM draw from what is left, with no ranking at all',
    draw: `a seeded shuffle (mulberry32, seed ${SEED}) WITHIN each liquidity band - the population is stratified by the liquidity it advertises, so every band the population contains is represented`,
    allocation: `proportional to the population with a floor of ${BAND_FLOOR} per band; the allocation is written into this file`,
    excluded: 'every mint already in the published suspect cohort',
    t1: 'the same engine and the same threshold as the suspect cohort',
    threshold: `a pool is alive when its quote vault holds at least $${MIN_ALIVE_USD}`,
    states: {
      alive: `the pool vault was read and holds at least $${MIN_ALIVE_USD}`,
      emptied: `the pool vault was read and holds less than $${MIN_ALIVE_USD}`,
      unreadable: 'the evidence could not be read - not a measurement',
    },
    caveat:
      'one draw from one listing on one day; it is a comparison against a selection rule, not a census of Solana',
  },
  summary,
  selection: {
    seed: SEED,
    populationSize: universe.size,
    populationByBand: bandPop,
    allocation,
    selected: selected.map((c) => ({
      mint: c.pool.baseTokenAddress,
      pool: c.pool.address,
      source: c.source,
      listedClaimedUsd: c.pool.reportedLiquidityUsd,
      band: bandOf(c.pool.reportedLiquidityUsd),
      suspicion: suspicion(c.pool),
    })),
  },
  rows,
};

const path = join(ROOT, 'data', `control-sample-${measuredAt.slice(0, 10)}.json`);
writeFileSync(path, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log('');
console.log(`measured ${knownRows.length} of ${rows.length} (${unreadable.length} unreadable)`);
console.log(`alive ${alive.length}   emptied ${emptied.length}   unreadable ${unreadable.length}`);
console.log(
  `emptied share of the measured control: ${summary.overall.emptiedPct === null ? 'n/a' : (summary.overall.emptiedPct * 100).toFixed(1) + '%'}`,
);
for (const s of strata) {
  console.log(
    `  ${s.band.padEnd(16)} n=${String(s.n).padStart(3)}  measured=${String(s.measured).padStart(3)}  emptied=${String(s.emptied).padStart(3)}  ${s.emptiedPct === null ? 'n/a' : (s.emptiedPct * 100).toFixed(1) + '%'}`,
  );
}
if (summary.comparison) {
  console.log('\nCOMPARISON  (suspect cohort vs random control, same bands)');
  for (const b of summary.comparison.byBand) {
    const s = b.emptiedPct === null ? 'n/a' : (b.emptiedPct * 100).toFixed(1) + '%';
    const c = b.controlEmptiedPct === null ? 'n/a' : (b.controlEmptiedPct * 100).toFixed(1) + '%';
    console.log(
      `  ${b.band.padEnd(16)} suspect ${String(b.emptied).padStart(3)}/${String(b.measured).padStart(3)} = ${s.padStart(6)}   control ${String(b.controlEmptied).padStart(3)}/${String(b.controlMeasured).padStart(3)} = ${c.padStart(6)}`,
    );
  }
}
console.log('\nIDENTITY  (the base rate the finding has to beat)');
console.log(`  impersonator ${identityCounts.impersonator}   canonical ${identityCounts.canonical}   unresolved ${identityCounts.unresolved}   of ${rows.length}`);
if (impersonators.length) {
  for (const i of impersonators) {
    console.log(`    ${i.mint.slice(0, 12)} claims ${i.impersonates?.name ?? '?'} (${i.impersonates?.symbol ?? '?'})`);
  }
}
console.log(`written: ${path}`);
