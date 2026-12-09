// render-verified-table.mjs - render the README's impersonator table FROM
// the committed verification file.
//
// WHY
//
// The table in the README lists sixteen mints, their counterparts, their
// advertised liquidity and their deposits. Sixteen rows of eight figures is
// a hundred and twenty-eight numbers that a human typed by hand, and a
// human typing a hundred and twenty-eight numbers makes a mistake.
//
// The mistake is invisible: a wrong digit in a README is not a crash, it is
// a wrong claim in a document a judge reads. So the table is rendered from
// `data/verified-impersonators.json` instead, and a test fails if the two
// ever disagree.
//
//   node scripts/render-verified-table.mjs          print the table
//   node scripts/render-verified-table.mjs --write  rewrite README.md
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const START = '<!-- verified-table:start -->';
export const END = '<!-- verified-table:end -->';

const verified = JSON.parse(
  readFileSync(join(ROOT, 'data', 'verified-impersonators.json'), 'utf8'),
);
const results = verified.results ?? [];

/** The short mint, the way the README shows it. */
function short(mint) {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

/** The counterpart's name, without its ticker. */
function counterpart(row) {
  return String(row.canonicalName ?? '').trim();
}

function money(n) {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function usd2(n) {
  return `$${Number(n).toFixed(2)}`;
}

const lines = [];
lines.push('| mint | claims to be | advertised | actually deposited | verdict |');
lines.push('|---|---|---:|---:|---|');
for (const r of results) {
  const claimed = r.claimed ?? r.liquidity ?? 0;
  lines.push(
    `| \`${short(r.mint)}\` | ${counterpart(r)} | ${money(claimed)} | **${usd2(r.deposited)}** | ${r.verdict} |`,
  );
}
const totalClaimed = results.reduce((s, r) => s + (r.claimed ?? r.liquidity ?? 0), 0);
const totalDeposited = results.reduce((s, r) => s + (r.deposited ?? 0), 0);
lines.push(
  `| **${results.length} verified** | | **${money(totalClaimed)}** | **${usd2(totalDeposited)}** | |`,
);

const table = lines.join('\n');

if (process.argv.includes('--write')) {
  const readmePath = join(ROOT, 'README.md');
  const readme = readFileSync(readmePath, 'utf8');
  const startAt = readme.indexOf(START);
  const endAt = readme.indexOf(END);
  if (startAt === -1 || endAt === -1) {
    console.error(`  README.md has no ${START} / ${END} markers`);
    process.exit(1);
  }
  const before = readme.slice(0, startAt + START.length);
  const after = readme.slice(endAt);
  // The renderer preserves the file's own line endings, because git restores
  // README.md with CRLF on Windows and LF on Linux and the test normalises
  // both.
  const eol = readme.includes('\r\n') ? '\r\n' : '\n';
  const body = table.split('\n').join(eol);
  writeFileSync(readmePath, before + eol + body + eol + after, 'utf8');
  console.log(`  README.md rewritten from data/verified-impersonators.json (${verified.generatedAt})`);
} else {
  console.log(table);
}

export { table, verified, totalClaimed, totalDeposited };
