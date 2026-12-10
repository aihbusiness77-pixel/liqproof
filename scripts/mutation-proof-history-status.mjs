// LIQPROOF - mutation proof for the history-status guardrail.
//
// WHY THIS EXISTS
//
// The test `scripts/test-history-status.mjs` asserts that every published
// curve carries a history status and that the status is consistent with
// the evidence beside it. A test that has only ever been run against a
// correct tree proves nothing: it might be matching nothing at all, and
// it would still say OK.
//
// So this proof takes a COPY of the published surfaces, breaks each of them
// in a specific way, and asserts that the test FAILS on every one. Then it
// puts them back and asserts the test passes again.
//
// THE MUTATIONS, and what each one is the mistake that actually happens:
//
//   1. a curve loses its history status
//   2. a curve claims 'read' while carrying no evidence at all
//   3. a curve claims 'empty-corroborated' while carrying points
//   4. a curve claims 'unavailable' while carrying signatures
//   5. a curve carries a status the engine cannot produce
//   6. the curve and its receipt disagree about the history
//   7. a derived status is relabelled as if the receipt had carried it
//
//   node scripts/mutation-proof-history-status.mjs

import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  rmSync,
  cpSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TEST = join(HERE, 'test-history-status.mjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nMUTATION PROOF - the history-status guardrail');
console.log('-'.repeat(68));

const tmp = mkdtempSync(join(tmpdir(), 'liqproof-history-proof-'));
const tree = join(tmp, 'repo');
mkdirSync(tree, { recursive: true });

for (const entry of ['scripts', 'data', 'package.json']) {
  const src = join(ROOT, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(tree, entry), { recursive: true });
}

const runTest = () => {
  try {
    const out = execFileSync('node', [join(tree, 'scripts', 'test-history-status.mjs')], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: tree,
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
};

// 1. The untouched copy must pass.
const clean = runTest();
check('the untouched copy passes', clean.code === 0, `exit ${clean.code}`);
check(
  '  ... and says so',
  clean.out.includes('EVERY PUBLISHED CURVE SAYS WHETHER ITS HISTORY WAS READ'),
  clean.out.slice(-300),
);

const TIMELINES = join(tree, 'data', 'timelines.json');
const originalTimelines = readFileSync(TIMELINES, 'utf8');
const timelines = JSON.parse(originalTimelines);

/** The first mint's entry, so the mutations have something to work on. */
const firstMint = Object.keys(timelines.timelines)[0];

const MUTATIONS = [
  {
    name: 'a curve loses its history status',
    apply: () => {
      delete timelines.timelines[firstMint].timeline.historyStatus;
    },
  },
  {
    name: 'a curve claims "read" while carrying no evidence at all',
    apply: () => {
      const t = timelines.timelines[firstMint].timeline;
      t.historyStatus = 'read';
      t.points = [];
      t.scanned = 0;
      t.totalSignatures = 0;
    },
  },
  {
    name: 'a curve claims "empty-corroborated" while carrying points',
    apply: () => {
      timelines.timelines[firstMint].timeline.historyStatus = 'empty-corroborated';
    },
  },
  {
    name: 'a curve claims "unavailable" while carrying signatures',
    apply: () => {
      timelines.timelines[firstMint].timeline.historyStatus = 'unavailable';
    },
  },
  {
    name: 'a curve carries a status the engine cannot produce',
    apply: () => {
      timelines.timelines[firstMint].timeline.historyStatus = 'probably-fine';
    },
  },
  {
    name: 'the curve and its receipt disagree about the history',
    apply: () => {
      // The receipt says "read" (it carries the status itself); the curve
      // claims something else.
      timelines.timelines[firstMint].timeline.historyStatus = 'empty-uncorroborated';
      timelines.timelines[firstMint].timeline.historyStatusSource = 'receipt';
    },
  },
  {
    name: 'a derived status is relabelled as if the receipt had carried it',
    apply: () => {
      // Take a curve whose status was DERIVED and claim the receipt carried
      // it, then make the receipt disagree.
      const derivedMint = Object.keys(timelines.timelines).find(
        (m) => timelines.timelines[m].timeline.historyStatusSource === 'derived',
      );
      timelines.timelines[derivedMint].timeline.historyStatusSource = 'receipt';
    },
  },
];

for (const m of MUTATIONS) {
  // Start from the original every time.
  const fresh = JSON.parse(originalTimelines);
  Object.keys(timelines.timelines).forEach((k) => delete timelines.timelines[k]);
  Object.assign(timelines.timelines, fresh.timelines);
  m.apply();
  writeFileSync(TIMELINES, JSON.stringify(timelines, null, 2) + '\n', 'utf8');

  const run = runTest();
  check(
    `the test CATCHES: ${m.name}`,
    run.code !== 0,
    `exit ${run.code} - the test still passed`,
  );
}

// Put it back and assert it passes again.
writeFileSync(TIMELINES, originalTimelines, 'utf8');
const after = runTest();
check('the test passes again once the mutations are removed', after.code === 0, `exit ${after.code}`);

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(
  failures === 0
    ? '  the history-status guardrail is proven to catch every drift it claims to catch'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
