// LIQPROOF - every published curve must say whether its history was read.
//
// WHY THIS EXISTS
//
// MEASURED GAP, found on 2026-12-10.
//
// Fifteen of the nineteen published receipts carried no `historyStatus` at
// all. They were published before the history-corroboration fix landed, so
// the field did not exist yet - but the receipts were still being served,
// and the hosted `liquidity_timeline` tool reports this field. A reader
// asking "did you read this pool's history?" got no answer for fifteen of
// the nineteen curves in the file.
//
// The fix was to DERIVE the status from the receipt's own evidence rather
// than re-measure fifteen pools six days before the deadline. That makes
// the derivation load-bearing, so it is pinned here.
//
// WHAT IT ASSERTS
//
//   1. every curve in `data/timelines.json` carries a history status
//   2. every status is CONSISTENT with the evidence beside it
//      ('read' needs evidence; 'empty-*' must have no evidence; and so on)
//   3. every status is the one the shared rule derives from the receipt it
//      was built from, so the file and its builder cannot disagree
//   4. the receipt and the curve agree about the history, so the two
//      surfaces a reader can compare cannot contradict each other
//
//   node scripts/test-history-status.mjs

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveHistoryStatus, statusIsConsistent, consistencyProblem, HISTORY_STATUSES } from './history-status.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nEVERY PUBLISHED CURVE SAYS WHETHER ITS HISTORY WAS READ');
console.log('-'.repeat(68));

const timelinesPath = join(ROOT, 'data', 'timelines.json');
if (!existsSync(timelinesPath)) {
  console.error('  FAIL data/timelines.json does not exist');
  process.exit(1);
}
const file = JSON.parse(readFileSync(timelinesPath, 'utf8'));
const entries = Object.values(file.timelines ?? {});

// -- 1. every curve carries a status --------------------------------------------

check(
  `the file carries ${entries.length} curves`,
  entries.length > 0,
  'the file has no curves',
);

const missing = entries.filter((e) => !e.timeline?.historyStatus);
check(
  'every curve carries a history status',
  missing.length === 0,
  missing.length
    ? `${missing.length} without one: ` + missing.slice(0, 4).map((e) => e.mint.slice(0, 8)).join(', ')
    : '',
);

const badStatus = entries.filter((e) => e.timeline?.historyStatus && !HISTORY_STATUSES.includes(e.timeline.historyStatus));
check(
  'every history status is one the engine can produce',
  badStatus.length === 0,
  badStatus.length ? badStatus.map((e) => e.timeline.historyStatus).join(', ') : '',
);

// -- 2. every status is consistent with the evidence beside it -------------------

const inconsistent = entries.filter(
  (e) => e.timeline?.historyStatus && !statusIsConsistent(e.timeline.historyStatus, e.timeline),
);
check(
  'every history status is consistent with the curve it sits in',
  inconsistent.length === 0,
  inconsistent.length
    ? inconsistent
        .slice(0, 3)
        .map((e) => `${e.mint.slice(0, 8)}: ${consistencyProblem(e.timeline.historyStatus, e.timeline)}`)
        .join('; ')
    : '',
);

// -- 3. the file is what the shared rule derives from the receipts ---------------

const receiptDir = join(ROOT, 'data', 'receipts');
const receipts = new Map();
if (existsSync(receiptDir)) {
  for (const f of readdirSync(receiptDir).filter((x) => x.endsWith('.json')).sort()) {
    try {
      const r = JSON.parse(readFileSync(join(receiptDir, f), 'utf8'));
      if (r?.mint) receipts.set(r.mint, r);
    } catch {
      /* a receipt that cannot be read is no evidence */
    }
  }
}
check(
  `the published receipts are readable (${receipts.size})`,
  receipts.size > 0,
  'no receipt could be read',
);

const mismatched = [];
const mislabelled = [];
for (const entry of entries) {
  const receipt = receipts.get(entry.mint);
  if (!receipt) continue;
  const derived = deriveHistoryStatus(receipt.timeline ?? {});
  if (derived.status !== entry.timeline?.historyStatus) {
    mismatched.push(
      `${entry.mint.slice(0, 8)}: the file says "${entry.timeline?.historyStatus}", the receipt derives "${derived.status}"`,
    );
  }
  // The SOURCE is a factual claim too: it says where the status came from.
  // A curve that labels a derived status as "carried by the receipt" is
  // making a claim it cannot support.
  if (derived.source !== entry.timeline?.historyStatusSource) {
    mislabelled.push(
      `${entry.mint.slice(0, 8)}: the file says the status came from "${entry.timeline?.historyStatusSource}", the receipt makes it "${derived.source}"`,
    );
  }
}
check(
  'every status is the one the shared rule derives from its receipt',
  mismatched.length === 0,
  mismatched.slice(0, 3).join('; '),
);
check(
  'every status says truthfully where it came from',
  mislabelled.length === 0,
  mislabelled.slice(0, 3).join('; '),
);

// -- 4. the receipt and the curve agree ------------------------------------------

const receiptDisagree = [];
for (const entry of entries) {
  const receipt = receipts.get(entry.mint);
  if (!receipt) continue;
  const receiptStatus = receipt.timeline?.historyStatus;
  if (!receiptStatus) continue; // an old receipt: nothing to compare against
  if (receiptStatus !== entry.timeline?.historyStatus) {
    receiptDisagree.push(
      `${entry.mint.slice(0, 8)}: the receipt says "${receiptStatus}", the curve says "${entry.timeline?.historyStatus}"`,
    );
  }
}
check(
  'the receipt and the curve agree about the history',
  receiptDisagree.length === 0,
  receiptDisagree.slice(0, 3).join('; '),
);

// -- the derived statuses are labelled -------------------------------------------

const derived = entries.filter((e) => e.timeline?.historyStatusSource === 'derived');
const carried = entries.filter((e) => e.timeline?.historyStatusSource === 'receipt');
const unlabelled = entries.filter(
  (e) => e.timeline?.historyStatus && !['derived', 'receipt'].includes(e.timeline.historyStatusSource),
);
check(
  'every status says where it came from',
  unlabelled.length === 0,
  unlabelled.length ? `${unlabelled.length} without a source` : '',
);
check(
  `every derived status is 'read' (${derived.length} derived, ${carried.length} carried)`,
  derived.every((e) => e.timeline.historyStatus === 'read'),
  'a status was derived as something other than "read"',
);
check(
  'the file explains the rule',
  typeof file.historyStatusNote === 'string' && file.historyStatusNote.length > 40,
  'the file has no historyStatusNote',
);

console.log('');
console.log(
  failures === 0
    ? '  EVERY PUBLISHED CURVE SAYS WHETHER ITS HISTORY WAS READ'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
