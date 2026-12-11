// test-index-size.mjs - the README's index size must be the measured one.
//
// WHY
//
// The canonical index is the guard that makes a false accusation impossible,
// and its size is published in the README. Before this test existed the
// README carried FOUR different sizes for the same list - 7,019 / 7,007 /
// 7,028 / 6,947 - each true on the day it was typed. A judge who compares
// two of them finds a contradiction and stops trusting the rest of the
// document.
//
// So the size is measured into `data/canonical-index.json`, the README's
// sentence is rendered from that file, and this test fails when the two
// disagree.
//
// It also fails when the README types a count of coins or mints ANYWHERE
// outside the generated block. That is the general rule, not a denylist of
// the four numbers that happened to be wrong: the README may not state a
// market size in its own words, so the next stale figure cannot appear.
//
// It is offline: it reads two files and compares them.
//
//   node scripts/test-index-size.mjs

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, START, END, DOCUMENT } from './render-index-size.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** An ISO date, the form this repository stamps its measurements with. */
const DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;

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
 * platform artefact, not content.
 */
function normalize(text) {
  return text.replace(/\r\n/g, '\n');
}

const snapshotPath = join(ROOT, 'data', 'canonical-index.json');
check('the canonical-index snapshot exists', existsSync(snapshotPath));
if (!existsSync(snapshotPath)) {
  console.log('\nrun the measurement first: node scripts/build-canonical-index-snapshot.mjs');
  process.exit(1);
}

const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));

check('the snapshot is complete', snapshot.complete === true);
check('the snapshot names when it was measured', /^\d{4}-\d{2}-\d{2}T/.test(String(snapshot.measuredAt ?? '')), String(snapshot.measuredAt));
check('the snapshot names its source', /coingecko/i.test(String(snapshot.source ?? '')), String(snapshot.source));
check(
  'the index is a whole market, not a fragment',
  Number(snapshot.indexEntries) > 1000,
  `${snapshot.indexEntries} entries`,
);
check(
  'the index entries are the first-party tier plus the CoinGecko tier',
  Number(snapshot.indexEntries) === Number(snapshot.firstPartyEntries) + Number(snapshot.coingeckoEntriesAdded),
  `${snapshot.indexEntries} != ${snapshot.firstPartyEntries} + ${snapshot.coingeckoEntriesAdded}`,
);
check(
  'every Solana mint in the list is in the index',
  Number(snapshot.distinctSolanaMints) === Number(snapshot.indexEntries),
  `${snapshot.distinctSolanaMints} mints vs ${snapshot.indexEntries} entries`,
);
check(
  'the snapshot records the USDC ticker count',
  Number.isInteger(Number(snapshot.tickerUsdcCoins)),
  String(snapshot.tickerUsdcCoins),
);

const docPath = join(ROOT, DOCUMENT);
const doc = readFileSync(docPath, 'utf8');

const start = doc.indexOf(START);
const end = doc.indexOf(END);
check('the document has the generated-block markers', start !== -1 && end !== -1 && end > start);
if (start === -1 || end === -1 || end <= start) process.exit(1);

const outside = normalize(doc.slice(0, start) + doc.slice(end));

const block = normalize(doc.slice(start + START.length, end)).trim();
const expected = normalize(render(snapshot)).trim();

if (block !== expected) {
  console.log('  FAIL the rendered sentence is the measurement - first difference:');
  console.log(`       DOC:  ${block.slice(0, 200)}`);
  console.log(`       MEAS: ${expected.slice(0, 200)}`);
  failures++;
} else {
  console.log('  OK   the rendered sentence is the measurement');
}

// The general rule: the document may not state a market size in its own
// words. The one place it may is the generated block, which is derived from
// the snapshot.
//
// A dated size is allowed - a historical measurement is a fact, and the
// repository is full of them ("on 2026-12-08 the map carried N Solana
// mints"). What is not allowed is an UNDATED size, because that is the
// figure a reader cannot tell apart from today's.
//
// The patterns are the ones that describe a MARKET size, not a batch size:
// "up to 30 mints" is a request, not a claim about the world.
const SIZE_RE = /\b\d[\d,]*\s+(?:Solana mints|coins)\b/i;
const CONTEXT_LINES = 3;

const lines = outside.split('\n');
const outsideStart = normalize(doc.slice(0, start)).split('\n').length - 1;

let inFence = false;
const offenders = [];
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (line.trim().startsWith('```')) {
    inFence = !inFence;
    continue;
  }
  if (inFence) continue;
  if (!SIZE_RE.test(line)) continue;
  const window = lines
    .slice(Math.max(0, i - CONTEXT_LINES), Math.min(lines.length, i + CONTEXT_LINES + 1))
    .join('\n');
  if (DATE_RE.test(window)) continue;
  offenders.push(`line ${outsideStart + i + 1}: ${line.trim().slice(0, 120)}`);
}
check(
  'no undated count of coins or Solana mints is typed outside the generated block',
  offenders.length === 0,
  offenders.join(' | '),
);

// The measurement must be dated in the block itself: a size with no date is
// the exact failure this test exists to prevent.
check('the rendered sentence carries the measurement date', DATE_RE.test(block), 'no date in the block');

// The USDC ticker count is the same kind of claim: a measured number the
// README states to make a point about identity. It is checked against the
// snapshot rather than trusted.
const usdc = outside.match(/(\d[\d,]*)\**\s+CoinGecko coins share the ticker ["']USDC["']/i);
check('the README states the USDC ticker count', usdc !== null, 'the sentence was not found');
if (usdc) {
  const stated = Number(usdc[1].replace(/,/g, ''));
  check(
    'the USDC ticker count the README states is the measured one',
    stated === Number(snapshot.tickerUsdcCoins),
    `README says ${stated}, the snapshot measured ${snapshot.tickerUsdcCoins}`,
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
