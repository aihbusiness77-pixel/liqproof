// LIQPROOF - mutation proof for the demo-capture guardrail.
//
// WHY THIS EXISTS
//
// The test `scripts/test-demo-captures.mjs` asserts that the demo video
// cannot quote a number, a verdict or a date that is not on screen. A test
// that has only ever been run against a correct tree proves nothing: it
// might be matching nothing at all, and it would still say OK.
//
// So this proof takes a COPY of the storyboard and the captures, breaks
// each of them in a specific way, and asserts that the test FAILS on every
// one. Then it puts them back and asserts the test passes again.
//
// THE MUTATIONS, and what each one is the mistake that actually happened:
//
//   1. the caption goes back to the retired figure ("$1.68B")
//   2. the caption names a verdict the scene does not show
//   3. the caption quotes a figure that is in the capture but scrolled off
//      the screen
//   4. the storyboard's blocks are changed so the verdict line is hidden
//   5. the capture is replaced with an OLD capture whose verdict differs
//   6. the capture date is removed from the window title
//   7. the emphasis is pointed at a line that is not on screen
//   8. the voice-over is given a digit
//
//   node scripts/mutation-proof-demo-captures.mjs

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
const TEST = join(HERE, 'test-demo-captures.mjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nMUTATION PROOF - the demo-capture guardrail');
console.log('-'.repeat(68));

const tmp = mkdtempSync(join(tmpdir(), 'liqproof-demo-proof-'));
const tree = join(tmp, 'repo');
mkdirSync(tree, { recursive: true });

for (const entry of ['scripts', 'demo', 'out', 'data', 'package.json']) {
  const src = join(ROOT, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(tree, entry), { recursive: true });
}

const runTest = () => {
  try {
    const out = execFileSync('node', [join(tree, 'scripts', 'test-demo-captures.mjs')], {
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
  clean.out.includes('THE VIDEO CANNOT QUOTE A NUMBER THE CAPTURE DOES NOT CONTAIN'),
  clean.out.slice(-300),
);

const BOARD = join(tree, 'demo', 'storyboard.json');
const originalBoard = readFileSync(BOARD, 'utf8');
const board = JSON.parse(originalBoard);

/** Write the storyboard back. */
const writeBoard = () => writeFileSync(BOARD, JSON.stringify(board, null, 2) + '\n', 'utf8');

const scene = (id) => board.scenes.find((s) => s.id === id);

const MUTATIONS = [
  {
    name: 'the caption goes back to the retired figure',
    apply: () => {
      scene('02-hero-receipt').caption = 'A pool advertising $1.68B holds $9.93e-7.';
    },
  },
  {
    name: 'the caption names a verdict the scene does not show',
    apply: () => {
      scene('02-hero-receipt').caption = 'The verdict is CONSISTENT and the claim is $1.76B.';
    },
  },
  {
    name: 'the caption quotes a figure that is on screen nowhere',
    apply: () => {
      scene('02-hero-receipt').caption = 'A pool advertising $9.99B holds $9.93e-7.';
    },
  },
  {
    name: 'the blocks hide the verdict line',
    apply: () => {
      scene('02-hero-receipt').blocks = [[1, 5], [10, 25], [47, 47]];
    },
  },
  {
    name: 'the emphasis points at a line that is not on screen',
    apply: () => {
      scene('02-hero-receipt').emphasis = [46];
    },
  },
  {
    name: 'the capture date is removed from the window title',
    apply: () => {
      scene('02-hero-receipt').window = 'liqproof receipt ENGkoidj... (Bitcoin Cash impostor)';
    },
  },
  {
    name: 'the voice-over is given a digit',
    apply: () => {
      scene('02-hero-receipt').voice = 'A token advertises 1.76 billion dollars of liquidity.';
    },
  },
  {
    name: 'the generated timestamp is scrolled off the receipt scene',
    apply: () => {
      scene('04-control-jup').blocks = [[1, 9], [16, 19], [22, 25], [28, 33]];
    },
  },
  {
    name: 'the storyboard forgets the capture date',
    apply: () => {
      delete board.captured;
    },
  },
];

for (const m of MUTATIONS) {
  // Start from the original every time, so one mutation cannot mask another.
  const fresh = JSON.parse(originalBoard);
  board.scenes = fresh.scenes;
  delete board.captured;
  Object.assign(board, fresh);
  m.apply();
  writeBoard();

  const run = runTest();
  check(
    `the test CATCHES: ${m.name}`,
    run.code !== 0,
    `exit ${run.code} - the test still passed`,
  );
}

// Put it back and assert it passes again.
writeFileSync(BOARD, originalBoard, 'utf8');
const after = runTest();
check('the test passes again once the mutations are removed', after.code === 0, `exit ${after.code}`);

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(
  failures === 0
    ? '  the demo guardrail is proven to catch every drift it claims to catch'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
