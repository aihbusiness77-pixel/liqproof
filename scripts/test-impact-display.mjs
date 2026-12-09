// test-impact-display.mjs - the price impact field, tested.
//
// WHY THIS EXISTS
//
// `priceImpactPct` is the ratio a quote API reports for a route. LIQPROOF
// never reads it as a verdict on its own, and it never asserts what the
// field means.
//
// The bug this pins down is a receipt that contradicts its own evidence.
// The tool used to print the field as a plain percentage, and to invent a
// value of 1 when a quote failed. So a published receipt could say
// "buy price impact 100%" while its own oracle section said the $1 buy
// FAILED with HTTP 400, and another could say "100%" while its own
// evidence showed the $1 buy returned 7,330,182 tokens.
//
// An artifact that contradicts itself is worth nothing, and this is the
// exact shape of that failure. Three things are therefore pinned here:
//
//   1. the formatter: the field's maximum is never printed as a
//      percentage, and a quote that reported nothing says so;
//   2. the sources: no code path invents an impact, and the verdict
//      arithmetic is the value it has always been;
//   3. the published artifacts: every receipt's summary agrees with its
//      own oracle, and no published file claims a 100% price impact.
//
// The test is pure and offline: it touches no network, no disk write and
// no account. It runs in CI.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { impactText, impactTag, impactKind } from '../dist/util.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// -- 1. the formatter -------------------------------------------------------

console.log('\nTHE FORMATTER');
console.log('-'.repeat(64));

check(
  'the field maximum is not printed as a percentage',
  impactText(1) === "1.000 (the field's maximum)",
  impactText(1),
);
check('the field maximum does not contain 100%', !impactText(1).includes('100%'));
check('a missing impact says so', impactText(undefined) === 'not reported');
check('a null impact says so', impactText(null) === 'not reported');
check('a NaN impact says so', impactText(NaN) === 'not reported');
check('zero is zero', impactText(0) === '0%');
check('zero keeps the calling precision', impactText(0, 2) === '0.00%');
check('a normal value is a percentage', impactText(0.012, 2) === '1.20%', impactText(0.012, 2));
check('a tiny value keeps its precision', impactText(0.000129, 2) === '0.0129%');
check('the summary precision is unchanged', impactText(0.012) === '1%');
check('a value above the field maximum still says so', impactText(1.5).includes('maximum'));

// The three states, decided once.
check('a missing value is absent', impactKind(undefined) === 'absent');
check('a null value is absent', impactKind(null) === 'absent');
check('the field maximum is the maximum', impactKind(1) === 'maximum');
check('a value above the maximum is still the maximum', impactKind(1.5) === 'maximum');
check('an ordinary value is a value', impactKind(0.5) === 'value');

// The compact form used by the harness table.
check('the compact form says "max"', impactTag(1) === 'max');
check('the compact form says "not reported"', impactTag(undefined) === 'not reported');
check('the compact form prints a percentage', impactTag(0.5) === '50.0%');
check('the compact form never prints 100%', !impactTag(1).includes('100%'));
check(
  'the compact form and the long form agree',
  impactTag(0.5) === '50.0%' && impactText(0.5, 1) === '50.0%',
  `${impactTag(0.5)} vs ${impactText(0.5, 1)}`,
);

// -- 2. the sources ---------------------------------------------------------

console.log('\nTHE SOURCES');
console.log('-'.repeat(64));

const sources = readFileSync(join(ROOT, 'src', 'sources.ts'), 'utf8');
const receipt = readFileSync(join(ROOT, 'src', 'receipt.ts'), 'utf8');
const mcp = readFileSync(join(ROOT, 'src', 'mcp.ts'), 'utf8');
const render = readFileSync(join(ROOT, 'src', 'render.ts'), 'utf8');
const dashboard = readFileSync(join(ROOT, 'src', 'dashboard.ts'), 'utf8');

check(
  'the quote source invents no impact',
  !/priceImpactPct:\s*1\s*,/.test(sources),
  (sources.match(/priceImpactPct:\s*1\s*,/) ?? [])[0],
);
check(
  'the quote source does not turn a missing field into a zero',
  !/priceImpactPct:\s*Number\(j\.priceImpactPct\s*\?\?\s*0\)/.test(sources),
);
check(
  'the verdict arithmetic is unchanged',
  receipt.includes(
    'const impact = buyQuote && !buyQuote.error ? (buyQuote.priceImpactPct ?? 0) : 1;',
  ),
);
check(
  'the summary does not print the impact as a raw percentage',
  !/buy price impact \$\{\(x\.impact \* 100\)/.test(receipt),
);
check('the MCP summary does not print the impact as a raw percentage', !/pct\(impact, 1\)/.test(mcp));
check(
  'the terminal does not print the impact as a raw percentage',
  !/pct\(o\.buyQuote\.priceImpactPct\)/.test(render),
);
check(
  'the dashboard explains the column',
  dashboard.includes('class="table-note"') && dashboard.includes("the field's maximum"),
);

// The harness prints the same field, so it must use the same decision.
const harness = readFileSync(join(ROOT, 'scripts', 'falsifiability.mjs'), 'utf8');
check(
  'the harness prints the impact field it measured',
  harness.includes('impactTag(impact)') && harness.includes('priceImpactPct'),
);
check(
  'the harness never invents an impact',
  !/priceImpactPct\s*\?\?\s*1/.test(harness),
  (harness.match(/priceImpactPct\s*\?\?\s*1/) ?? [])[0],
);
check(
  'the harness and the formatter share one decision',
  harness.includes("from '../dist/util.js'") && harness.includes('impactTag'),
);

// -- 3. the published artifacts ---------------------------------------------

console.log('\nTHE PUBLISHED ARTIFACTS');
console.log('-'.repeat(64));

const outDir = join(ROOT, 'out');
const rawDir = join(ROOT, 'demo', 'raw');

const publishedFiles = [];
for (const name of readdirSync(outDir)) {
  if (name.endsWith('.md') || name.endsWith('.json') || name.endsWith('.html')) {
    publishedFiles.push(join(outDir, name));
  }
}
if (existsSync(rawDir)) {
  for (const name of readdirSync(rawDir)) {
    if (name.endsWith('.txt')) publishedFiles.push(join(rawDir, name));
  }
}

const FORBIDDEN = [
  'buy price impact 100%',
  'buy price impact 100.0%',
  'price impact 100.00%',
];
for (const file of publishedFiles) {
  const text = readFileSync(file, 'utf8');
  for (const phrase of FORBIDDEN) {
    check(
      `${file.replace(ROOT, '.')} does not claim "${phrase}"`,
      !text.includes(phrase),
    );
  }
}

// Every published receipt: the summary's phrase must be the one the
// formatter produces from that receipt's own oracle.
const receipts = readdirSync(outDir).filter((n) => n.endsWith('.json'));
for (const name of receipts) {
  const r = JSON.parse(readFileSync(join(outDir, name), 'utf8'));
  const buy = r.oracle?.buyQuote;
  const failed = !buy || Boolean(buy.error);
  const reported =
    buy && !buy.error && typeof buy.priceImpactPct === 'number' ? buy.priceImpactPct : undefined;
  const expected = failed ? 'not reported' : impactText(reported, 0);
  check(
    `${name.slice(0, 8)} summary agrees with its own oracle`,
    r.summary.includes(`buy price impact ${expected}`),
    `expected "buy price impact ${expected}"`,
  );
  if (failed) {
    check(
      `${name.slice(0, 8)} carries no impact for a quote that failed`,
      !buy || !('priceImpactPct' in buy),
    );
  }
  // The markdown is rendered from the JSON, so the two must agree.
  const mdPath = join(outDir, name.replace(/\.json$/, '.md'));
  if (existsSync(mdPath)) {
    const md = readFileSync(mdPath, 'utf8');
    check(`${name.slice(0, 8)} markdown carries the same summary`, md.includes(r.summary));
  }
}

// The dashboard's price impact column, cell by cell.
//
// The column count and the impact column's index are READ FROM THE HEADER
// rather than hard-coded: the dashboard gained the `impersonates` and
// `measured at` columns on 2026-12-09, and a test that pins a cell index
// breaks every time the table gains a column. It should break when the
// table LOSES one, not when it gains one.
const html = readFileSync(join(outDir, 'index.html'), 'utf8');
const headerMatch = html.match(/<thead>[\s\S]*?<\/thead>/);
const headers = headerMatch ? (headerMatch[0].match(/<th[^>]*>([\s\S]*?)<\/th>/g) ?? []) : [];
const headerLabels = headers.map((h) => h.replace(/<[^>]+>/g, '').trim());
const impactAt = headerLabels.indexOf('price impact');
const cellCount = headerLabels.length;

check('the dashboard has a price impact column', impactAt >= 0, headerLabels.join(', '));

const rows = html.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
let maxCells = 0;
let rawPercentCells = 0;
let dataRows = 0;
for (const row of rows) {
  const cells = row.match(/<td\b[\s\S]*?<\/td>/g) ?? [];
  if (cells.length !== cellCount) continue;
  dataRows++;
  const text = cells[impactAt].replace(/<[^>]+>/g, '');
  if (text === '100.00%') rawPercentCells++;
  if (text.includes('maximum')) maxCells++;
}
check('the dashboard renders one row per dataset row', dataRows === 66, `${dataRows}`);
check('no dashboard cell prints the impact as 100.00%', rawPercentCells === 0, `${rawPercentCells}`);
check('the dashboard marks the field maximum', maxCells > 0, `${maxCells}`);
check('the dashboard carries the footnote', html.includes('class="table-note"'));

// -- report -----------------------------------------------------------------

console.log('');
console.log('-'.repeat(64));
if (failures.length > 0) {
  console.error(`\n${failures.length} FAILURE(S):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  console.error('\n  An artifact that contradicts its own evidence cannot ship.\n');
  process.exit(1);
}
console.log('  the impact field is reported honestly everywhere');
