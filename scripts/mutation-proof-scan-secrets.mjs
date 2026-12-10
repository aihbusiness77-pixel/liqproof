// LIQPROOF - mutation proof for the secret scanner.
//
// WHY THIS EXISTS
//
// A scanner that has only ever been run against a clean tree proves nothing.
// It might be matching nothing at all - a broken regex, a wrong directory, a
// silent read error - and it would still say PASS.
//
// So this proof puts a credential-shaped string into a COPY of the tree and
// asserts that the scanner FAILS on it. Then it takes the string away and
// asserts the scanner passes again. Both directions, every run.
//
// The strings used are synthetic and are generated, not written down, so
// this file itself never contains anything that looks like a live token.
// The scanner is expected to flag them; that is the point.
//
//   node scripts/mutation-proof-scan-secrets.mjs

import { mkdtempSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SCANNER = join(HERE, 'scan-secrets.mjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${detail && !ok ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

console.log('\nMUTATION PROOF - the secret scanner');
console.log('-'.repeat(68));

// A synthetic tree, so the proof never touches the real repository.
const tmp = mkdtempSync(join(tmpdir(), 'liqproof-secret-proof-'));
const tree = join(tmp, 'tree');
mkdirSync(join(tree, 'src'), { recursive: true });
writeFileSync(join(tree, 'src', 'index.ts'), 'export const hello = "world";\n');

const runScanner = () => {
  try {
    const out = execFileSync('node', [SCANNER, '--root', tree, '--sealed', tree], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
};

// 1. The clean tree must pass.
const clean = runScanner();
check('a clean tree passes', clean.code === 0, `exit ${clean.code}`);
check(
  '  ... and says so',
  clean.out.includes('RESULT: PASS'),
  clean.out.slice(-200),
);

// 2. Each shape, one at a time, must be caught.
//
// The strings are built from parts so that this source file does not itself
// contain a string the scanner would flag.
const MUTATIONS = [
  {
    name: 'an npm token',
    build: () => 'npm_' + 'a'.repeat(36),
  },
  {
    name: 'a GitHub classic PAT',
    build: () => 'ghp_' + 'b'.repeat(36),
  },
  {
    name: 'a GitHub fine-grained PAT',
    build: () => 'github_pat_' + 'c'.repeat(60),
  },
  {
    name: 'an AWS access key id',
    build: () => 'AKIA' + 'D'.repeat(16),
  },
  {
    name: 'a PEM private key header',
    expect: 'HIGH',
    // Built from parts, so THIS FILE does not contain the literal it is
    // testing for. A proof file that contains a credential-shaped string is
    // itself a finding, and the scanner is right to flag it.
    build: () => '-----BEGIN ' + 'RSA ' + 'PRIVATE KEY-----',
  },
  {
    name: 'a JWT',
    build: () => 'eyJ' + 'e'.repeat(12) + '.' + 'f'.repeat(12) + '.' + 'g'.repeat(12),
  },
  {
    name: 'a secret assigned a literal',
    expect: 'HIGH',
    build: () => 'const apiKey = "' + 'h'.repeat(40) + '";',
  },
  {
    name: 'a placeholder that must NOT be flagged HIGH',
    expect: 'NOT_HIGH',
    build: () => 'const apiKey = "<your-api-key-here>";',
  },
];

const target = join(tree, 'src', 'index.ts');
const original = 'export const hello = "world";\n';

for (const m of MUTATIONS) {
  writeFileSync(target, original + m.build() + '\n');
  const run = runScanner();
  if (m.expect === 'NOT_HIGH') {
    check(
      `the scanner does NOT flag ${m.name} as HIGH`,
      !run.out.includes('HIGH  '),
      run.out.slice(-200),
    );
  } else {
    check(
      `the scanner CATCHES ${m.name}`,
      run.code !== 0 && run.out.includes('HIGH'),
      `exit ${run.code}`,
    );
  }
  writeFileSync(target, original);
}

// 3. And with every mutation removed, it passes again.
const after = runScanner();
check('the scanner passes again once the mutations are removed', after.code === 0, `exit ${after.code}`);

// 4. A credential file that is NOT gitignored must fail the file check.
//
// The synthetic tree is not a git repository, so `git check-ignore` fails for
// every path, which is exactly the "not ignored" case.
writeFileSync(join(tree, '.npmrc'), '//registry.npmjs.org/:_authToken=abc\n');
const withNpmrc = runScanner();
check(
  'the scanner CATCHES an .npmrc that is not gitignored',
  withNpmrc.code !== 0 && withNpmrc.out.includes('NOT GITIGNORED'),
  `exit ${withNpmrc.code}`,
);
rmSync(join(tree, '.npmrc'));

rmSync(tmp, { recursive: true, force: true });

console.log('');
console.log(failures === 0 ? '  the scanner is proven to catch what it claims to catch' : `  ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
