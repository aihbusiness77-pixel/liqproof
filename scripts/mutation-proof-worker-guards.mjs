// mutation-proof-worker-guards.mjs - the hosted request-cost guards are
// proved by breaking them and requiring the REAL behavioural test to catch
// every break.
//
// WHY
//
// A guard that has never been shown to fail is not known to work. These
// mutations put each measured defect back in the compiled Worker, one at a
// time, and run `test-worker-guards.mjs` against the mutated build.
//
//   node scripts/mutation-proof-worker-guards.mjs
//
// Read-only, offline, loopback only. The committed tree is never modified.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

/**
 * Copy the compiled project into a scratch tree, mutate one compiled file,
 * and run the real behavioural test there.
 */
function runMutation(name, relativeFile, find, replace, expected) {
  const dir = mkdtempSync(join(tmpdir(), 'liqproof-worker-mutation-'));
  try {
    cpSync(join(ROOT, 'dist'), join(dir, 'dist'), { recursive: true });
    cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'out'), { recursive: true });
    cpSync(join(ROOT, 'out', 'dataset.csv'), join(dir, 'out', 'dataset.csv'));
    mkdirSync(join(dir, 'data'), { recursive: true });
    cpSync(join(ROOT, 'data', 'receipts'), join(dir, 'data', 'receipts'), { recursive: true });

    const path = join(dir, relativeFile);
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    if (!source.includes(find)) {
      check(`${name} - the mutation applies`, false, `pattern not found in ${relativeFile}`);
      return;
    }
    writeFileSync(path, source.replace(find, replace), 'utf8');

    let code = 0;
    let output = '';
    try {
      output = execFileSync('node', [join(dir, 'scripts', 'test-worker-guards.mjs')], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      });
    } catch (err) {
      code = typeof err.status === 'number' ? err.status : 1;
      output = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }

    check(
      `${name} - the real test CATCHES it`,
      code !== 0 && expected.test(output),
      `exit ${code}; output tail: ${output.slice(-500)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log('');
console.log('MUTATION PROOF - hosted request-cost and replay guards');
console.log('-'.repeat(68));

runMutation(
  'x-forwarded-for chooses the quota key again',
  join('dist', 'worker.js'),
  "const ip = request.headers.get('cf-connecting-ip');",
  "const forwarded = request.headers.get('x-forwarded-for');\n    const ip = request.headers.get('cf-connecting-ip') ?? (forwarded ? forwarded.split(',')[0]?.trim() : null);",
  /changing x-forwarded-for does not buy another allowance/i,
);

runMutation(
  'an MCP batch has no size limit again',
  join('dist', 'worker.js'),
  'if (messages.length > MAX_BATCH_MESSAGES) {',
  'if (false) {',
  /twenty-one messages are refused/i,
);

runMutation(
  'only the first tool call in a batch is metered again',
  join('dist', 'worker.js'),
  "const toolCalls = messages.filter((m) => m.method === 'tools/call');",
  "const toolCalls = messages.filter((m, i) => i === 0 && m.method === 'tools/call');",
  /batch over the allowance is refused/i,
);

runMutation(
  'a malformed mint reaches the tool again',
  join('dist', 'mcp.js'),
  "    if (!isSolanaAddress(mint)) {\n        throw new Error(`mint is not a Solana SPL mint address: ${mint.slice(0, 64)}`);\n    }\n    const includeCurve",
  '    if (false) {\n        throw new Error("unreachable");\n    }\n    const includeCurve',
  /answer says what was wrong/i,
);

runMutation(
  'an equivalent spelling of a spent payment evades the replay key',
  join('dist', 'worker.js'),
  'const canonical = canonicalJson(payload);',
  'const canonical = raw;',
  /equivalent spelling is refused/i,
);

console.log('');
if (failures > 0) {
  console.log(`${failures} mutation(s) escaped the real test`);
  process.exit(1);
}
console.log('the real test catches every mutation that was tried');
