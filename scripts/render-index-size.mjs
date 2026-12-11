// render-index-size.mjs - render the canonical index's size into the README.
//
// WHY
//
// The canonical index is the guard that makes a false accusation impossible.
// Its size is published, and a published size is a measurement: CoinGecko's
// coin list grows every week.
//
// Before this script existed the README carried FOUR different sizes for the
// same list - 7,019 / 7,007 / 7,028 / 6,947 - each true on the day it was
// typed and none of them true today. A judge who compares two of them finds
// a contradiction and stops trusting the rest of the document. This is the
// same failure mode the falsifiability table had, and it is fixed the same
// way: the measurement is written to a file, the document is rendered from
// that file, and a test fails CI if the two disagree.
//
//   node scripts/render-index-size.mjs          print the block
//   node scripts/render-index-size.mjs --write  rewrite README.md
//
// Read-only, offline, no network. The measurement itself is made by
// `node scripts/build-canonical-index-snapshot.mjs`, which talks to
// CoinGecko exactly once.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const START = '<!-- canonical-index-size:start -->';
export const END = '<!-- canonical-index-size:end -->';

/** The document that carries the rendered block. */
export const DOCUMENT = 'README.md';

/** `6,936` - the thousands-separated form. */
export function grouped(n) {
  if (!Number.isFinite(n)) return '?';
  return Math.round(n).toLocaleString('en-US');
}

/**
 * Render the block.
 *
 * Every number here comes from the snapshot, and every number is dated by
 * the snapshot's own `measuredAt`. The wording is derived rather than typed
 * so that a re-measurement cannot leave the sentence describing a different
 * list than the one it measured.
 */
export function render(snapshot) {
  const s = snapshot ?? {};
  if (!s.complete) {
    throw new Error('the canonical-index snapshot is not complete - refusing to render it');
  }
  const date = String(s.measuredAt ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`the canonical-index snapshot has no usable measuredAt: ${s.measuredAt}`);
  }
  return (
    `The canonical index holds **${grouped(s.indexEntries)} Solana mints**, measured **${date}** ` +
    `from one CoinGecko request: \`/coins/list?include_platform=true\` returned ` +
    `**${grouped(s.coins)} coins**, of which **${grouped(s.distinctSolanaMints)}** carry a distinct ` +
    `Solana mint. The resolver's index holds **${grouped(s.indexEntries)} entries** - that same set, ` +
    `plus the first-party tier, minus the one mint that is in both. ` +
    `Regenerate it with \`node scripts/build-canonical-index-snapshot.mjs\`.`
  );
}

function main() {
  const snapshotPath = join(ROOT, 'data', 'canonical-index.json');
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  const block = render(snapshot);

  if (!process.argv.includes('--write')) {
    console.log(block);
    return;
  }

  const docPath = join(ROOT, DOCUMENT);
  const doc = readFileSync(docPath, 'utf8');
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`${DOCUMENT} has no ${START} ... ${END} block`);
  }
  // Keep the file's own line ending. Git restores README.md with CRLF on
  // Windows and LF on Linux, and a rewrite that flips the whole file would
  // show up as a thousand-line diff for no reason at all.
  const eol = doc.includes('\r\n') ? '\r\n' : '\n';
  const body = block.split('\n').join(eol);
  const next =
    doc.slice(0, start + START.length) +
    eol +
    eol +
    body +
    eol +
    eol +
    doc.slice(end);
  writeFileSync(docPath, next, 'utf8');
  console.log(`${DOCUMENT} rewritten from data/canonical-index.json (measured ${snapshot.measuredAt})`);
}

if (process.argv[1] && process.argv[1].endsWith('render-index-size.mjs')) {
  main();
}
