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
    // Every request body is recorded, so the test can prove what the pool
    // actually SENT - not what it meant to send.
    sent.push(...arr.map((m) => m.method));
    requests.push(arr.map((m) => m.method));
    // `/tight` teaches the pool a smaller window for the method, the way a
    // real server does with its own rate-limit header.
    const headers = { 'content-type': 'application/json' };
    if (req.url === '/tight') headers['x-ratelimit-method-limit'] = '2';
    const out = arr.map((m) => ({ jsonrpc: '2.0', id: m.id, result: 'ok' }));
    res.writeHead(200, headers);
    res.end(JSON.stringify(Array.isArray(parsed) ? out : out[0]));
  });
});

/** Every method the server was actually asked to run. */
const sent = [];
/** Every REQUEST the server received, with the methods it carried. */
const requests = [];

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
  // ── 3: the pool never sends more calls than it reserved ───────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // reservation was CLAMPED to the limit while the chunk was sent whole, so
  // the limiter measured 9 calls while 10 went out. The server's 429 caught
  // it; the limiter did not.
  {
    sent.length = 0;
    const pool = new RpcPool({
      endpoints: [`http://127.0.0.1:${port}/ok`],
      batchSize: 20,
      windowMs: 60_000,
      maxWaitMs: 300,
      maxRetries: 0,
    });
    const calls = [];
    for (let i = 0; i < 12; i++) {
      calls.push({ method: 'getTransaction', params: [`sig${i}`, { maxSupportedTransactionVersion: 0 }] });
    }
    const results = await pool.batch(calls);
    check('every call has an answer', results.length === calls.length, `${results.length}`);
    check(
      'the calls that went out never exceed the window',
      sent.length <= 9,
      `${sent.length} calls sent in one window`,
    );
    check(
      'the calls that did not go out are reported, not dropped',
      results.every((r) => r && (r.value !== undefined || typeof r.error === 'string')),
      JSON.stringify(results.map((r) => r?.error ?? 'ok')).slice(0, 200),
    );
  }

  // ── 3b: a server's own smaller window is respected ────────────────────────
  //
  // The endpoint says it allows 2 calls of the method per window. The pool
  // learns that from the response header, so the NEXT chunk has to be split
  // to fit - the chunk is split, never clamped and sent whole.
  {
    sent.length = 0;
    requests.length = 0;
    const pool = new RpcPool({
      endpoints: [`http://127.0.0.1:${port}/tight`],
      batchSize: 20,
      windowMs: 60_000,
      maxWaitMs: 300,
      maxRetries: 0,
    });
    // The first call teaches the pool the server's window (the server says
    // it allows two calls of the method per window). Every call after that
    // has to fit inside it.
    await pool.batch([{ method: 'getTransaction', params: ['sig0'] }]);
    const calls = [];
    for (let i = 0; i < 6; i++) {
      calls.push({ method: 'getTransaction', params: [`sig${i}`, { maxSupportedTransactionVersion: 0 }] });
    }
    await pool.batch(calls);
    check(
      'the pool asked for at most the window the server allows',
      sent.length <= 3,
      `${sent.length} calls sent`,
    );
    check(
      'and it did send the calls it could',
      sent.length >= 2,
      `${sent.length} calls sent`,
    );
    check(
      'and NO request carried more calls than the window allows',
      requests.slice(1).every((r) => r.length <= 2),
      JSON.stringify(requests),
    );
  }

  // ── 4: a method the limiter bans is never sent ────────────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
  // `getProgramAccounts` has a limit of zero ("banned"), the reservation was
  // clamped to zero, and the chunk went out with NOTHING reserved.
  {
    sent.length = 0;
    const pool = new RpcPool({
      endpoints: [`http://127.0.0.1:${port}/ok`],
      batchSize: 20,
      windowMs: 60_000,
      maxWaitMs: 300,
      maxRetries: 0,
    });
    const results = await pool.batch([
      { method: 'getProgramAccounts', params: ['11111111111111111111111111111111'] },
    ]);
    check('the banned method was never sent', sent.length === 0, `${sent.length} sent`);
    check(
      'and the caller is told it was not attempted',
      typeof results[0]?.error === 'string' && /not attempted/.test(results[0].error),
      JSON.stringify(results[0]),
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
