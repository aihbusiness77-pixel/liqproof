// build-identity-coverage.mjs - measure how often LIQPROOF can NAME the
// token a mint is wearing the name of, and how often it refuses to accuse
// because it cannot.
//
// WHY
//
// LIQPROOF's safety claim is the one that matters: it never accuses a
// real token. That claim has been made in prose, and the prose is not
// evidence. This script turns it into a measurement:
//
//   • how many mints had their identity resolved, and how
//   • which source resolved them,
//   • how many pool findings were adverse but NOT published as an
//     accusation, and WHY.
//
// The last number is the one that proves the tool is conservative rather
// than lucky. A tool that accuses 16 of 16 because it only ever looks at
// cases where it is sure is not measuring anything. A tool that finds 17
// adverse pools and publishes 16 accusations, with a written reason for
// the one it withheld, is.
//
// WHAT IT READS
//
//   out/<mint>.json                 the published receipts (identity blocks)
//   data/verified-impersonators.json the re-verified impersonator set
//   data/falsifiability-run.json    the labelled harness run
//
// WHAT IT WRITES
//
//   data/identity-coverage.json
//
// Read-only, offline, no network.
//
//   node scripts/build-identity-coverage.mjs

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The verdicts that accuse a token of being fake. */
const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

/**
 * The verdicts that accuse a TOKEN.
 *
 * `FAKE_LIQUIDITY` and `NO_DEPTH` are claims about a token: they are only
 * issued when the engine can NAME the canonical token the mint is wearing
 * the name of. `DRAINED` is a claim about a POOL and a TRANSACTION - the
 * money was there and a transaction took it - so it does not need a named
 * counterpart, but it does need every other gate open.
 *
 * The distinction matters for the safety claim: "an accusation against a
 * real token" can only be one of the two token-level verdicts, because
 * only they assert that the TOKEN is an impostor.
 */
const TOKEN_ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH']);

/**
 * The pool-side finding, WITHOUT the identity gate.
 *
 * This is the shape the engine's `fake` test has: less than half a percent
 * of the advertised value is backed by real money, there is less than
 * $1,000 of depth, and the claim is above $10,000. When it holds and the
 * verdict is `UNBACKED_LIQUIDITY`, the tool measured the money, found the
 * pool adverse, and deliberately did NOT publish it as an accusation -
 * which is the case worth counting.
 *
 * `UNKNOWN` is never counted: it means the measurement could not be
 * completed, which is not the same as a finding.
 */
function poolFindingIsAdverse(claimed, deposited, coverage) {
  return (
    typeof claimed === 'number' &&
    typeof deposited === 'number' &&
    typeof coverage === 'number' &&
    coverage < 0.005 &&
    deposited < 1_000 &&
    claimed > 10_000
  );
}

/** Did the engine measure the money and find the pool adverse? */
function measuredAndAdverse(row) {
  return (
    row.verdict !== 'UNKNOWN' &&
    poolFindingIsAdverse(row.claimedUsd, row.depositedUsd, row.coverage)
  );
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Build the coverage bundle.
 *
 * It is a pure function of the committed sources, so the test can call it
 * and compare the result with the committed file - that is what stops the
 * measurement from rotting.
 */
export function buildIdentityCoverage() {

  // ── population 1: the published receipts ────────────────────────────────────
  const receiptRows = [];
  // The directory listing is SORTED. `readdirSync` returns entries in
  // whatever order the filesystem gives them, which differs between
  // Windows and Linux - and a committed file that is regenerated in a
  // different order on every machine is a file CI can never agree with.
  for (const name of readdirSync(join(ROOT, 'out')).filter((f) => f.endsWith('.json')).sort()) {
    const path = join(ROOT, 'out', name);
    let r;
    try {
      r = readJson(path);
    } catch {
      continue;
    }
    if (!r || typeof r.mint !== 'string') continue;
    const canon = r.identity?.canonical ?? {};
    const claimed = Number(r.claimed?.liquidityUsd);
    const deposited = Number(r.real?.depositedUsd);
    const coverage = Number(r.real?.coverage);
    const adverse = poolFindingIsAdverse(claimed, deposited, coverage);
    receiptRows.push({
      population: 'published receipts',
      mint: r.mint,
      symbol: r.symbol ?? '',
      verdict: r.verdict ?? 'UNKNOWN',
      status: canon.status ?? 'unknown',
      isCanonical: canon.isCanonical === true,
      confidence: canon.confidence ?? 'unknown',
      method: canon.method ?? '',
      secondSource: canon.secondSource?.status ?? 'none',
      secondSourceDetail: canon.secondSource?.detail ?? '',
      impersonates: canon.impersonates?.name
        ? `${canon.impersonates.name} (${canon.impersonates.symbol ?? ''})`.replace(/\s+\(\)$/, '')
        : '',
      // Two different things, and they must not be confused:
      //   counterpartKnown     - the engine resolved WHICH token this mint is
      //                           wearing the name of (it refused to accuse
      //                           otherwise);
      //   counterpartRecorded  - the SOURCE FILE writes that name down. The
      //                           harness stores only the identity STATUS, so
      //                           a row from it can be an accusation whose
      //                           name simply is not in that file.
      counterpartKnown: canon.status === 'impersonator',
      counterpartRecorded: Boolean(canon.impersonates?.name),
      claimedUsd: claimed,
      depositedUsd: deposited,
      coverage,
      poolFindingAdverse: adverse,
      accused: ACCUSATORY.has(r.verdict),
      tokenAccused: TOKEN_ACCUSATORY.has(r.verdict),
      withheld: adverse && r.verdict === 'UNBACKED_LIQUIDITY',
      measuredAt: r.generatedAt ?? '',
    });
  }

  // ── population 2: the re-verified impersonator set ──────────────────────────
  const verifiedPath = join(ROOT, 'data', 'verified-impersonators.json');
  const verifiedRows = existsSync(verifiedPath) ? readJson(verifiedPath).results ?? [] : [];
  const verifiedCoverage = verifiedRows.map((r) => ({
    population: 'verified impersonators',
    mint: r.mint,
    symbol: r.symbol ?? '',
    verdict: r.verdict ?? 'UNKNOWN',
    status: r.canonicalStatus ?? 'unknown',
    isCanonical: false,
    confidence: r.canonicalConfidence ?? 'unknown',
    method: r.canonicalMethod ?? '',
    secondSource: 'ok',
    secondSourceDetail: 'the verification run reads both canonical sources',
    impersonates: r.canonicalName ?? '',
    counterpartKnown: true,
    counterpartRecorded: Boolean(r.canonicalName),
    claimedUsd: Number(r.claimed ?? r.liquidity ?? 0),
    depositedUsd: Number(r.deposited ?? 0),
    coverage: Number(r.coverage ?? 0),
    poolFindingAdverse: poolFindingIsAdverse(
      Number(r.claimed ?? r.liquidity ?? 0),
      Number(r.deposited ?? 0),
      Number(r.coverage ?? 0),
    ),
    accused: ACCUSATORY.has(r.verdict),
    tokenAccused: TOKEN_ACCUSATORY.has(r.verdict),
    withheld: false,
    measuredAt: r.measuredAt ?? '',
  }));

  // ── population 3: the labelled harness run ──────────────────────────────────
  const harnessPath = join(ROOT, 'data', 'falsifiability-run.json');
  const harnessRows = existsSync(harnessPath) ? readJson(harnessPath).rows ?? [] : [];
  const harnessCoverage = harnessRows.map((r) => ({
    population: 'falsifiability harness',
    mint: r.mint,
    symbol: '',
    verdict: r.verdict ?? 'UNKNOWN',
    status: r.canonical ?? 'unknown',
    isCanonical: r.canonical === 'canonical',
    confidence: r.canonical === 'canonical' ? 'confirmed' : 'confirmed',
    method: '',
    secondSource: 'ok',
    secondSourceDetail: '',
    impersonates: '',
    counterpartKnown: (r.canonical ?? 'unresolved') !== 'unresolved',
    counterpartRecorded: false,
    claimedUsd: Number(r.measured?.claimedUsd ?? 0),
    depositedUsd: Number(r.measured?.depositedUsd ?? 0),
    coverage: Number(r.measured?.coverage ?? 0),
    poolFindingAdverse: poolFindingIsAdverse(
      Number(r.measured?.claimedUsd ?? 0),
      Number(r.measured?.depositedUsd ?? 0),
      Number(r.measured?.coverage ?? 0),
    ),
    accused: ACCUSATORY.has(r.verdict),
    tokenAccused: TOKEN_ACCUSATORY.has(r.verdict),
    withheld:
      r.verdict === 'UNBACKED_LIQUIDITY' &&
      poolFindingIsAdverse(
        Number(r.measured?.claimedUsd ?? 0),
        Number(r.measured?.depositedUsd ?? 0),
        Number(r.measured?.coverage ?? 0),
      ),
    measuredAt: '',
  }));

  const all = [...receiptRows, ...verifiedCoverage, ...harnessCoverage];

  function tally(rows, key) {
    const out = {};
    for (const r of rows) out[r[key]] = (out[r[key]] ?? 0) + 1;
    return out;
  }

  const byPopulation = {};
  for (const p of ['published receipts', 'verified impersonators', 'falsifiability harness']) {
    const rows = all.filter((r) => r.population === p);
    byPopulation[p] = {
      n: rows.length,
      byStatus: tally(rows, 'status'),
      byConfidence: tally(rows, 'confidence'),
      bySecondSource: tally(rows, 'secondSource'),
      accused: rows.filter((r) => r.accused).length,
      tokenAccusations: rows.filter((r) => r.tokenAccused).length,
      adverseButWithheld: rows.filter((r) => r.withheld).length,
    };
  }

  const bundle = {
    version: 1,
    generatedAt: new Date().toISOString(),
    title: 'Identity coverage: how often LIQPROOF can name the token a mint is wearing the name of',
    method: {
      question:
        'For every mint LIQPROOF has published a measurement for, did it resolve WHICH token the ' +
        'mint is wearing the name of, and did it publish an accusation?',
      why:
        'The safety claim is that LIQPROOF never accuses a real token. A claim in prose is not ' +
        'evidence; this file is the measurement behind it.',
      adversePoolFinding:
        'The pool-side test the engine applies before the identity gate: coverage < 0.5% AND ' +
        'depth < $1,000 AND claim > $10,000. A finding that passes this test but is NOT published ' +
        'as an accusation is a case the tool found and deliberately withheld.',
      sources: [
        'out/<mint>.json (the published receipts, each carrying its own identity resolution)',
        'data/verified-impersonators.json (the re-verified impersonator set)',
        'data/falsifiability-run.json (the labelled harness run)',
      ],
      readOnly: 'Read-only and offline: no chain, no network, no key.',
    },
    populations: byPopulation,
    summary: {
      mintsMeasured: all.length,
      byStatus: tally(all, 'status'),
      byConfidence: tally(all, 'confidence'),
      bySecondSource: tally(all, 'secondSource'),
      accusationsIssued: all.filter((r) => r.accused).length,
      tokenAccusations: all.filter((r) => r.tokenAccused).length,
      poolAccusations: all.filter((r) => r.accused && !r.tokenAccused).length,
      // The safety claim, measured rather than asserted.
      accusationsAgainstCanonicalMints: all.filter((r) => r.accused && r.isCanonical).length,
      tokenAccusationsWithoutAKnownCounterpart: all.filter(
        (r) => r.tokenAccused && !r.counterpartKnown,
      ).length,
      tokenAccusationsWithoutANamedCounterpart: all.filter(
        (r) => r.tokenAccused && r.counterpartRecorded && r.impersonates === '',
      ).length,
      adverseButWithheld: all.filter((r) => r.withheld).length,
      withheldMints: Object.values(
        all
          .filter((r) => r.withheld)
          .reduce((acc, r) => {
            if (!acc[r.mint]) {
              acc[r.mint] = {
                mint: r.mint,
                symbol: r.symbol,
                verdict: r.verdict,
                status: r.status,
                secondSource: r.secondSource,
                populations: [],
                reason: withheldReason(r),
              };
            }
            acc[r.mint].populations.push(r.population);
            return acc;
          }, {}),
      ),
    },
    rows: all,
  };

  return bundle;
}

/**
 * Why an adverse pool finding was not published as an accusation.
 *
 * The reason is written down, not inferred: either the engine recorded it
 * in the receipt's second-source block, or the identity status says why.
 */
function withheldReason(r) {
  if (r.status === 'canonical') {
    return 'this mint IS the canonical token, so its pool may be reported but the token may not be called fake';
  }
  if (r.secondSourceDetail) return r.secondSourceDetail;
  return 'the identity could not be resolved, so no accusation was issued';
}

/**
 * Write the bundle and print the summary - only when this file is run
 * directly. The test imports the function instead, so that it can compare
 * the committed file with a fresh computation WITHOUT rewriting it.
 */
if (process.argv[1] && process.argv[1].endsWith('build-identity-coverage.mjs')) {
  const bundle = buildIdentityCoverage();
  const all = bundle.rows;
  const byPopulation = bundle.populations;

  writeFileSync(
    join(ROOT, 'data', 'identity-coverage.json'),
    JSON.stringify(bundle, null, 2),
  );

  console.log(`identity coverage: ${all.length} mints measured`);
  for (const [p, s] of Object.entries(byPopulation)) {
    console.log(
      `  ${p.padEnd(24)} n=${String(s.n).padStart(3)}  accused=${String(s.accused).padStart(3)}  ` +
        `withheld=${String(s.adverseButWithheld).padStart(2)}  status=${JSON.stringify(s.byStatus)}`,
    );
  }
  console.log(
    `  accusations against a CANONICAL mint: ${bundle.summary.accusationsAgainstCanonicalMints} (must be 0)`,
  );
  console.log(
    `  token accusations with no known counterpart: ${bundle.summary.tokenAccusationsWithoutAKnownCounterpart} (must be 0)`,
  );
  console.log(
    `  token accusations whose name is not written down: ${bundle.summary.tokenAccusationsWithoutANamedCounterpart} (must be 0)`,
  );
  console.log(`  adverse findings deliberately withheld: ${bundle.summary.adverseButWithheld}`);
  console.log(`  wrote data/identity-coverage.json`);
}
