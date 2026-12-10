// LIQPROOF - mutation proof for the aggregator-report drift test.
//
// WHY THIS EXISTS
//
// The test `scripts/test-aggregator-reports.mjs` asserts that the public
// reports agree with the committed evidence bundles. A test that has only
// ever been run against a correct tree proves nothing: it might be matching
// nothing at all, and it would still say OK.
//
// So this proof takes a COPY of the reports, breaks each of them in a
// specific way, and asserts that the test FAILS on every one. Then it puts
// them back and asserts the test passes again.
//
// THE MUTATIONS, and what each one is the mistake that actually happened:
//
//   1. the pair count goes back to the old value ("15 of 16")
//   2. a dollar figure in a table is changed by one digit
//   3. an overstatement ratio is changed
//   4. the "no pair" marker on a delisted pool is removed
//   5. a case section is given the WRONG vault balance
//   6. the archive is removed, so the drift stops being computable
//
//   node scripts/mutation-proof-aggregator-reports.mjs

import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TEST = join(HERE, 'test-aggregator-reports.mjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nMUTATION PROOF - the aggregator-report drift test');
console.log('-'.repeat(68));

// The test resolves the repository from its own location, so the proof has
// to run against a COPY of the whole repository, not just the reports.
const tmp = mkdtempSync(join(tmpdir(), 'liqproof-agg-proof-'));
const tree = join(tmp, 'repo');
mkdirSync(tree, { recursive: true });

// Copy only what the test needs: the scripts, the bugs folder, and package
// files. node_modules is not needed - the test is plain JavaScript with no
// dependencies.
for (const entry of ['scripts', 'bugs', 'package.json']) {
  const src = join(ROOT, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(tree, entry), { recursive: true });
}

const runTest = () => {
  try {
    const out = execFileSync('node', [join(tree, 'scripts', 'test-aggregator-reports.mjs')], {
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
  clean.out.includes('THE REPORTS AND THE DATA AGREE'),
  clean.out.slice(-300),
);

const GT_REPORT = join(tree, 'bugs', 'coin-gecko-liquidity-report.md');
const DS_REPORT = join(tree, 'bugs', 'dexscreener-liquidity-usd-report.md');
const ARCHIVE_FILE = join(tree, 'bugs', 'evidence', 'archive', '2026-12-04', 'verified-ds-liquidity-usd.json');

const originalGt = readFileSync(GT_REPORT, 'utf8');
const originalDs = readFileSync(DS_REPORT, 'utf8');
const originalArchive = readFileSync(ARCHIVE_FILE, 'utf8');

const MUTATIONS = [
  {
    name: 'the pair count goes back to the old value',
    apply: () => {
      const t = readFileSync(DS_REPORT, 'utf8');
      writeFileSync(DS_REPORT, t.replace('12 of 16', '15 of 16'));
    },
  },
  {
    name: 'a dollar figure in a table is changed by one digit',
    apply: () => {
      const t = readFileSync(GT_REPORT, 'utf8');
      writeFileSync(GT_REPORT, t.replace('$5,036,142,473', '$5,036,142,4730'));
    },
  },
  {
    name: 'an overstatement ratio is changed',
    apply: () => {
      const t = readFileSync(DS_REPORT, 'utf8');
      writeFileSync(DS_REPORT, t.replace('158,973,304×', '158,973,305×'));
    },
  },
  {
    name: 'the "no pair" marker on a delisted pool is removed',
    apply: () => {
      const t = readFileSync(DS_REPORT, 'utf8');
      writeFileSync(DS_REPORT, t.replace('| *no pair* |', '| $0 |'));
    },
  },
  {
    name: 'a case section is given the wrong vault balance',
    apply: () => {
      const t = readFileSync(GT_REPORT, 'utf8');
      writeFileSync(GT_REPORT, t.replace('$14.681880 USDT', '$146.818800 USDT'));
    },
  },
  {
    name: 'the archive is removed, so the drift stops being computable',
    apply: () => {
      rmSync(ARCHIVE_FILE);
    },
  },
];

for (const m of MUTATIONS) {
  m.apply();
  const run = runTest();
  check(
    `the test CATCHES: ${m.name}`,
    run.code !== 0,
    `exit ${run.code} - the test still passed`,
  );
  // Put it back.
  writeFileSync(GT_REPORT, originalGt, 'utf8');
  writeFileSync(DS_REPORT, originalDs, 'utf8');
  writeFileSync(ARCHIVE_FILE, originalArchive, 'utf8');
}

// And with every mutation removed, it passes again.
const after = runTest();
check('the test passes again once the mutations are removed', after.code === 0, `exit ${after.code}`);

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(
  failures === 0
    ? '  the drift test is proven to catch every drift it claims to catch'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
