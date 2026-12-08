// render-readme-table.mjs - render the README's harness table FROM the run.
//
// WHY
//
// The README publishes the falsifiability harness's numbers. A table typed
// by hand drifts from the run that produced it: the numbers are re-typed,
// a digit changes, and the README ends up claiming a measurement that no
// run ever made.
//
// So the run writes itself out (`data/falsifiability-run.json`) and this
// script renders the README's table from that file. `scripts/test-readme-
// harness-table.mjs` fails CI if the two ever disagree.
//
//   node scripts/render-readme-table.mjs          print the table
//   node scripts/render-readme-table.mjs --write  rewrite README.md
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const START = '<!-- falsifiability-table:start -->';
export const END = '<!-- falsifiability-table:end -->';

/** $1,234,567 - the money columns are integers with thousands separators. */
export function usd(n) {
  if (!Number.isFinite(n)) return '-';
  return '$' + Math.round(n).toLocaleString('en-US');
}

/**
 * A deposited amount, with the precision the number needs.
 *
 * Two decimals is right for a normal pool and useless for the drained one:
 * $0.00 hides the fact that the vault held a fraction of a cent, and that
 * fraction is the whole finding. So a non-zero amount under one cent is
 * printed with six decimals.
 */
export function deposited(n) {
  if (!Number.isFinite(n)) return '-';
  if (n === 0) return '$0.00';
  if (n < 0.01) return '$' + n.toFixed(6);
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * The coverage share.
 *
 * The same rule the harness prints on screen: below a tenth of a percent
 * the significant digits matter, so the number is printed at two
 * significant digits instead of one decimal.
 */
export function coveragePct(fraction) {
  if (!Number.isFinite(fraction)) return '-';
  const pct = fraction * 100;
  if (fraction < 0.0001) return pct.toPrecision(2) + '%';
  return pct.toFixed(1) + '%';
}

/** The self-denominated share, always at two decimals. */
export function selfPct(fraction) {
  if (!Number.isFinite(fraction)) return '-';
  return (fraction * 100).toFixed(2) + '%';
}

/** The case column: the set, then the label, both plain ASCII. */
export function caseLabel(row) {
  return `${row.set} ${row.label}`.replace(/\s+/g, ' ').trim();
}

/**
 * Render the whole block: the table, the oracle legend and the result line.
 *
 * The legend is part of the block because it explains the `oracle` column.
 * A legend that lives outside the generated block drifts from it too.
 */
export function render(run) {
  const lines = [];
  lines.push('| case | verdict | claimed | deposited | coverage | self | oracle | result |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const row of run.rows) {
    const m = row.measured ?? {};
    lines.push(
      `| ${caseLabel(row)} | ${row.verdict} | ${usd(m.claimedUsd)} | ${deposited(m.depositedUsd)} | ${coveragePct(m.coverage)} | ${selfPct(m.selfDenominatedPct)} | ${m.oracleTag ?? 'not reported'} | **${row.correct ? 'PASS' : 'FAIL'}** |`,
    );
  }
  lines.push('');
  lines.push(
    `> **The \`oracle\` column** is the quote API's impact field, recorded exactly as reported. \`max\` means the field came back at the field's maximum; \`not reported\` means the quote reported no impact at all (the BCH case's $1 buy fails). Neither is ever a verdict on its own - every depth figure in this table is read from the chain, and the OUSD row is the proof: the field comes back at its maximum and the verdict is still **CONSISTENT**.`,
  );
  lines.push('');
  const s = run.summary ?? {};
  const pct = (v) => (typeof v === 'number' ? v.toFixed(1) : 'n/a');
  lines.push(
    `**Result: traps caught ${s.trapsCaught}/${s.trapsTotal}, false positives ${s.falsePositives}/${s.cleanTotal}, clean passed ${s.cleanPassed}/${s.cleanTotal}, precision ${pct(s.precisionPct)}%, recall ${pct(s.recallPct)}%, real projects protected ${s.realProjectsProtected}.**`,
  );
  return lines.join('\n');
}

/** The date the run was measured on, for the note above the table. */
export function runDate(run) {
  return String(run.measuredAt ?? '').slice(0, 10);
}

function main() {
  const runPath = join(ROOT, 'data', 'falsifiability-run.json');
  const run = JSON.parse(readFileSync(runPath, 'utf8'));
  const block = render(run);

  if (!process.argv.includes('--write')) {
    console.log(block);
    return;
  }

  const readmePath = join(ROOT, 'README.md');
  const readme = readFileSync(readmePath, 'utf8');
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README.md has no ${START} ... ${END} block`);
  }
  // Keep the file's own line ending. Git restores README.md with CRLF on
  // Windows and LF on Linux, and a rewrite that flips the whole file would
  // show up as a thousand-line diff for no reason at all.
  const eol = readme.includes('\r\n') ? '\r\n' : '\n';
  const body = block.split('\n').join(eol);
  const next =
    readme.slice(0, start + START.length) +
    eol +
    eol +
    body +
    eol +
    eol +
    readme.slice(end);
  writeFileSync(readmePath, next, 'utf8');
  console.log(`README.md rewritten from ${runPath} (run ${runDate(run)})`);
}

if (process.argv[1] && process.argv[1].endsWith('render-readme-table.mjs')) {
  main();
}
