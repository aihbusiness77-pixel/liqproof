// test-rpc-guards.mjs - the RPC pool's own guards, driven as behaviour.
//
// WHY
//
// The 2026-12-12 adversarial review found two defects that no test covered:
//
//   1. `batch()` could spin forever. When a chunk asked for more calls of a
//      method than the whole window allows, no slot could ever be taken, the
//      stamp list stayed empty, and the wait computed from `stamps[0]` was
//      NaN - false for every comparison, 0 for setTimeout. A 0 ms busy loop.
//   2. the HTTP timeout was stored and never applied: `fetch` was called with
//      no signal, so a server that never answers hangs the caller forever.
//
// Both are invisible in a happy-path test, so this test uses the two
// adversarial servers: one that answers instantly, and one that never does.
//
//   node scripts/test-rpc-guards.mjs
//
// Network: loopback only. Read-only.

import { createServer } from 'node:http';
import { RpcPool } from '../dist/rpc.js';

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

const server = createServer((req, res) => {
  if (req.url === '/hang') {
    // Accept the connection and never answer. The pool's timeout must be
    // what ends this, not the test.
    return;
  }
  let body = '';
  req.on('data', (c) => {
    body += c;
  });
  req.on('end', () => {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const out = arr.map((m) => ({ jsonrpc: '2.0', id: m.id, result: 'ok' }));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(parsed) ? out : out[0]));
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

/** A promise that rejects after `ms`. */
const deadline = (ms) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms));

console.log('');
console.log('THE RPC POOL CANNOT HANG AND CANNOT WAIT FOREVER');
console.log('-'.repeat(68));

try {
  // ── 1: a chunk larger than the window does not spin ──────────────────────
  {
    const pool = new RpcPool({
      endpoints: [`http://127.0.0.1:${port}/ok`],
      batchSize: 20,
      windowMs: 60_000,
      maxWaitMs: 300,
      maxRetries: 0,
    });
    const calls = [];
    for (let i = 0; i < 10; i++) {
      calls.push({ method: 'getTransaction', params: [`sig${i}`, { maxSupportedTransactionVersion: 0 }] });
    }
    let settled = false;
    try {
      await Promise.race([pool.batch(calls).then(() => (settled = true)), deadline(3_000)]);
    } catch (e) {
      settled = false;
      console.log(`       ${e.message}`);
    }
    check('a chunk bigger than the rate window settles instead of spinning', settled);
  }

  // ── 2: the HTTP timeout is applied ───────────────────────────────────────
  {
    const pool = new RpcPool({
      endpoints: [`http://127.0.0.1:${port}/hang`],
      batchSize: 20,
      timeoutMs: 250,
      maxRetries: 0,
      maxWaitMs: 100,
    });
    const started = Date.now();
    let settled = false;
    try {
      await Promise.race([
        pool.batch([{ method: 'getSlot', params: [] }]).then(() => (settled = true)),
        deadline(4_000),
      ]);
    } catch (e) {
      settled = false;
      console.log(`       ${e.message}`);
    }
    const elapsed = Date.now() - started;
    check(
      `a server that never answers is cut off by the timeout (settled=${settled}, ${elapsed} ms)`,
      settled && elapsed < 3_000,
    );
  }
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
