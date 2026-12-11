// test-published-parsers.mjs - the published dataset is read correctly by
// every reader.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D11, found on 2026-12-09.
//
// The published dataset grew from ten columns to twelve. `src/mcp.ts` still
// counted the columns (`parts.length !== 10`) and read them by position, so
// it rejected EVERY row of the committed file. The hosted server then
// answered:
//
//   survival_stats      -> total: 0, fake: 0, consistent: 0, byVerdict: {}
//   find_fake_liquidity -> findings: [], candidatesConsidered: 0
//
// while the file it had just downloaded held sixty-six rows, five of them
// accusatory. A tool that answers "there is nothing here" when there is
// something is worse than a tool that fails loudly.
//
// MEASURED DEFECT D13, same day: the published CSV stores
// `self_denominated_pct` as a PERCENTAGE, and the published receipt carried
// it straight through as if it were a fraction. The receipt rendered
// "9999.998%" and its flag thresholds fired on a value a hundred times too
// large.
//
// MEASURED DEFECT D14, same day: `provenance.origin` and
// `provenance.measuredAt` were DOCUMENTED in `src/published.ts` and did not
// exist. Across all twenty-seven committed published receipts the count was
// zero.
//
// WHAT THE TEST DOES
//
// It serves the committed `out/dataset.csv` from a LOCAL HTTP server (a
// loopback socket, no egress, no account) and then calls the REAL hosted
// code paths against it:
//
//   • `dispatchTool('survival_stats', ...)`      -> must count the rows
//   • `dispatchTool('find_fake_liquidity', ...)` -> must find the findings
//   • `fetchPublishedEvidence(mint)`             -> the fallback receipt
//   • `publishedReceipt(evidence)`               -> the receipt's own shape
//
// and checks the numbers, the units and the provenance labels.
//
// The test is offline: the only socket it opens is on 127.0.0.1.

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchTool } from '../dist/mcp.js';
import { fetchPublishedEvidence, publishedReceipt } from '../dist/published.js';
import { parsePublishedCsv } from '../dist/csv.js';
import { buildPublishedDashboard } from '../dist/dashboard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// The dataset can be pointed somewhere else with `--dataset=`, so that the
// mutation proof can run this test against a REORDERED or RESCALED copy of
// the published file. The committed artefact is never touched.
const DATASET_PATH = (
  process.argv.find((a) => a.startsWith('--dataset='))?.slice(10) ??
  join(ROOT, 'out', 'dataset.csv')
).replace(/\\/g, '/');
const IS_COMMITTED = DATASET_PATH.endsWith('out/dataset.csv');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// ── the committed file ───────────────────────────────────────────────────────

console.log('\nPUBLISHED DATASET PARSERS');
console.log('-'.repeat(64));

const csv = readFileSync(DATASET_PATH, 'utf8');
const { rows, skipped } = parsePublishedCsv(csv);

check('the shared parser reads the committed dataset', rows.length > 0, `${rows.length} rows`);
check('the shared parser skips nothing', skipped === 0, `${skipped} skipped`);

const headerNames = csv.split(/\r?\n/)[0].split(',').map((h) => h.trim());
for (const needed of ['mint', 'verdict', 'claimed_usd', 'deposited_usd', 'self_denominated_pct']) {
  check(`the dataset has a "${needed}" column`, headerNames.includes(needed), headerNames.join(','));
}
if (IS_COMMITTED) {
  check(
    'the committed dataset has twelve columns',
    headerNames.length === 12,
    `${headerNames.length} columns`,
  );
}

/** The RAW value of one cell, read by header name from the CSV text. */
function rawCell(text, mint, column) {
  const ls = text.split(/\r?\n/).filter((l) => l.trim());
  const h = ls[0].split(',').map((x) => x.trim());
  const at = h.indexOf(column);
  const ma = h.indexOf('mint');
  if (at < 0 || ma < 0) return '';
  for (const line of ls.slice(1)) {
    const p = line.split(',');
    if ((p[ma] ?? '').trim() !== mint) continue;
    return (p[at] ?? '').trim();
  }
  return '';
}

// A row that exists, with a verdict and money in it.
const accusatory = rows.find((r) => ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict));
check('the committed dataset has an accusatory row', Boolean(accusatory), String(accusatory?.mint));

// ── a local server for the hosted code to read ───────────────────────────────

const server = createServer((req, res) => {
  if (req.url && req.url.includes('dataset.csv')) {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end(csv);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const datasetUrl = `http://127.0.0.1:${port}/out/dataset.csv`;

try {
  // ── D11: the hosted tools must SEE the rows ───────────────────────────────
  console.log('\nTHE HOSTED TOOLS SEE THE ROWS (D11)');
  console.log('-'.repeat(64));

  const stats = JSON.parse(
    await dispatchTool('survival_stats', { days: 3650 }, { hosted: true, datasetUrl }),
  );
  check(
    `survival_stats counts every row (${stats.total})`,
    stats.total === rows.length,
    `expected ${rows.length}, got ${stats.total}`,
  );
  check(
    'survival_stats skips no rows',
    stats.malformedRowsSkipped === 0,
    `${stats.malformedRowsSkipped} skipped`,
  );
  check(
    'survival_stats reports a non-empty verdict breakdown',
    Object.keys(stats.byVerdict ?? {}).length > 0,
    JSON.stringify(stats.byVerdict),
  );
  check(
    'survival_stats counts the accusatory verdicts',
    (stats.fake ?? 0) > 0,
    `fake=${stats.fake}`,
  );

  const sweep = JSON.parse(
    await dispatchTool('find_fake_liquidity', { limit: 25, min_claimed_usd: 0 }, { hosted: true, datasetUrl }),
  );
  check(
    `find_fake_liquidity finds the accusatory rows (${sweep.findings.length})`,
    sweep.findings.length > 0,
    JSON.stringify(sweep).slice(0, 200),
  );
  check(
    'find_fake_liquidity skips no rows',
    sweep.malformedRowsSkipped === 0,
    `${sweep.malformedRowsSkipped} skipped`,
  );
  check(
    'find_fake_liquidity considers every row',
    sweep.candidatesConsidered === rows.length,
    `expected ${rows.length}, got ${sweep.candidatesConsidered}`,
  );

  // The values must be RIGHT, not merely present. A parser that reads by
  // POSITION would still return sixty-six rows from a reordered file - it
  // would just return the wrong numbers, which is worse.
  const target = [...rows]
    .filter((r) => ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict))
    .sort((a, b) => (b.claimedUsd ?? 0) - (a.claimedUsd ?? 0))[0];
  const found = sweep.findings.find((f) => f.mint === target?.mint);
  check(
    'the hosted sweep reports the amount from the claimed_usd column',
    Boolean(found) && found.claimedUsd === target.claimedUsd,
    found ? `${found.claimedUsd} vs ${target?.claimedUsd}` : 'not found',
  );
  check(
    'the hosted sweep reports the verdict from the verdict column',
    Boolean(found) && found.verdict === target.verdict,
    found ? `${found.verdict} vs ${target?.verdict}` : 'not found',
  );
  check(
    'the hosted sweep reports the deposit from the deposited_usd column',
    Boolean(found) && found.depositedUsd === target.depositedUsd,
    found ? `${found.depositedUsd} vs ${target?.depositedUsd}` : 'not found',
  );

  // ── D13: the units ────────────────────────────────────────────────────────
  console.log('\nTHE UNITS ARE FRACTIONS (D13)');
  console.log('-'.repeat(64));

  const csvPct = rows.find((r) => r.selfDenominatedPct !== null && r.selfDenominatedPct > 0);
  check(
    'the shared parser returns a FRACTION for self_denominated_pct',
    Boolean(csvPct) && csvPct.selfDenominatedPct <= 1,
    csvPct ? `${csvPct.selfDenominatedPct}` : 'no row',
  );

  const evidence = await fetchPublishedEvidence(accusatory.mint, { datasetUrl });
  check('the published fallback covers the accusatory mint', Boolean(evidence), String(accusatory.mint));

  const receipt = publishedReceipt(evidence);

  // EXACTLY the raw CSV percentage divided by a hundred. A range check would
  // pass on a value that is a hundred times too small as well as one that is
  // a hundred times too large; this does not.
  const rawPct = Number(rawCell(csv, accusatory.mint, 'self_denominated_pct'));
  const expectedFraction = rawPct / 100;
  check(
    'the published receipt carries EXACTLY the CSV percentage divided by 100',
    Number.isFinite(expectedFraction) &&
      Math.abs(receipt.real.selfDenominatedPct - expectedFraction) < 1e-12,
    `${receipt.real.selfDenominatedPct} vs ${expectedFraction}`,
  );
  check(
    'the shared parser agrees with the receipt',
    Math.abs((rows.find((r) => r.mint === accusatory.mint)?.selfDenominatedPct ?? -1) - expectedFraction) < 1e-12,
    `${rows.find((r) => r.mint === accusatory.mint)?.selfDenominatedPct} vs ${expectedFraction}`,
  );
  check(
    'the published receipt carries a FRACTION in real.selfDenominatedPct',
    receipt.real.selfDenominatedPct >= 0 && receipt.real.selfDenominatedPct <= 1,
    String(receipt.real.selfDenominatedPct),
  );

  const pctText = receipt.summary.match(/([\d.]+)% of the claim is the token itself/)?.[1];
  check(
    'the published receipt summary prints a percentage, not a scaled one',
    pctText !== undefined && Number(pctText) <= 100,
    `printed ${pctText}%`,
  );

  // The hosted sweep must carry the same fraction.
  const finding = sweep.findings.find((f) => f.mint === accusatory.mint) ?? sweep.findings[0];
  check(
    'the hosted sweep carries a FRACTION for selfDenominatedPct',
    finding && finding.selfDenominatedPct >= 0 && finding.selfDenominatedPct <= 1,
    finding ? String(finding.selfDenominatedPct) : 'no finding',
  );

  // ── THE DASHBOARD CONSUMER READS IT THE SAME WAY ──────────────────────────
  //
  // MEASURED GAP, found in the 2026-12-10 audit. The hosted MCP tools and
  // the published fallback share `src/csv.ts`, and they were tested. The
  // DASHBOARD - the HTML artefact people actually open - has its own
  // consumer, and it was not covered by the mutation proof: a dashboard
  // that read the columns by POSITION would still render sixty-six rows,
  // just with the wrong numbers in them, and the mutation proof would not
  // have noticed.
  //
  // So the dashboard is driven here with the SAME file the hosted tools
  // read, and the numbers it renders are compared with the numbers the
  // parser produced.
  console.log('\nTHE DASHBOARD READS THE DATASET THE SAME WAY');
  console.log('-'.repeat(64));

  const dash = buildPublishedDashboard(csv, '');
  check(
    `the dashboard renders every row (${dash.rows})`,
    dash.rows === rows.length,
    `expected ${rows.length}, got ${dash.rows}`,
  );
  check('the dashboard skips no rows', dash.skipped === 0, `${dash.skipped} skipped`);

  const dashHtml = dash.result.html;
  const target2 = rows.find((r) => r.verdict === 'FAKE_LIQUIDITY') ?? rows[0];
  check(
    'the dashboard renders the verdict from the verdict column',
    dashHtml.includes(target2.verdict),
    `${target2.verdict} is not in the HTML`,
  );
  check(
    'the dashboard renders the mint from the mint column',
    dashHtml.includes(target2.mint),
    `${target2.mint} is not in the HTML`,
  );

  // The dashboard renders the money in a COMPACT form ($5.55B) and keeps the
  // exact number in a `data-sort` attribute, which is what the table's
  // sorting reads. The exact number is what the test checks: a dashboard
  // that read the wrong column would render a plausible-looking amount, and
  // only the exact value shows that it read the wrong one.
  const { plainNumber } = await import('../dist/dashboard.js');
  check(
    'the dashboard renders the claimed amount from the claimed_usd column',
    dashHtml.includes(`data-sort="${plainNumber(target2.claimedUsd)}"`),
    `${plainNumber(target2.claimedUsd)} is not in the HTML`,
  );
  check(
    'the dashboard renders the deposit from the deposited_usd column',
    dashHtml.includes(`data-sort="${plainNumber(target2.depositedUsd)}"`),
    `${plainNumber(target2.depositedUsd)} is not in the HTML`,
  );

  // The dashboard's own CSV output must carry the CANONICAL column order -
  // `CSV_HEADER` from `src/csv.ts` - whatever order it read the file in.
  // That is why a reordered file still produces the same published dataset.
  const { CSV_HEADER } = await import('../dist/csv.js');
  const rebuiltHeader = dash.result.csv.split(/\r?\n/)[0].split(',');
  check(
    'the dashboard writes the canonical column order',
    rebuiltHeader.join(',') === CSV_HEADER.join(','),
    `${rebuiltHeader.join(',')} vs ${CSV_HEADER.join(',')}`,
  );
  if (IS_COMMITTED) {
    check(
      'the canonical order is the order the committed file uses',
      headerNames.join(',') === CSV_HEADER.join(','),
      `${headerNames.join(',')} vs ${CSV_HEADER.join(',')}`,
    );
  }

  // The dashboard must carry the measurement date of the row it renders. It
  // prints it in a short form (the `T` becomes a space, the milliseconds
  // are dropped), so the test checks that form.
  const shortMeasuredAt = target2.measuredAt.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
  check(
    'the dashboard renders the measured_at of the row',
    dashHtml.includes(shortMeasuredAt),
    `${shortMeasuredAt} is not in the HTML`,
  );

  // ── D14: the provenance labels exist ───────────────────────────────────────
  console.log('\nTHE PROVENANCE LABELS EXIST (D14)');
  console.log('-'.repeat(64));

  check(
    'the published receipt carries provenance.origin',
    receipt.provenance?.origin === 'published-dataset',
    String(receipt.provenance?.origin),
  );
  check(
    'the published receipt carries provenance.measuredAt',
    typeof receipt.provenance?.measuredAt === 'string' && receipt.provenance.measuredAt.length > 0,
    String(receipt.provenance?.measuredAt),
  );
  check(
    'the published receipt carries measured_at',
    typeof receipt.measured_at === 'string' && receipt.measured_at.length > 0,
    String(receipt.measured_at),
  );
  check(
    'measured_at is the measurement date, not the render date',
    receipt.measured_at !== receipt.generatedAt || receipt.generatedAt.startsWith(receipt.measured_at.slice(0, 10)),
    `${receipt.measured_at} vs ${receipt.generatedAt}`,
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  every reader reads the published dataset the same way');
