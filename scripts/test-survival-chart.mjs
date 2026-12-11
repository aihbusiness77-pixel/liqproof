// test-survival-chart.mjs - the chart must be the data.
//
// WHY
//
// The chart is the fastest way to say the honest thing: below $1M an
// ordinary random pool is emptied MORE often than one of our suspects,
// and the thing that actually separates them is the identity.
//
// That makes it the most dangerous artefact in the repository. A chart
// that quietly dropped the unflattering bar, counted the unreadable pools
// as emptied, or carried a number the measurement file does not support
// would be the exact opposite of what this project claims to be.
//
// So the chart is GENERATED from the committed measurement files, and
// this test checks four things:
//
//   1. the committed chart data IS the builder's current output;
//   2. the committed SVG IS the renderer's current output, byte for byte;
//   3. the arithmetic in the chart is right - alive + emptied +
//      unreadable equals the cohort size, and unreadable is never folded
//      into emptied;
//   4. the numbers printed IN the SVG are the numbers in the data.
//
//   node scripts/test-survival-chart.mjs
//
// Read-only, offline, no network.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('');
console.log('THE CHART IS THE DATA');
console.log('-'.repeat(68));

const dataPath = join(ROOT, 'data', 'survival-chart.json');
const svgPath = join(ROOT, 'out', 'survival-chart.svg');

check('data/survival-chart.json exists', existsSync(dataPath));
check('out/survival-chart.svg exists', existsSync(svgPath));
if (!existsSync(dataPath) || !existsSync(svgPath)) {
  console.log('');
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}

const committed = JSON.parse(readFileSync(dataPath, 'utf8'));
const committedSvg = readFileSync(svgPath, 'utf8');

const { buildSurvivalChart, renderChartSvg } = await import(
  pathToFileURL(join(ROOT, 'scripts', 'build-survival-chart.mjs')).href
);

// ── 1 + 2: the committed artefacts are the current output ───────────────────
{
  const fresh = buildSurvivalChart();
  const strip = (b) => JSON.stringify({ ...b, generatedAt: '' });
  check(
    'the committed chart data is the builder output',
    strip(fresh) === strip(committed),
    'run `node scripts/build-survival-chart.mjs` and commit the result',
  );

  const freshSvg = renderChartSvg(fresh);
  // Line endings are not content: git restores CRLF on Windows and LF on
  // Linux, while the renderer always joins with LF. Comparing the bytes
  // would fail on Windows for a reason that has nothing to do with the
  // chart - MEASURED, 2026-12-12: the check failed after a rebase rewrote
  // the working tree to CRLF, while CI (Linux) stayed green.
  const normalizeEol = (s) => s.replace(/\r\n/g, '\n');
  check(
    'the committed SVG is the renderer output, byte for byte',
    normalizeEol(freshSvg) === normalizeEol(committedSvg),
    'run `node scripts/build-survival-chart.mjs` and commit the result',
  );
}

// ── 3: the arithmetic ───────────────────────────────────────────────────────
{
  for (const cohortKey of ['suspect', 'control']) {
    const cohort = committed.cohorts[cohortKey];
    const rows = cohort.byOrigin;
    const sum = rows.reduce(
      (acc, r) => ({
        n: acc.n + r.n,
        alive: acc.alive + r.alive,
        emptied: acc.emptied + r.emptied,
        unreadable: acc.unreadable + r.unreadable,
      }),
      { n: 0, alive: 0, emptied: 0, unreadable: 0 },
    );
    check(
      `${cohortKey}: alive + emptied + unreadable equals the cohort size (${sum.alive} + ${sum.emptied} + ${sum.unreadable} = ${sum.n})`,
      sum.alive + sum.emptied + sum.unreadable === sum.n,
    );
    check(
      `${cohortKey}: the emptied rate is emptied / n, never including unreadable`,
      rows.every(
        (r) => r.n === 0 || Math.abs(r.emptiedPct - r.emptied / r.n) < 1e-12,
      ),
    );
    check(
      `${cohortKey}: the cohort's own state agrees with the origin split`,
      sum.alive === cohort.state.alive && sum.emptied === cohort.state.emptied,
      `state=${JSON.stringify(cohort.state)} split=${JSON.stringify(sum)}`,
    );
  }

  // The control's origin split is derived from the control's own rows, so
  // it must add up to the sample size exactly.
  check(
    `the control origin split covers every control member (${committed.cohorts.control.byOrigin.reduce((a, r) => a + r.n, 0)} of ${committed.cohorts.control.n})`,
    committed.cohorts.control.byOrigin.reduce((a, r) => a + r.n, 0) ===
      committed.cohorts.control.n,
  );
}

// ── 4: the numbers printed in the SVG are the numbers in the data ───────────
{
  const missing = [];
  const mustContain = [];

  for (const band of committed.bands) {
    mustContain.push(`${band.suspect.emptied} of ${band.suspect.n}`);
    if (band.control.n > 0) mustContain.push(`${band.control.emptied} of ${band.control.n}`);
    else mustContain.push('no members');
  }
  mustContain.push(
    `${committed.identity.suspectImpersonators} of ${committed.identity.suspectN}`,
  );
  mustContain.push(
    `${committed.identity.controlImpersonators} of ${committed.identity.controlN}`,
  );
  mustContain.push(`${committed.window.days} days`);

  for (const needle of mustContain) {
    if (!committedSvg.includes(needle)) missing.push(needle);
  }
  check(
    `the SVG prints the numbers in the data (${mustContain.length} checked)`,
    missing.length === 0,
    `missing from the SVG: ${missing.join(' | ')}`,
  );

  // The chart must say the window is short and must say what unreadable
  // means - those two sentences are the difference between a chart and a
  // piece of marketing.
  check(
    'the SVG states the window in days',
    committedSvg.includes(`(${committed.window.days} days)`),
  );
  check(
    'the SVG says unreadable is never counted as emptied',
    committedSvg.includes('never counted as emptied'),
  );
  check(
    'the SVG says the origin label is a signal, not a fact about a creator',
    committedSvg.includes('not a fact about a creator'),
  );

  // ── the attribution ────────────────────────────────────────────────────────
  //
  // The hackathon requires CoinGecko to be credited wherever its data is
  // shown. The chart shows liquidity published by GeckoTerminal and prices
  // from CoinGecko, so both are credited on the chart itself.
  check(
    'the SVG credits GeckoTerminal',
    committedSvg.includes('On-chain data powered by GeckoTerminal'),
  );
  check(
    'the SVG credits CoinGecko',
    committedSvg.includes('price data provided by CoinGecko'),
  );
  check(
    'the SVG names the CoinGecko API',
    committedSvg.includes('powered by CoinGecko API'),
  );

  // The unflattering bar has to be in there.
  const low = committed.bands.find((b) => b.band === 'under $1M');
  check(
    'the unflattering band is in the chart: the control is emptied at least as often as the suspect cohort below $1M',
    low && low.control.emptiedPct >= low.suspect.emptiedPct,
  );
  check(
    'the SVG says so in words, not only in bars',
    committedSvg.includes('does not discriminate there'),
  );
}

// ── 5: the file stays small and portable ────────────────────────────────────
{
  const bytes = Buffer.byteLength(committedSvg, 'utf8');
  check(
    `the SVG is small enough to load instantly (${(bytes / 1024).toFixed(1)} KB)`,
    bytes < 200 * 1024,
  );
  check(
    'the SVG is a plain SVG with no external references',
    committedSvg.startsWith('<svg') &&
      committedSvg.trimEnd().endsWith('</svg>') &&
      !committedSvg.includes('<script') &&
      !committedSvg.includes('<image') &&
      !committedSvg.includes('@import') &&
      !/url\(\s*['"]?(?!#)/i.test(committedSvg) &&
      // The only URL in the file is the SVG namespace itself.
      (committedSvg.match(/https?:\/\/[^"'\s>]+/g) ?? []).every((u) =>
        u.startsWith('http://www.w3.org/'),
      ),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
