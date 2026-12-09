// test-verified-table.mjs - the README's impersonator table must BE the
// committed verification file.
//
// WHY
//
// The table lists sixteen mints, their counterparts, their advertised
// liquidity, their deposits and their verdicts. Sixteen rows of five
// figures is eighty numbers that a human typed by hand, and a human typing
// eighty numbers makes a mistake.
//
// The mistake is invisible: a wrong digit in a README is not a crash, it is
// a wrong claim in a document a judge reads. So the table is rendered from
// `data/verified-impersonators.json` instead, and this test fails if the
// two ever disagree.
//
//   node scripts/test-verified-table.mjs

import { readFileSync } from 'node:fs';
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
console.log("THE README'S TABLE IS THE COMMITTED DATA");
console.log('-'.repeat(68));

const { table, verified, totalClaimed, totalDeposited } = await import(
  pathToFileURL(join(ROOT, 'scripts', 'render-verified-table.mjs')).href
);

const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const startAt = readme.indexOf('<!-- verified-table:start -->');
const endAt = readme.indexOf('<!-- verified-table:end -->');

check('the README has the table markers', startAt !== -1 && endAt !== -1);
if (startAt === -1 || endAt === -1) {
  console.log('');
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}

// The README is CRLF on Windows and LF on Linux, and the renderer preserves
// whatever the file already had. So the comparison normalises the line
// endings and nothing else.
const readmeTable = readme
  .slice(startAt + '<!-- verified-table:start -->'.length, endAt)
  .replace(/\r\n/g, '\n')
  .trim();

check(
  'the README table is the rendered table, line for line',
  readmeTable === table.trim(),
  (() => {
    const a = readmeTable.split('\n');
    const b = table.trim().split('\n');
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) return `first difference at line ${i + 1}:\n      README: ${a[i]}\n      DATA:   ${b[i]}`;
    }
    return '';
  })(),
);

// ── the totals the README quotes in prose ───────────────────────────────────
{
  const claimed = `$${Math.round(totalClaimed).toLocaleString('en-US')}`;
  const deposited = `$${totalDeposited.toFixed(2)}`;
  check(
    `the README quotes the advertised total (${claimed})`,
    readme.includes(claimed),
    'the headline total in the prose does not match the data',
  );
  check(
    `the README quotes the deposited total (${deposited})`,
    readme.includes(deposited),
  );
  check(
    'the README quotes the number of verified mints',
    readme.includes(`**${verified.results.length} verified**`),
  );
}

// ── the verdict mix must be stated, and must be right ──────────────────────
{
  const byVerdict = {};
  for (const r of verified.results) byVerdict[r.verdict] = (byVerdict[r.verdict] ?? 0) + 1;
  const drained = byVerdict.DRAINED ?? 0;
  const fake = byVerdict.FAKE_LIQUIDITY ?? 0;
  console.log(`       verdict mix: ${fake} FAKE_LIQUIDITY, ${drained} DRAINED`);

  check(
    'every verified mint carries an accusatory verdict',
    verified.results.every((r) =>
      ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict),
    ),
    verified.results
      .filter((r) => !['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict))
      .map((r) => `${r.mint}=${r.verdict}`)
      .join(', '),
  );

  // The README must not claim a single verdict for a set that has two.
  if (drained > 0 && fake > 0) {
    check(
      'the README states the verdict mix, not just one verdict',
      readme.includes(`${fake} \`FAKE_LIQUIDITY\``) && readme.includes(`${drained} \`DRAINED\``),
      'the README says "16/16 came back FAKE_LIQUIDITY" while the data says otherwise',
    );
  }
}

// ── the drain evidence must be present for every DRAINED row ───────────────
{
  const drained = verified.results.filter((r) => r.verdict === 'DRAINED');
  check(
    'every DRAINED row names the transaction that took the money',
    drained.every((r) => typeof r.drainSignature === 'string' && r.drainSignature.length > 40),
    drained
      .filter((r) => !r.drainSignature)
      .map((r) => r.mint)
      .join(', '),
  );
  check(
    'every DRAINED row records the peak deposit it reached',
    drained.every((r) => typeof r.peakDepositedUsd === 'number' && r.peakDepositedUsd >= 100),
    drained
      .filter((r) => !(r.peakDepositedUsd >= 100))
      .map((r) => `${r.mint} peak=${r.peakDepositedUsd}`)
      .join(', '),
  );
  console.log(
    `       drain evidence: ${drained.length} row(s), peak deposits ` +
      drained.map((r) => `$${(r.peakDepositedUsd ?? 0).toFixed(2)}`).join(', '),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
