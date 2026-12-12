// mutation-proof-canonical-gate.mjs - prove that the gate test catches a
// broken gate.
//
// WHY THIS EXISTS
//
// The accusation gate is the one piece of code in this project whose failure
// destroys the product. The gate has a test
// (`scripts/test-canonical-gate.mjs`), but a test that has never been shown
// to FAIL is not known to work: it might be asserting something the code does
// not do, and it would keep passing.
//
// So this script MUTATES the gate - one hole at a time - and checks that the
// real test catches each one. It also checks the RIGHT rule fired: a
// mutation that makes the test fail for the wrong reason is not a proof.
//
// Every mutation is a hole that could plausibly be opened by a well-meaning
// edit:
//
//   • the second source stops being required;
//   • the canonical check stops being required;
//   • the orientation check is narrowed to 'quote' only (so 'unknown' opens
//     the gate again);
//   • the token-level counterpart requirement is dropped;
//   • the reason string claims an agreement that was not measured.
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
const TEST = join(ROOT, 'scripts', 'test-canonical-gate.mjs');
const GATE = join(ROOT, 'src', 'canonical.ts');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('\nMUTATION PROOF - the accusation gate');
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
  check('the committed gate passes the real test', code === 0, output.slice(-400));
}

// ── the mutations ────────────────────────────────────────────────────────────

const MUTATIONS = [
  {
    name: 'the second source is no longer required',
    find: "if (jupiterState === 'unavailable') {",
    replace: 'if (false) {',
    expect: /could not be consulted|unreachable registry|overridden/i,
  },
  {
    name: 'the canonical check is no longer required',
    find: 'if (input.tokenIsCanonical) {',
    replace: 'if (false) {',
    expect: /canonical token|real project/i,
  },
  {
    name: 'the orientation check is narrowed to counterparty pools only',
    find: "if (input.orientation !== 'base') {",
    replace: "if (input.orientation === 'quote') {",
    expect: /orientation/i,
  },
  {
    name: 'a registry that names this mint is no longer a block',
    find: "if (jupiterState === 'names-this-mint' || input.jupiterSaysThisMintIsCanonical) {",
    replace: 'if (false) {',
    expect: /Jupiter|registry/i,
  },
  {
    name: 'the token-level counterpart requirement is dropped',
    find: "if (canAccuse && input.kind === 'token' && !input.hasCounterpart) {",
    replace: 'if (false) {',
    expect: /counterpart|identity claim/i,
  },
  {
    name: 'an unloadable index is no longer a block',
    find: 'if (!input.canonicalIndexAvailable) {',
    replace: 'if (false) {',
    expect: /index could not be loaded|unloadable index/i,
  },
  {
    name: 'the reason claims an agreement that was never measured',
    find: "case 'no-verified-owner':\n      return \"the canonical index names a different token for this name, Jupiter's registry verifies nobody for the ticker and therefore does not contradict the index, and the pool was audited base-side\";",
    replace:
      "case 'no-verified-owner':\n      return 'both canonical sources agree this mint is not the genuine token, and the pool was audited base-side';",
    expect: /does NOT claim the two sources agreed|agree/i,
  },
  {
    name: 'the second source state is derived wrongly, so a caller that says nothing gets a claim of agreement',
    find: "input.jupiterState ?? 'did-not-name-this-mint'",
    replace: "input.jupiterState ?? 'named-an-owner'",
    expect: /does NOT claim the two sources agreed|agree/i,
  },
  {
    name: 'a mint verified among several ambiguous owners is no longer protected',
    find: 'input.jupiterSaysThisMintIsCanonical || input.jupiterVerifiesThisMint',
    replace: 'input.jupiterSaysThisMintIsCanonical',
    expect: /several owners|never accused/i,
  },
  {
    name: 'a caller that forgets registry availability gets an open gate again',
    find: 'input.jupiterAvailable !== true',
    replace: 'input.jupiterAvailable === false',
    expect: /does not state availability|could not be consulted/i,
  },
  {
    name: 'a Jupiter error body is read as an empty registry again',
    find:
      "const rows = Array.isArray(raw)\n    ? raw\n    : Array.isArray((raw as { results?: unknown } | null)?.results)\n      ? (raw as { results: unknown[] }).results\n      : null;",
    replace: 'const rows: any[] = Array.isArray(raw) ? raw : [];',
    expect: /Jupiter error body|failed read/i,
  },
  {
    name: 'an empty CoinGecko coin list is accepted as the whole market again',
    find: 'if (entries.length === 0) {',
    replace: 'if (false) {',
    expect: /empty CoinGecko|failed read/i,
  },
  {
    name: 'the ambiguous gate reason claims the audited mint is a verified owner again',
    find:
      'return "Jupiter\'s registry gives the ticker to several verified tokens and the canonical index names one of them as the counterpart; the pool was audited base-side";',
    replace:
      'return "Jupiter\'s registry gives the ticker to several verified tokens and the canonical index names one of them, so the two sources agree that this mint is one of the verified owners, and the pool was audited base-side";',
    expect: /only what was checked|this mint is one of/i,
  },
  {
    name: 'the ambiguous resolver claims the audited mint is a verified owner again',
    find:
      "`the two sources agree that the canonical index's counterpart is one of Jupiter's verified owners`",
    replace: "`the two sources agree that this mint is one of the verified owners`",
    expect: /does not claim the audited mint|COUNTERPART/i,
  },
  {
    // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
    // non-empty but TRUNCATED CoinGecko list was accepted as the whole
    // market, so the index claimed to know every name while knowing a
    // fraction of it.
    name: 'a partial CoinGecko list is the whole market again',
    find: 'complete = isWholeMarket(entries);',
    replace: 'complete = true;',
    expect: /whole-market rule|partial/i,
  },
  {
    name: 'the whole-market floor is removed again',
    find: 'return entries.length >= MIN_COMPLETE_INDEX_ENTRIES;',
    replace: 'return true;',
    expect: /truncated list is not the whole market/i,
  },
  {
    name: 'a partial read replaces the last good index again',
    find:
      'complete = isWholeMarket(entries);\n    if (!complete) {\n      const stale = indexCache.getStale(key);\n      if (stale) return readCachedIndex(stale.value);\n    }',
    replace: 'complete = isWholeMarket(entries);',
    expect: /partial read keeps the last good index/i,
  },
];

for (const m of MUTATIONS) {
  const scratch = mkdtempSync(join(tmpdir(), 'liqproof-gate-mutation-'));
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

    const path = join(scratch, 'src', 'canonical.ts');
    // Line endings are not content. Git restores CRLF on Windows and LF on
    // Linux, and a multi-line pattern written with \n stops matching after a
    // checkout that writes CRLF - which is exactly how this proof failed on
    // 2026-12-12 while passing in CI. Normalising before the search makes the
    // proof behave the same on both.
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
      output = execFileSync('node', [join(scratch, 'scripts', 'test-canonical-gate.mjs')], {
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
console.log('  the gate test catches every mutation that was tried');
