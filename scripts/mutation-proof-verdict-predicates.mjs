// mutation-proof-verdict-predicates.mjs - prove that the verdict test
// actually catches a broken verdict.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found in the 2026-12-10 audit.
//
// The DRAINED predicate valued a historical peak at the quote token's
// CURRENT price. A pool quoted in SOL could therefore clear the "$100 it
// was ever funded" floor on a number it never had: $5 of real SOL valued at
// today's $250 reads as $1,250, and the pool was reported as DRAINED - the
// verdict that says "this pool HAD money and it was taken".
//
// The test that was supposed to cover this read the SOURCE FILE as a string
// and looked for a pattern. It would have kept passing after the defect was
// introduced, because the pattern was still there.
//
// A proof that a test FAILS is not the same as a proof that a fix WORKS. So
// this script does both:
//
//   1. it MUTATES the real predicate source - one defect at a time - and
//      checks that the real test CATCHES it; and
//   2. it checks that the test PASSES on the unmutated source.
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
const TEST = join(ROOT, 'scripts', 'test-verdict-predicates.mjs');
const VERDICTS = join(ROOT, 'src', 'verdicts.ts');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('\nMUTATION PROOF - verdict predicates');
console.log('-'.repeat(68));

// ── the baseline ─────────────────────────────────────────────────────────────

{
  const run = (() => {
    try {
      const out = execFileSync('node', [TEST], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { code: 0, output: out };
    } catch (e) {
      return { code: typeof e.status === 'number' ? e.status : 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  })();
  check('the committed predicates pass the real test', run.code === 0, run.output.slice(-400));
}

// ── the mutations ────────────────────────────────────────────────────────────
//
// Each one is a defect that could plausibly be introduced by a well-meaning
// edit: a threshold moved, a condition dropped, a comparison flipped.

const MUTATIONS = [
  {
    name: 'the DRAINED peak floor is dropped',
    find: '(x.peakDepositedUsd ?? 0) >= MIN_DRAINED_PEAK_USD',
    replace: 'true',
    expect: /never funded/i,
  },
  {
    name: 'the DRAINED dollar-denomination floor is dropped',
    find: 'quoteIsUsdDenominated(x.quotePriceUsd) &&',
    replace: '',
    expect: /NON-dollar/i,
  },
  {
    name: 'the dollar-stable tolerance is widened to 50%',
    find: 'export const USD_STABLE_PRICE_TOLERANCE = 0.05;',
    replace: 'export const USD_STABLE_PRICE_TOLERANCE = 0.5;',
    expect: /NON-dollar|threshold/i,
  },
  {
    name: 'the NO_DEPTH coverage ceiling is raised to 50%',
    find: 'export const NO_DEPTH_MAX_COVERAGE = 0.05;',
    replace: 'export const NO_DEPTH_MAX_COVERAGE = 0.5;',
    expect: /NO_DEPTH|threshold/i,
  },
  {
    name: 'the NO_DEPTH overstatement floor is dropped',
    find: 'x.claimedLiquidityUsd / Math.max(x.depositedUsd, 0.01) > NO_DEPTH_MIN_OVERSTATEMENT',
    replace: 'true',
    expect: /STALE coverage/i,
  },
  {
    name: 'the NO_DEPTH coverage ceiling is dropped',
    find: 'x.coverage < NO_DEPTH_MAX_COVERAGE &&',
    replace: '',
    expect: /NO_DEPTH|coverage/i,
  },
  {
    name: 'the DRAINED deposit ceiling is widened to $10,000',
    find: 'export const MAX_DRAINED_DEPOSIT_USD = 100;',
    replace: 'export const MAX_DRAINED_DEPOSIT_USD = 10_000;',
    expect: /DRAINED|holds its money/i,
  },
  {
    name: 'the FAKE deposit floor is raised to $10,000',
    find: 'export const FAKE_MAX_DEPOSIT_USD = 1_000;',
    replace: 'export const FAKE_MAX_DEPOSIT_USD = 10_000;',
    expect: /FAKE|depth/i,
  },
  {
    name: 'the old $10,000 THIN claim floor comes back',
    find: 'export const THIN_MIN_CLAIM_USD = 0;',
    replace: 'export const THIN_MIN_CLAIM_USD = 10_000;',
    expect: /small claim|THIN fires|free pass/i,
  },
  {
    name: 'the gate no longer downgrades an accusation',
    find: "if (accusation) return 'UNBACKED_LIQUIDITY';",
    replace: '',
    expect: /gate|UNBACKED_LIQUIDITY/i,
  },
  {
    name: 'a DRAINED pool is no longer reported as DRAINED',
    find: "if (isDrained && canAccuse) return 'DRAINED';",
    replace: "if (false) return 'DRAINED';",
    expect: /DRAINED/i,
  },
];

for (const m of MUTATIONS) {
  const scratch = mkdtempSync(join(tmpdir(), 'liqproof-verdict-mutation-'));
  try {
    // A copy of the sources the test needs: the predicate source, the
    // compiled output and the test itself.
    cpSync(join(ROOT, 'src'), join(scratch, 'src'), { recursive: true });
    cpSync(join(ROOT, 'dist'), join(scratch, 'dist'), { recursive: true });
    cpSync(join(ROOT, 'scripts'), join(scratch, 'scripts'), { recursive: true });
    cpSync(join(ROOT, 'data'), join(scratch, 'data'), { recursive: true });
    cpSync(join(ROOT, 'package.json'), join(scratch, 'package.json'));
    cpSync(join(ROOT, 'tsconfig.json'), join(scratch, 'tsconfig.json'));
    // The scratch tree has no `node_modules`, so TypeScript cannot find the
    // Node type definitions (`fetch`, `TextDecoder`, `Buffer`, ...). The
    // types are pointed at the PROJECT's own copy - read-only, and no
    // network and no install.
    const scratchTsconfig = JSON.parse(readFileSync(join(scratch, 'tsconfig.json'), 'utf8'));
    scratchTsconfig.compilerOptions = {
      ...scratchTsconfig.compilerOptions,
      typeRoots: [join(ROOT, 'node_modules', '@types')],
      types: ['node'],
    };
    writeFileSync(
      join(scratch, 'tsconfig.json'),
      JSON.stringify(scratchTsconfig, null, 2),
      'utf8',
    );

    const path = join(scratch, 'src', 'verdicts.ts');
    // Line endings are not content (git writes CRLF on Windows, LF on
    // Linux): normalise before searching, or a multi-line pattern stops
    // matching after a checkout.
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    if (!source.includes(m.find)) {
      check(`${m.name} - the mutation applies`, false, `the pattern was not found: ${m.find}`);
      continue;
    }
    writeFileSync(path, source.replace(m.find, m.replace), 'utf8');

    // Rebuild the mutated source.
    //
    // The project's OWN TypeScript is used, by absolute path: the scratch
    // tree has no `node_modules` (copying it would copy hundreds of
    // megabytes for one compiler invocation), and `npx` would try to
    // DOWNLOAD a compiler - which needs the network and is exactly the kind
    // of thing a proof must not depend on.
    let buildOk = true;
    let buildOutput = '';
    try {
      buildOutput = execFileSync(
        'node',
        [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(scratch, 'tsconfig.json')],
        {
          cwd: scratch,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } catch (e) {
      buildOk = false;
      buildOutput = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    if (!buildOk) {
      check(`${m.name} - the mutated source still compiles`, false, buildOutput.slice(-300));
      continue;
    }

    // Run the real test against the mutated build.
    let code = 0;
    let output = '';
    try {
      output = execFileSync('node', [join(scratch, 'scripts', 'test-verdict-predicates.mjs')], {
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
console.log('  the verdict test catches every mutation that was tried');
