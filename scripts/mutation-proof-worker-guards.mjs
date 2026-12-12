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
  return runMutationWith(name, 'test-worker-guards.mjs', relativeFile, find, replace, expected);
}

/** The same, for a behavioural test other than the worker one. */
function runMutationWith(name, testFile, relativeFile, find, replace, expected) {
  const dir = mkdtempSync(join(tmpdir(), 'liqproof-worker-mutation-'));
  try {
    cpSync(join(ROOT, 'dist'), join(dir, 'dist'), { recursive: true });
    cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'out'), { recursive: true });
    cpSync(join(ROOT, 'out', 'dataset.csv'), join(dir, 'out', 'dataset.csv'));
    // The whole `data` directory: the published tests read the receipts, the
    // timelines and the verified-impersonator list from it. A scratch tree
    // missing one of them fails for the wrong reason - a missing file, not
    // the mutation - and a proof that fails for the wrong reason is not a
    // proof.
    cpSync(join(ROOT, 'data'), join(dir, 'data'), { recursive: true });

    const path = join(dir, relativeFile);
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    // Line endings are not content. Git restores CRLF on Windows and LF on
    // Linux, and a pattern written with CRLF stops matching after a checkout
    // that writes LF - which is exactly how a proof can pass locally and
    // fail in CI. The pattern and the replacement are normalised too.
    const needle = find.replace(/\r\n/g, '\n');
    const replacement = replace.replace(/\r\n/g, '\n');
    if (!source.includes(needle)) {
      check(`${name} - the mutation applies`, false, `pattern not found in ${relativeFile}`);
      return;
    }
    writeFileSync(path, source.replace(needle, replacement), 'utf8');

    let code = 0;
    let output = '';
    try {
      output = execFileSync('node', [join(dir, 'scripts', testFile)], {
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

// ── the client identity ──────────────────────────────────────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// identity was `CF-Connecting-IP` whenever the header was present, and the
// header is written by the CALLER; failing that it was the `User-Agent`,
// which the caller ALWAYS writes. Either way, one header bought a fresh
// daily allowance.
runMutation(
  'the caller proves it is behind Cloudflare itself',
  join('dist', 'worker.js'),
  "const throughCloudflare = request.headers.has('cf-ray') || request.headers.has('cf-visitor');",
  'const throughCloudflare = true;',
  /claimed address without a Cloudflare proof buys no allowance/i,
);

runMutation(
  'the caller chooses its quota key with CF-Connecting-IP again',
  join('dist', 'worker.js'),
  'if (throughCloudflare && ip)',
  'if (ip)',
  /claimed address without a Cloudflare proof buys no allowance/i,
);

runMutation(
  'x-forwarded-for chooses the quota key again',
  join('dist', 'worker.js'),
  "const ip = request.headers.get('cf-connecting-ip');",
  "const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for');",
  /forwarded address buys no allowance/i,
);

runMutation(
  'the user agent is the client identity again',
  join('dist', 'worker.js'),
  "return 'anonymous';",
  "return 'ua-' + (request.headers.get('user-agent') ?? 'none');",
  /different user agent and address do not buy another allowance/i,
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

// ── the payment ledger fails OPEN again ──────────────────────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// spent-payment record lived in the free tier's usage store, which swallows
// every read and write failure. A storage outage therefore made every replay
// free.
runMutation(
  'the spent payment is kept in the fail-open usage store again',
  join('dist', 'worker.js'),
  'const ledger = paymentLedger(env);',
  'const ledger = { claim: async (key) => { const store = usageStore(env); if (await store.get(key)) return false; await store.set(key, "1"); return true; } };',
  /could not be recorded/i,
);

// ── the local payment finding is hidden behind the facilitator's message ─────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
// facilitator that answered `{isValid: true, message: "Payment verified"}`
// while its payee was not ours had its message shown as the answer. The
// client was told its payment was good, and the reason it was refused was
// lost.
//
// The message lives in the x402 layer, so this mutation is proved against
// the x402 test - the one that reads `result.message` directly.
runMutationWith(
  "the facilitator's 'verified' message is shown for a payment this server found wrong",
  'test-x402-verify.mjs',
  join('dist', 'x402.js'),
  '                message: localProblem\n                    ? null\n                    : ok\n                        ? null\n                        : firstString(parsed, [\'invalidMessage\', \'errorMessage\', \'message\']),',
  '                message: localProblem\n                    ? firstString(parsed, [\'invalidMessage\', \'errorMessage\', \'message\'])\n                    : ok\n                        ? null\n                        : firstString(parsed, [\'invalidMessage\', \'errorMessage\', \'message\']),',
  /verified.*NOT shown as the reason/i,
);

// ── the refused receipt file's identity evidence is not inherited ────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// accusation came back through the dataset door.
runMutationWith(
  'a refused receipt file accuses through the dataset row again',
  'test-hosted-receipt-source.mjs',
  join('dist', 'worker.js'),
  'published = await publishedFallback(mint, env, inherited);',
  'published = await publishedFallback(mint, env, null);',
  /served verdict is NOT the accusation/i,
);

// ── the hosted server falls back to isolate memory again ─────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
// hosted deployment with no durable ledger served paid requests from the
// isolate's memory, so an isolate recycled between the payment and the
// replay handed the same payment out again, for free.
runMutation(
  'the hosted server falls back to isolate memory for the payment record again',
  join('dist', 'worker.js'),
  '    if (isHosted(env)) {\n        throw new Error(',
  '    if (false) {\n        throw new Error(',
  /could not be recorded/i,
);

// ── the deadline stops cancelling the work it gives up on ────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
// timed-out request left its facilitator call running behind it.
runMutation(
  'the deadline no longer cancels the work it gives up on',
  join('dist', 'worker.js'),
  'controller?.abort();',
  '/* the losing work is left running */',
  /work it gave up on is cancelled/i,
);

// ── the local server's two decisions ─────────────────────────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// local server identified its callers by the `User-Agent` header, and kept
// the spent-payment record in the free tier's fail-open usage store.
runMutationWith(
  'the local server identifies its callers by the user agent again',
  'test-local-server.mjs',
  join('dist', 'serve.js'),
  "value: req.socket.remoteAddress ?? 'unknown',",
  "value: req.headers['user-agent'] ?? 'unknown',",
  /the request carries the peer address/i,
);

runMutationWith(
  'the local server keeps the spent payment in the fail-open usage store again',
  'test-local-server.mjs',
  join('dist', 'serve.js'),
  'PAYMENT_LEDGER: new DiskPaymentLedger(new DiskCache(PAYMENT_TTL_MS, cacheDir)),',
  "PAYMENT_LEDGER: { claim: async (key) => { const store = new DiskUsageStore(new DiskCache(PAYMENT_TTL_MS, cacheDir)); return !(await store.get(key)); } },",
  /second use of the SAME payment is refused|STILL spent after a restart/i,
);

console.log('');
if (failures > 0) {
  console.log(`${failures} mutation(s) escaped the real test`);
  process.exit(1);
}
console.log('the real test catches every mutation that was tried');
