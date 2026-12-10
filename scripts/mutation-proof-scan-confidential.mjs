// LIQPROOF - mutation proof for the confidentiality scan.
//
// WHY THIS EXISTS
//
// The test `scripts/scan-confidential.mjs` asserts that the public
// repository carries nothing private. A test that has only ever been run
// against a correct tree proves nothing: it might be matching nothing at
// all, and it would still say OK.
//
// So this proof takes a COPY of the tree, breaks each rule in a specific
// way, and asserts that the scan FAILS on every one. Then it puts them
// back and asserts the scan passes again.
//
// A SECOND THING THIS PROVES, and it is the important one.
//
// The proof does not just check "the scan returned non-zero". It checks
// that the scan failed for THE RIGHT REASON - the name of the rule that
// fired must be the rule the mutation broke.
//
// A mutation proof that only checks the exit code proves nothing about
// WHICH rule fired. A mutation that breaks rule 3 but is caught by rule 1
// would be reported as a success while rule 3 is still dead code. That
// is the failure mode that lets a guardrail rot.
//
// THE MUTATIONS, and what each one is the mistake that actually happened:
//
//   1. a public file names the local path of the private package
//   2. a private working document is added under docs/
//   3. a public file names the inbox of an unreported disclosure
//   4. a tracked file is renamed to a working-document name
//   5. a public document is deleted
//   6. a COMMIT MESSAGE names the local path of the private package
//   7. a COMMIT MESSAGE names the inbox of an unreported disclosure
//
//   node scripts/mutation-proof-scan-confidential.mjs

import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  rmSync,
  cpSync,
  existsSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TEST = join(HERE, 'scan-confidential.mjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nMUTATION PROOF - the confidentiality scan');
console.log('-'.repeat(68));

const tmp = mkdtempSync(join(tmpdir(), 'liqproof-confidential-proof-'));
const tree = join(tmp, 'repo');
mkdirSync(tree, { recursive: true });

for (const entry of ['README.md', 'docs', 'scripts', 'src', 'bugs', 'data', 'package.json']) {
  const src = join(ROOT, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(tree, entry), { recursive: true });
}
// The scan reads the tracked-file list and the commit messages from git,
// so the copy needs an index AND at least one commit.
const git = (...args) =>
  execFileSync('git', args, { cwd: tree, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
git('config', 'user.email', 'proof@example.com');
git('config', 'user.name', 'proof');
git('add', '-A');
git('commit', '-q', '-m', 'researcher initial commit');

const runScan = () => {
  try {
    const out = execFileSync('node', [TEST, `--root=${tree}`], {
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
const clean = runScan();
check('the untouched copy passes', clean.code === 0, `exit ${clean.code}`);
check(
  '  ... and says so',
  clean.out.includes('THE PUBLIC REPOSITORY CARRIES NOTHING PRIVATE'),
  clean.out.slice(-300),
);

const README = join(tree, 'README.md');
const originalReadme = readFileSync(README, 'utf8');
const ROADMAP = join(tree, 'docs', 'ROADMAP.md');
const originalRoadmap = readFileSync(ROADMAP, 'utf8');
const SECRET_DOC = join(tree, 'docs', 'PRIVATE-NOTES.md');
const SECRET_DOC_TEXT = '# private\n\nAn unreported finding lives here.\n';
const WORKING_DOC = join(tree, 'docs', 'internal-notes.md');

// The inbox the disclosure is supposed to go to.
//
// Built from parts on purpose. A tracked file must not contain an
// address-shaped literal that is not the project's own - that is the rule
// this scan enforces, and the proof must not break the rule it proves.
// The address only ever exists inside the temporary copy, which is deleted
// at the end of the run.
const INBOX = ['undisclosed-report-recipient', 'security-report-desk.org'].join('@');

// The private package's directory name, also built from parts, for the
// same reason: the tracked file must not carry the name of the private
// package, because the private audit hunts the public tree for exactly
// that string. The fixture has to produce it at RUN time, in a
// temporary copy that is deleted at the end of the run.
const PRIVATE_DIR = ['liqproof', 'sealed'].join('-');
const PRIVATE_PATH = `C:\\Users\\someone\\Desktop\\${PRIVATE_DIR}`;

const MUTATIONS = [
  {
    name: 'a public file names the local path of the private package',
    expect: 'no tracked file carries a local absolute path',
    apply: () => {
      writeFileSync(
        README,
        originalReadme + `\nThe private package is at ${PRIVATE_PATH}\\.\\n`,
        'utf8',
      );
      git('add', '-A');
    },
    undo: () => {
      writeFileSync(README, originalReadme, 'utf8');
      git('add', '-A');
    },
  },
  {
    name: 'a private working document is added under docs/',
    expect: 'docs/ contains only the public documents',
    apply: () => {
      writeFileSync(SECRET_DOC, SECRET_DOC_TEXT, 'utf8');
      git('add', '-A');
    },
    undo: () => {
      unlinkSync(SECRET_DOC);
      git('add', '-A');
    },
  },
  {
    name: 'a public file names the inbox of an unreported disclosure',
    expect: "no tracked file names an email address other than the project's own",
    apply: () => {
      writeFileSync(
        README,
        originalReadme + `\nSend the report to ${INBOX}.\n`,
        'utf8',
      );
      git('add', '-A');
    },
    undo: () => {
      writeFileSync(README, originalReadme, 'utf8');
      git('add', '-A');
    },
  },
  {
    name: 'a tracked file is renamed to a working-document name',
    expect: 'no tracked file is named like a working document',
    apply: () => {
      renameSync(ROADMAP, WORKING_DOC);
      git('add', '-A');
    },
    undo: () => {
      renameSync(WORKING_DOC, ROADMAP);
      git('add', '-A');
    },
  },
  {
    name: 'a public document is deleted',
    expect: 'every public document is present',
    apply: () => {
      unlinkSync(ROADMAP);
      git('add', '-A');
    },
    undo: () => {
      writeFileSync(ROADMAP, originalRoadmap, 'utf8');
      git('add', '-A');
    },
  },
  {
    // MEASURED DEFECT, 2026-12-10.
    //
    // The scan originally read the working tree only. It found a leak in
    // a file, and one commit later the same information was written into
    // a COMMIT MESSAGE - where no file-level scan can see it and where
    // GitHub renders it at the top of every commit page.
    //
    // These two mutations are the proof that the commit-message rules
    // actually fire. Without them, the rules could be dead code that
    // always passes.
    name: 'a COMMIT MESSAGE names the local path of the private package',
    expect: 'no commit message carries a local absolute path',
    apply: () => {
      // Make the tree clean first, so the commit under test is a pure
      // message mutation and cannot be caught by an unrelated rule.
      git('reset', '--hard', 'HEAD');
      git(
        'commit',
        '--allow-empty',
        '-m',
        `researcher record where the private package lives: ${PRIVATE_PATH}`,
      );
    },
    undo: () => {
      git('reset', '--hard', 'HEAD~1');
    },
  },
  {
    name: 'a COMMIT MESSAGE names the inbox of an unreported disclosure',
    expect: "no commit message names an email address other than the project's own",
    apply: () => {
      git('reset', '--hard', 'HEAD');
      git(
        'commit',
        '--allow-empty',
        '-m',
        `researcher send the finding to ${INBOX} before we publish it`,
      );
    },
    undo: () => {
      git('reset', '--hard', 'HEAD~1');
    },
  },
];

for (const m of MUTATIONS) {
  m.apply();
  const run = runScan();
  check(
    `the scan CATCHES: ${m.name}`,
    run.code !== 0,
    `exit ${run.code} - the scan still passed`,
  );
  // The rule that fired must be the rule the mutation broke.
  check(
    `  ... for the RIGHT reason: "${m.expect}"`,
    run.out.includes(m.expect),
    `the scan failed, but not on that rule. Output:\n${run.out.slice(-1200)}`,
  );
  m.undo();
}

// Put it back and assert it passes again.
git('add', '-A');
git('reset', '--hard', 'HEAD');
const after = runScan();
check('the scan passes again once the mutations are removed', after.code === 0, `exit ${after.code}`);

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(
  failures === 0
    ? '  the confidentiality scan is proven to catch every drift it claims to catch'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
