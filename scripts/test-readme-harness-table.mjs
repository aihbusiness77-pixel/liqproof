// test-readme-harness-table.mjs - the README's harness table must be the run.
//
// WHY
//
// The README publishes the falsifiability harness's numbers, and those
// numbers are the most quoted claim in this repository. If they are typed
// by hand they will drift from the run that produced them, and the README
// will end up claiming a measurement that no run ever made.
//
// So: the run is written to `data/falsifiability-run.json`, the README's
// table is rendered from it by `scripts/render-readme-table.mjs`, and this
// test fails when the two disagree.
//
// It is offline: it reads two files and compares them.
//
//   node scripts/test-readme-harness-table.mjs

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, runDate, START, END } from './render-readme-table.mjs';
import { claimFigureMatches, labelFigures } from './claim-label.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

/**
 * Normalise line endings.
 *
 * Git restores a file with CRLF on Windows and with LF on Linux, and the
 * same repository has to pass this test on both. The line ending is a
 * platform artefact, not content, so it is normalised away before the two
 * are compared.
 */
function normalize(text) {
  return text.replace(/\r\n/g, '\n');
}

const runPath = join(ROOT, 'data', 'falsifiability-run.json');
check('the harness run file exists', existsSync(runPath));
if (!existsSync(runPath)) {
  console.log('\nrun the harness first: node scripts/falsifiability.mjs');
  process.exit(1);
}

const run = JSON.parse(readFileSync(runPath, 'utf8'));
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

const start = readme.indexOf(START);
const end = readme.indexOf(END);
check('the README has the generated-table markers', start !== -1 && end !== -1 && end > start);
if (start === -1 || end === -1 || end <= start) process.exit(1);

const block = normalize(readme.slice(start + START.length, end)).trim();
const expected = normalize(render(run)).trim();

if (block !== expected) {
  const a = block.split('\n');
  const b = expected.split('\n');
  const diffAt = a.findIndex((line, i) => line !== b[i]);
  console.log(`  FAIL the README table is the run - first difference at line ${diffAt + 1}`);
  console.log(`       README: ${a[diffAt] ?? '(missing)'}`);
  console.log(`       RUN:    ${b[diffAt] ?? '(missing)'}`);
  failures++;
} else {
  console.log('  OK   the README table is the run');
}

// The note above the table must carry the run's own date. A dated note that
// names another day is a claim about a different run.
const date = runDate(run);
check('the README names the run date', readme.includes(date), `expected ${date}`);

// Every row of the run must appear, and every row must have passed.
check(
  'every case in the run is in the README',
  run.rows.every((r) => block.includes(`${r.set} ${r.label}`)),
);
check(
  'no case in the published run failed',
  run.rows.every((r) => r.correct === true),
  run.rows.filter((r) => !r.correct).map((r) => r.label).join(', '),
);

// A label must not contradict the number printed beside it.
//
// MEASURED DEFECT, found on 2026-12-11. The labels carried a hand-typed
// claim figure while the row carried the measured one, so three rows said
// "$1.91B" / "$48.9M" / "$1.09B" beside "$1,755,811,751" / "$49,597,316" /
// "$1,099,765,358". The label is now derived from the measurement
// (`scripts/claim-label.mjs`), and this check re-derives it independently:
// every money figure in a label must round to that row's own claim, at the
// precision the label itself shows.
const mismatched = run.rows.filter(
  (r) => !claimFigureMatches(r.label, r.measured?.claimedUsd),
);
check(
  'every label agrees with the claim measured in its own row',
  mismatched.length === 0,
  mismatched
    .map((r) => `${r.label} vs ${r.measured?.claimedUsd} (label figures: ${labelFigures(r.label).map((f) => f.text).join(', ') || 'none'})`)
    .join(' | '),
);

// The run must still be the labelled set the README describes.
check(
  'the trap count is the run\'s own',
  run.summary?.trapsTotal === run.rows.filter((r) => r.set === 'TRAP').length,
  `${run.summary?.trapsTotal} vs ${run.rows.filter((r) => r.set === 'TRAP').length} trap rows`,
);
check('the run has 12 clean cases', run.summary?.cleanTotal === 12, String(run.summary?.cleanTotal));
check('the run caught every trap', run.summary?.trapsCaught === run.summary?.trapsTotal);
check('the run has no false positives', run.summary?.falsePositives === 0);
check('every clean case passed', run.summary?.cleanPassed === run.summary?.cleanTotal);

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
