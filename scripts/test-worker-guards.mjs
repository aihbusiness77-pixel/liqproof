// test-worker-guards.mjs - the hosted server's request-cost and replay
// guards are driven as behaviour.
//
// WHY
//
// MEASURED DEFECTS, found by the 2026-12-12 adversarial review:
//
//   1. `x-forwarded-for` was trusted as a client identity, so a caller could
//      choose a fresh daily allowance by changing one header.
//   2. an MCP batch was charged for only its FIRST tool call, even though
//      every tool call consumes the free allowance.
//   3. an MCP batch had no size limit, so one request could carry thousands
//      of calls.
//   4. the same verified x402 payment could be replayed by spelling its
//      header differently (base64 versus raw JSON, whitespace, key order).
//
// This test drives the REAL Worker handler. The only socket it opens is on
// 127.0.0.1, and the facilitator is a local stub.
//
//   node scripts/test-worker-guards.mjs
//
// Read-only, offline, loopback only.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRequest } from '../dist/worker.js';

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

/** An in-memory usage store whose contents the test can inspect. */
class RecordingStore {
  constructor() {
    this.values = new Map();
  }
  async get(key) {
    return this.values.get(key);
  }
  async set(key, value) {
    this.values.set(key, value);
  }
}

const MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';
const PAY_TO = '8oApra2ycYtmuC9DDhwX3YFti5GY21H8GndF2FnRgHhe';

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const path = decodeURIComponent(url.pathname);
  const send = (file, type) => {
    if (!existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': type });
    res.end(readFileSync(file));
  };
  if (path === '/facilitator/verify') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ isValid: true }));
    return;
  }
  if (path === '/out/dataset.csv') {
    send(join(ROOT, 'out', 'dataset.csv'), 'text/csv');
    return;
  }
  if (path.startsWith('/data/receipts/')) {
    send(join(ROOT, 'data', 'receipts', path.slice('/data/receipts/'.length)), 'application/json');
    return;
  }
  if (path.startsWith('/out/')) {
    send(join(ROOT, 'out', path.slice('/out/'.length)), 'application/json');
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const env = {
  LIQPROOF_HOSTED: 'true',
  LIQPROOF_RECEIPTS_BASE_URL: `${base}/data/receipts`,
  LIQPROOF_OUT_RECEIPTS_BASE_URL: `${base}/out`,
  LIQPROOF_DATASET_URL: `${base}/out/dataset.csv`,
  X402_FREE_TIER: '100',
};

function toolCall(id, name, args = {}) {
  return {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  };
}

async function mcp(messages, { env: requestEnv = env, headers = {} } = {}) {
  return handleRequest(
    new Request(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(messages),
    }),
    requestEnv,
  );
}

try {
  // ── the caller cannot choose its quota key ────────────────────────────────
  console.log('');
  console.log('A CALLER CANNOT CHOOSE ITS DAILY ALLOWANCE');
  console.log('-'.repeat(68));

  {
    const store = new RecordingStore();
    const quotaEnv = {
      ...env,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };
    const common = { 'user-agent': 'liqproof-quota-test' };

    const first = await mcp([toolCall(1, 'survival_stats')], {
      env: quotaEnv,
      headers: { ...common, 'x-forwarded-for': '198.51.100.1' },
    });
    check('the first tool call is served', first.status === 200, `status ${first.status}`);

    const second = await mcp([toolCall(2, 'find_fake_liquidity')], {
      env: quotaEnv,
      headers: { ...common, 'x-forwarded-for': '203.0.113.9' },
    });
    check(
      'changing x-forwarded-for does not buy another allowance',
      second.status === 402,
      `status ${second.status}`,
    );
    const freeKeys = [...store.values.keys()].filter((key) => key.startsWith('x402:free:'));
    check('the two requests shared one allowance record', freeKeys.length === 1, freeKeys.join(', '));
  }

  // ── every tool call in a batch costs one unit ────────────────────────────
  console.log('');
  console.log('EVERY TOOL CALL IN A BATCH COSTS ONE UNIT');
  console.log('-'.repeat(68));

  {
    const store = new RecordingStore();
    const quotaEnv = {
      ...env,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };
    const response = await mcp(
      [toolCall(1, 'survival_stats'), toolCall(2, 'find_fake_liquidity')],
      { env: quotaEnv, headers: { 'user-agent': 'liqproof-batch-meter-test' } },
    );
    check('a batch over the allowance is refused', response.status === 402, `status ${response.status}`);
    const text = await response.text();
    check('and no tool result is served', !text.includes('survival_stats'), text.slice(0, 160));

    const freeRecord = [...store.values.entries()].find(([key]) => key.startsWith('x402:free:'));
    const allowance = freeRecord ? JSON.parse(freeRecord[1]) : null;
    check(
      'the refused batch consumed no allowance',
      allowance?.n === 0 && Array.isArray(allowance?.r) && allowance.r.length === 0,
      JSON.stringify(allowance),
    );
  }

  // ── a batch is bounded ────────────────────────────────────────────────────
  console.log('');
  console.log('A BATCH IS BOUNDED');
  console.log('-'.repeat(68));

  {
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i,
      method: 'initialize',
      params: {},
    }));
    const accepted = await mcp(twenty);
    check('twenty messages are accepted', accepted.status === 200, `status ${accepted.status}`);

    const twentyOne = [...twenty, { jsonrpc: '2.0', id: 20, method: 'initialize', params: {} }];
    const refused = await mcp(twentyOne);
    const body = await refused.json();
    check('twenty-one messages are refused', refused.status === 400, `status ${refused.status}`);
    check(
      'and the refusal says what the limit is',
      typeof body?.error?.message === 'string' && body.error.message.includes('limit is 20'),
      JSON.stringify(body?.error),
    );
  }

  // ── a mint is a mint ──────────────────────────────────────────────────────
  console.log('');
  console.log('A MINT IS A MINT');
  console.log('-'.repeat(68));

  {
    const response = await mcp([toolCall(1, 'verify_token', { mint: '../../not-a-mint' })]);
    const body = await response.json();
    const text = body?.result?.content?.[0]?.text ?? '';
    check('the malformed mint is rejected', body?.result?.isError === true, JSON.stringify(body));
    check(
      'and the answer says what was wrong',
      text.includes('not a Solana SPL mint address'),
      text.slice(0, 160),
    );
  }

  // ── one verified payment is spent once ────────────────────────────────────
  console.log('');
  console.log('ONE VERIFIED PAYMENT IS SPENT ONCE');
  console.log('-'.repeat(68));

  {
    const store = new RecordingStore();
    const paidEnv = {
      ...env,
      PAY_TO,
      X402_FACILITATOR: `${base}/facilitator`,
      USAGE_STORE: store,
    };
    const payload = {
      x402Version: 2,
      scheme: 'exact',
      payload: { transaction: 'not-a-real-tx', signature: 'not-a-real-signature' },
    };
    const firstHeader = Buffer.from(JSON.stringify(payload)).toString('base64');
    // The same parsed payment, spelled differently: raw JSON, whitespace and
    // object keys in another order. It must not evade the spent-payment key.
    const equivalentHeader = JSON.stringify({
      payload: { signature: 'not-a-real-signature', transaction: 'not-a-real-tx' },
      scheme: 'exact',
      x402Version: 2,
    });

    const paidRequest = (header) =>
      handleRequest(
        new Request(`${base}/receipt/${MINT}`, {
          headers: { 'payment-signature': header },
        }),
        paidEnv,
      );

    const first = await paidRequest(firstHeader);
    check('the first use is served', first.status === 200, `status ${first.status}`);
    check(
      'and it is labelled paid',
      first.headers.get('x-liqproof-access') === 'paid',
      first.headers.get('x-liqproof-access'),
    );

    const replay = await paidRequest(equivalentHeader);
    const replayText = await replay.text();
    check('the equivalent spelling is refused', replay.status === 402, `status ${replay.status}`);
    check(
      'and the reason says it was already used',
      replayText.includes('already been used'),
      replayText.slice(0, 160),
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
