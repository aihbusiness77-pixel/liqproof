// mutation-proof-store-canonical-guard.mjs - prove that the store guard test
// catches a broken store guard.
//
// WHY THIS EXISTS
//
// The store's canonical guard is the second line of defence against
// accusing a real project. The first is the receipt builder.
//
// A guard that has never been shown to FAIL is not known to work. So this
// script MUTATES the guard - one hole at a time - and checks that the real
// test catches each one. It also checks the RIGHT rule fired: a mutation
// that makes the test fail for the wrong reason is not a proof.
//
// Every mutation is a hole that could plausibly be opened by a well-meaning
// edit:
//
//   • the canonical check is removed;
//   • one of the three accusatory verdicts is dropped from the protected
//     set;
//   • the guard stops rewriting the payload (so the payload and the
//     denormalised verdict disagree);
//   • the repair pass stops repairing.
//
// The committed sources are never touched: every mutation happens in a
// temporary copy of the project, the copy is built, and the test is run
// against it.
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST = join(ROOT, 'scripts', 'test-store-canonical-guard.mjs');
const STORE = join(ROOT, 'src', 'store.ts');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('\nMUTATION PROOF - the store canonical guard');
console.log('-'.repeat(68));

// ── the baseline ─────────────────────────────────────────────────────────────

{
  let code = 0;
  let output = '';
  try {
    output = execFileSync('node', [TEST], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    code = typeof e.status === 'number' ? e.status : 1;
    output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  check('the committed guard passes the real test', code === 0, output.slice(-400));
}

const MUTATIONS = [
  {
    name: 'the canonical status check is removed',
    find: "canonical.status === 'canonical' ||",
    replace: 'false ||',
    expect: /canonical status alone|signal/i,
  },
  {
    name: 'the isCanonical check is removed',
    find: 'canonical.isCanonical === true ||',
    replace: 'false ||',
    expect: /isCanonical flag alone|signal/i,
  },
  {
    name: 'DRAINED is dropped from the protected set',
    find: "const ACCUSATORY_VERDICTS = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);",
    replace: "const ACCUSATORY_VERDICTS = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH']);",
    expect: /DRAINED/i,
  },
  {
    name: 'the guard stops rewriting the payload',
    find: 'parsed.verdict = \'UNBACKED_LIQUIDITY\';',
    replace: '// parsed.verdict left alone',
    expect: /payload says the same|payload/i,
  },
  {
    name: 'the CANONICAL_PROTECTED flag is no longer added',
    find: "parsed.flags = [...new Set([...flags, 'CANONICAL_PROTECTED'])];",
    replace: 'parsed.flags = [...flags];',
    expect: /CANONICAL_PROTECTED/i,
  },
  {
    name: 'the CANONICAL flag is no longer treated as canonical',
    find: "flags.includes('CANONICAL')",
    replace: 'false',
    expect: /CANONICAL flag alone|signal/i,
  },
  {
    name: 'the repair pass stops repairing',
    find: "if (guarded.verdict === r.verdict && guarded.payload === r.payload) continue;",
    replace: 'continue;',
    expect: /repair|legacy/i,
  },
];

for (const m of MUTATIONS) {
  const scratch = mkdtempSync(join(tmpdir(), 'liqproof-store-mutation-'));
  try {
    cpSync(join(ROOT, 'src'), join(scratch, 'src'), { recursive: true });
    cpSync(join(ROOT, 'dist'), join(scratch, 'dist'), { recursive: true });
    cpSync(join(ROOT, 'scripts'), join(scratch, 'scripts'), { recursive: true });
    cpSync(join(ROOT, 'data'), join(scratch, 'data'), { recursive: true });
    cpSync(join(ROOT, 'package.json'), join(scratch, 'package.json'));
    cpSync(join(ROOT, 'tsconfig.json'), join(scratch, 'tsconfig.json'));

    const scratchTsconfig = JSON.parse(readFileSync(join(scratch, 'tsconfig.json'), 'utf8'));
    scratchTsconfig.compilerOptions = {
      ...scratchTsconfig.compilerOptions,
      typeRoots: [join(ROOT, 'node_modules', '@types')],
      types: ['node'],
    };
    writeFileSync(join(scratch, 'tsconfig.json'), JSON.stringify(scratchTsconfig, null, 2), 'utf8');

    const path = join(scratch, 'src', 'store.ts');
    // Line endings are not content (git writes CRLF on Windows, LF on
    // Linux): normalise before searching, or a multi-line pattern stops
    // matching after a checkout.
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    if (!source.includes(m.find)) {
      check(`${m.name} - the mutation applies`, false, `the pattern was not found: ${m.find.slice(0, 80)}`);
      continue;
    }
    writeFileSync(path, source.replace(m.find, m.replace), 'utf8');

    let buildOk = true;
    let buildOutput = '';
    try {
      buildOutput = execFileSync(
        'node',
        [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(scratch, 'tsconfig.json')],
        { cwd: scratch, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (e) {
      buildOk = false;
      buildOutput = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    if (!buildOk) {
      check(`${m.name} - the mutated source still compiles`, false, buildOutput.slice(-300));
      continue;
    }

    let code = 0;
    let output = '';
    try {
      output = execFileSync('node', [join(scratch, 'scripts', 'test-store-canonical-guard.mjs')], {
        cwd: scratch,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      code = typeof e.status === 'number' ? e.status : 1;
      output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }

    check(
      `${m.name} - the real test CATCHES it`,
      code !== 0 && m.expect.test(output),
      `exit ${code}; output tail: ${output.slice(-400)}`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the store guard test catches every mutation that was tried');
