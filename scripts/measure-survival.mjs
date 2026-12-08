// measure-survival.mjs - measure the published cohort a second time.
//
// WHY
//
// LIQPROOF publishes a dated snapshot. On 2026-12-04/05 it measured 66
// tokens and recorded what each one's pool vault actually held. The claim on
// those tokens was recorded next to the deposit, so the file already carries
// a T0 measurement.
//
// Measuring the SAME mints again turns that snapshot into a longitudinal
// study: what happened to the money behind these claims in the days since?
// This is the one thing an aggregator's own dashboard cannot tell you,
// because the aggregator only ever shows you the claim.
//
// It is also the argument for receipts in one line: a receipt is a
// measurement you can take again.
//
// WHAT IT DOES NOT DO
//
// It does not regenerate `out/`. The published dataset is a dated artifact
// and it stays exactly as published. This writes its OWN dated file.
//
//   node scripts/measure-survival.mjs
//
// Read-only: no account, no key, no signature, no paid API, no chain write.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The T0 measurement.
 *
 * `data/snapshots/2026-12-04.json` carries one receipt per mint, each with
 * its own `generatedAt`, so the before-measurement has a timestamp of its
 * own rather than borrowing the date of the file it sits in.
 *
 * The published CSV is the COHORT (the 66 mints we said we would watch). It
 * is NOT the T0: it was refreshed on 8 December, so using it would put T0
 * and T1 hours apart instead of days apart, and the study would measure
 * nothing.
 *
 * Two of the 66 (OZA and JUP) were first seen after 4 December and have no
 * T0 at all. They are reported as `no-t0`, which is neither alive nor
 * emptied: they are not in the study.
 */
const T0_SNAPSHOT = 'data/snapshots/2026-12-04.json';

/**
 * What counts as a pool that still holds its money.
 *
 * A pool that advertises money but holds less than this in its quote vault
 * is not alive. The threshold is a policy, so it is written into the output
 * file: moving it changes the artefact, and the artefact is what other
 * people check.
 *
 * The first version of this script used `depositedUsd > 0`, which called a
 * pool holding $0.00000099 "alive". Four rows were wrong because of it.
 */
const MIN_ALIVE_USD = 100;

function readPublished() {
  const path = join(ROOT, 'out', 'dataset.csv');
  const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  const header = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const parts = line.split(',');
    const row = {};
    header.forEach((h, i) => (row[h] = parts[i]));
    return {
      mint: row.mint,
      symbol: row.symbol,
      verdict: row.verdict,
      claimedUsd: Number(row.claimed_usd),
      depositedUsd: Number(row.deposited_usd),
      coverage: Number(row.coverage),
      firstSeen: row.first_seen_iso,
      lastSeen: row.last_seen_iso,
    };
  });
}

function readT0() {
  const path = join(ROOT, T0_SNAPSHOT);
  const snap = JSON.parse(readFileSync(path, 'utf8'));
  const map = new Map();
  for (const r of snap.receipts) {
    map.set(r.mint, {
      measuredAt: r.generatedAt,
      verdict: r.verdict,
      symbol: r.symbol,
      claimedUsd: Number(r.claimedUsd),
      depositedUsd: Number(r.depositedUsd),
      coverage: Number(r.coverage),
    });
  }
  return { date: snap.date, generatedAt: snap.generatedAt, map };
}

/**
 * Where a mint came from, from its own address.
 *
 * This is a SIGNAL, not a fact. A mint whose address ends in "pump" was
 * deployed through a pump.fun-style launchpad; one ending in "bonk" through
 * LetsBonk. It says where the token came from, not who is behind it - and
 * nothing in this analysis ever says anything about a token's creator.
 */
function launchOrigin(mint) {
  if (mint.endsWith('pump')) return 'pump.fun / PumpSwap';
  if (mint.endsWith('bonk')) return 'LetsBonk';
  return 'other / native';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const published = readPublished();
const t0snap = readT0();
const t0Date = t0snap.date;
const t1Date = new Date().toISOString().slice(0, 10);
const windowDays = Math.round(
  (new Date(t1Date + 'T00:00:00Z').getTime() - new Date(t0Date + 'T00:00:00Z').getTime()) / 86_400_000,
);

console.log(`published cohort: ${published.length} tokens`);
console.log(`T0 snapshot:      ${T0_SNAPSHOT} (${t0Date}), ${t0snap.map.size} receipts`);
console.log(`window:           ${t0Date} -> ${t1Date} = ${windowDays} days`);
console.log(`alive threshold:  $${MIN_ALIVE_USD}`);

// `let`, not `const`: a case that has to be measured again is measured with
// a FRESH pool, because the free RPC endpoints block by IP and by rate and
// a pool that has just been degraded will not answer.
let rpc = new RpcPool({ verbose: false });
const measuredAt = new Date().toISOString();
const rows = [];

for (let i = 0; i < published.length; i++) {
  const cohort = published[i];
  const t0 = t0snap.map.get(cohort.mint) ?? null;
  let t1 = null;
  let attempts = 0;

  while (attempts < 3) {
    attempts++;
    try {
      const r = await buildReceipt(rpc, cohort.mint, { includeCurve: false });
      t1 = {
        verdict: r.verdict,
        claimedUsd: r.claimed.liquidityUsd,
        depositedUsd: r.real.depositedUsd,
        coverage: r.real.coverage,
        pool: r.audited?.pool ?? '',
        dexId: r.audited?.dexId ?? '',
        orientation: r.audited?.orientation ?? 'unknown',
        limitations: r.limitations ?? [],
      };
      // A receipt that could not read the evidence is not a measurement.
      // Retry it on a fresh pool before accepting it.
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

  const t1Known = t1 !== null && t1.verdict !== 'UNKNOWN';
  // Three states, and the third one is not a measurement:
  //   alive      - the vault was read and holds at least MIN_ALIVE_USD
  //   emptied    - the vault was read and holds less than MIN_ALIVE_USD
  //   unreadable - the evidence could not be read, or there is no T0 for it
  let state;
  let reason;
  if (!t0) {
    state = 'unreadable';
    reason = `no T0 measurement for this mint in the ${t0Date} snapshot, so it is not in the study`;
  } else if (!t1Known) {
    state = 'unreadable';
    reason = 'the evidence could not be read this time - not a measurement';
  } else if (t1.depositedUsd >= MIN_ALIVE_USD) {
    state = 'alive';
    reason = `the pool vault holds $${t1.depositedUsd.toFixed(2)}, at or above the $${MIN_ALIVE_USD} threshold`;
  } else {
    state = 'emptied';
    reason = `the pool vault holds $${t1.depositedUsd.toFixed(6)}, below the $${MIN_ALIVE_USD} threshold`;
  }

  rows.push({
    mint: cohort.mint,
    symbol: cohort.symbol,
    origin: launchOrigin(cohort.mint),
    t0: t0
      ? {
          measuredAt: t0.measuredAt,
          verdict: t0.verdict,
          claimedUsd: t0.claimedUsd,
          depositedUsd: t0.depositedUsd,
          coverage: t0.coverage,
        }
      : null,
    t1: t1
      ? {
          measuredAt,
          verdict: t1.verdict,
          claimedUsd: t1.claimedUsd,
          depositedUsd: t1.depositedUsd,
          coverage: t1.coverage,
          pool: t1.pool,
          dexId: t1.dexId,
          orientation: t1.orientation,
        }
      : {
          measuredAt,
          verdict: 'ERROR',
          claimedUsd: 0,
          depositedUsd: 0,
          coverage: 0,
          pool: '',
          dexId: '',
          orientation: 'unknown',
        },
    state,
    reason,
    publishedVerdict: cohort.verdict,
    publishedClaimedUsd: cohort.claimedUsd,
    publishedDepositedUsd: cohort.depositedUsd,
    firstSeen: cohort.firstSeen,
    lastSeen: cohort.lastSeen,
  });

  process.stdout.write(
    `  [${String(i + 1).padStart(2)}/${published.length}] ${cohort.symbol.padEnd(12).slice(0, 12)} ${(t0?.verdict ?? 'NO-T0').padEnd(19)} -> ${String(t1?.verdict ?? 'ERROR').padEnd(19)} ${state.padEnd(10)} attempts ${attempts}\n`,
  );
}

// ── the summary ─────────────────────────────────────────────────────────────

const known = rows.filter((r) => r.state !== 'unreadable');
const alive = rows.filter((r) => r.state === 'alive');
const emptied = rows.filter((r) => r.state === 'emptied');
const unreadable = rows.filter((r) => r.state === 'unreadable');
const noT0 = rows.filter((r) => r.t0 === null);

const stillClaiming = emptied.filter((r) => r.t1.claimedUsd > 10_000);

const byOrigin = {};
for (const r of rows) {
  const o = (byOrigin[r.origin] ??= { n: 0, alive: 0, emptied: 0, unreadable: 0, claimed: 0 });
  o.n++;
  o[r.state]++;
  o.claimed += r.t1.claimedUsd;
}

// The same liquidity bands the control group is compared inside. They are
// written here too, so the two published files can be diffed band by band
// without either side recomputing the other's numbers.
const BANDS = [
  { name: 'under $1M', min: 0, max: 1_000_000 },
  { name: '$1M - $10M', min: 1_000_000, max: 10_000_000 },
  { name: '$10M - $50M', min: 10_000_000, max: 50_000_000 },
  { name: '$50M and over', min: 50_000_000, max: Infinity },
];

const byClaimedBand = BANDS.map((b) => {
  const inBand = known.filter((r) => r.t1.claimedUsd >= b.min && r.t1.claimedUsd < b.max);
  const e = inBand.filter((r) => r.state === 'emptied');
  return {
    band: b.name,
    minUsd: b.min,
    maxUsd: b.max === Infinity ? null : b.max,
    measured: inBand.length,
    alive: inBand.length - e.length,
    emptied: e.length,
    emptiedPct: inBand.length ? e.length / inBand.length : null,
    claimedUsd: sum(inBand.map((r) => r.t1.claimedUsd)),
    depositedUsd: sum(inBand.map((r) => r.t1.depositedUsd)),
  };
});

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const claimedTotal = sum(known.map((r) => r.t1.claimedUsd));
const depositedTotal = sum(known.map((r) => r.t1.depositedUsd));

const summary = {
  measuredAt,
  cohortSize: rows.length,
  cohortSource: 'out/dataset.csv (the published snapshot)',
  t0Date,
  t1Date,
  windowDays,
  minAliveUsd: MIN_ALIVE_USD,
  studySize: known.length,
  state: {
    alive: alive.length,
    emptied: emptied.length,
    unreadable: unreadable.length,
  },
  unreadableBreakdown: {
    noT0: noT0.length,
    unreadableNow: unreadable.length - noT0.length,
    mintsNoT0: noT0.map((r) => ({ mint: r.mint, symbol: r.symbol })),
  },
  money: {
    claimedUsd: claimedTotal,
    depositedUsd: depositedTotal,
    coverage: claimedTotal > 0 ? depositedTotal / claimedTotal : 0,
    emptiedButStillClaimingUsd: sum(stillClaiming.map((r) => r.t1.claimedUsd)),
  },
  emptiedButStillClaiming: {
    count: stillClaiming.length,
    claimedUsd: sum(stillClaiming.map((r) => r.t1.claimedUsd)),
    mints: stillClaiming.map((r) => ({
      mint: r.mint,
      symbol: r.symbol,
      claimedUsd: r.t1.claimedUsd,
      depositedUsd: r.t1.depositedUsd,
      t0Verdict: r.t0?.verdict ?? null,
      t1Verdict: r.t1.verdict,
    })),
  },
  byOrigin,
  byClaimedBand,
};

const out = {
  version: '1.1',
  title: 'LIQPROOF liquidity survival - the published cohort, measured again',
  generatedAt: measuredAt,
  tool: 'LIQPROOF (read-only on-chain receipts)',
  method: {
    cohort: 'every mint in the published dataset (out/dataset.csv)',
    t0: `the receipt recorded in ${T0_SNAPSHOT}, each with its own timestamp`,
    t1: 'the same mint measured again from the chain, read-only, with the receipt',
    threshold: `a pool is alive when its quote vault holds at least $${MIN_ALIVE_USD}`,
    states: {
      alive: `the pool vault was read and holds at least $${MIN_ALIVE_USD}`,
      emptied: `the pool vault was read and holds less than $${MIN_ALIVE_USD}`,
      unreadable: 'the evidence could not be read, or there is no T0 - not a measurement',
    },
    caveat:
      'the aggregator no longer lists some of these pools; a token whose pool was delisted reads as unreadable, not as emptied',
  },
  summary,
  rows,
};

const path = join(ROOT, 'data', `survival-${measuredAt.slice(0, 10)}.json`);
writeFileSync(path, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log('');
console.log(`window ${t0Date} -> ${t1Date} (${windowDays} days), threshold $${MIN_ALIVE_USD}`);
console.log(`study ${known.length} of ${rows.length} (${noT0.length} have no T0, ${unreadable.length - noT0.length} unreadable now)`);
console.log(`alive ${alive.length}   emptied ${emptied.length}   unreadable ${unreadable.length}`);
console.log(`claimed $${claimedTotal.toFixed(0)}   deposited $${depositedTotal.toFixed(2)}   coverage ${(summary.money.coverage * 100).toFixed(6)}%`);
console.log(`emptied but still advertising > $10k: ${stillClaiming.length} pools, $${sum(stillClaiming.map((r) => r.t1.claimedUsd)).toFixed(0)} still claimed`);
console.log('by claimed-liquidity band:');
for (const b of byClaimedBand) {
  console.log(
    `  ${b.band.padEnd(16)} measured=${String(b.measured).padStart(3)}  emptied=${String(b.emptied).padStart(3)}  ${b.emptiedPct === null ? 'n/a' : (b.emptiedPct * 100).toFixed(1) + '%'}`,
  );
}
console.log(`written: ${path}`);
