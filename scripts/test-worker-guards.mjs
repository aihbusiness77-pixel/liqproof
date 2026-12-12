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
import { handleRequest, REQUEST_PEER, withDeadline, BuildTimeoutError } from '../dist/worker.js';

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

/**
 * A KV namespace the test can inspect - and one that can be made to FAIL.
 *
 * The spent-payment record lives in KV on the hosted server, and the record
 * has to be written for a payment to count as spent. A KV that cannot answer
 * must refuse the payment, not wave it through.
 */
class RecordingKv {
  constructor({ broken = false } = {}) {
    this.values = new Map();
    this.broken = broken;
  }
  async get(key) {
    if (this.broken) throw new Error('kv is down');
    return this.values.has(key) ? this.values.get(key) : null;
  }
  async put(key, value) {
    if (this.broken) throw new Error('kv is down');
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
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      let answer = { isValid: true };
      try {
        const parsed = JSON.parse(body);
        // A payment whose payload says "mismatch" is answered by a
        // facilitator that says it is valid AND verified - while its payee
        // is not ours.
        if (JSON.stringify(parsed?.paymentPayload ?? {}).includes('mismatch')) {
          answer = {
            isValid: true,
            amount: '250000',
            payTo: '11111111111111111111111111111111',
            message: 'Payment verified',
          };
        }
      } catch {
        // A body that is not JSON is answered by the plain "valid" answer.
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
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
    const kv = new RecordingKv();
    const paidEnv = {
      ...env,
      PAY_TO,
      X402_FACILITATOR: `${base}/facilitator`,
      USAGE_STORE: store,
      // The spent-payment record lives in KV on the hosted server.
      LIQPROOF_USAGE: kv,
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

    const paidRequest = (header, requestEnv = paidEnv) =>
      handleRequest(
        new Request(`${base}/receipt/${MINT}`, {
          headers: { 'payment-signature': header },
        }),
        requestEnv,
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
    check(
      'and the record was written to the payment ledger',
      [...kv.values.keys()].some((key) => key.startsWith('paid:')),
      [...kv.values.keys()].join(', '),
    );
  }

  // ── a payment that cannot be recorded is refused ──────────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // spent-payment record lived in the free tier's usage store, which
  // swallows every read and write failure on purpose. A KV outage therefore
  // turned "this payment was already spent" into "this payment was never
  // spent", and every replay after it was free.
  console.log('');
  console.log('A PAYMENT THAT CANNOT BE RECORDED IS REFUSED');
  console.log('-'.repeat(68));

  {
    const brokenKv = new RecordingKv({ broken: true });
    const brokenEnv = {
      ...env,
      PAY_TO,
      X402_FACILITATOR: `${base}/facilitator`,
      USAGE_STORE: new RecordingStore(),
      LIQPROOF_USAGE: brokenKv,
    };
    const payload = {
      x402Version: 2,
      scheme: 'exact',
      payload: { transaction: 'tx-kv-down', signature: 'sig-kv-down' },
    };
    const header = Buffer.from(JSON.stringify(payload)).toString('base64');

    const response = await handleRequest(
      new Request(`${base}/receipt/${MINT}`, { headers: { 'payment-signature': header } }),
      brokenEnv,
    );
    const text = await response.text();
    check('the receipt is NOT served', response.status !== 200, `status ${response.status}`);
    check(
      'and the answer says the payment could not be recorded',
      text.includes('could not be recorded'),
      text.slice(0, 200),
    );
    check(
      'and it says the payment was not charged',
      /not charged/i.test(text),
      text.slice(0, 200),
    );

    // The refused attempt did not spend the payment: the same payment is
    // still good once the ledger works again.
    const workingEnv = { ...brokenEnv, LIQPROOF_USAGE: new RecordingKv() };
    const retry = await handleRequest(
      new Request(`${base}/receipt/${MINT}`, { headers: { 'payment-signature': header } }),
      workingEnv,
    );
    check('the same payment still works when the ledger is healthy', retry.status === 200, `status ${retry.status}`);
  }

  // ── a hosted server with no durable ledger serves no paid request ──────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // hosted path fell back to the isolate's memory when no KV was attached,
  // so an isolate recycled between the payment and the replay handed the
  // same payment out again, for free, as many times as the attacker liked.
  //
  // A deployment that cannot keep the record cannot promise that a payment
  // is spent once, so it does not serve paid requests at all.
  console.log('');
  console.log('A HOSTED SERVER WITH NO DURABLE LEDGER SERVES NO PAID REQUEST');
  console.log('-'.repeat(68));

  {
    const noLedgerEnv = {
      ...env,
      PAY_TO,
      X402_FACILITATOR: `${base}/facilitator`,
      X402_FREE_TIER: '0',
      USAGE_STORE: new RecordingStore(),
      // No LIQPROOF_USAGE and no PAYMENT_LEDGER: the hosted server has
      // nowhere durable to keep the record.
    };
    const payload = {
      x402Version: 2,
      scheme: 'exact',
      payload: { transaction: 'tx-no-ledger', signature: 'sig-no-ledger' },
    };
    const header = Buffer.from(JSON.stringify(payload)).toString('base64');

    const response = await handleRequest(
      new Request(`${base}/receipt/${MINT}`, { headers: { 'payment-signature': header } }),
      noLedgerEnv,
    );
    const text = await response.text();
    check('the receipt is NOT served', response.status !== 200, `status ${response.status}`);
    check(
      'and the answer says the payment could not be recorded',
      text.includes('could not be recorded'),
      text.slice(0, 220),
    );
    check(
      'and it says the payment was not charged',
      /not charged/i.test(text),
      text.slice(0, 220),
    );
  }

  // ── a caller cannot choose its client identity ────────────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // identity was `CF-Connecting-IP` (which a caller can write when the
  // server is not behind Cloudflare) and, failing that, the `User-Agent`
  // header - which a caller ALWAYS writes.
  console.log('');
  console.log('A CALLER CANNOT CHOOSE ITS CLIENT IDENTITY');
  console.log('-'.repeat(68));

  {
    const store = new RecordingStore();
    // NOT hosted: this deployment is not behind Cloudflare, so no address
    // header is trustworthy.
    const localEnv = {
      ...env,
      LIQPROOF_HOSTED: undefined,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };

    const first = await mcp([toolCall(1, 'survival_stats')], {
      env: localEnv,
      headers: {
        'user-agent': 'liqproof-identity-a',
        'cf-connecting-ip': '198.51.100.1',
      },
    });
    check('the first tool call is served', first.status === 200, `status ${first.status}`);

    // The SAME cheap tool both times would be a REPEAT of the same unit
    // (the allowance is counted per tool-and-mint, not per request), so the
    // second call uses another tool - one that fails fast and offline, so
    // this test never depends on the network.
    const second = await mcp([toolCall(2, 'verify_token', { mint: 'not-a-mint' })], {
      env: localEnv,
      headers: {
        'user-agent': 'liqproof-identity-b',
        'cf-connecting-ip': '203.0.113.9',
      },
    });
    check(
      'a different user agent and address do not buy another allowance',
      second.status === 402,
      `status ${second.status}`,
    );
    const freeKeys = [...store.values.keys()].filter((key) => key.startsWith('x402:free:'));
    check('the two requests shared one allowance record', freeKeys.length === 1, freeKeys.join(', '));
  }

  // ── a hosted caller cannot choose its address either ──────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // identity was `CF-Connecting-IP` whenever the header was present, and the
  // header is written by the CALLER. A caller could write any address it
  // liked and buy itself a fresh daily allowance.
  //
  // The address is only believed when the request carries a CLOUDFLARE
  // PROOF - `cf-ray` or `cf-visitor`, which only the edge adds. Without that
  // proof every such caller shares ONE allowance (`hosted-unknown`), which
  // is the strict direction: too small an allowance, never too large.
  console.log('');
  console.log('A HOSTED CALLER CANNOT CHOOSE ITS ADDRESS');
  console.log('-'.repeat(68));

  {
    const store = new RecordingStore();
    const quotaEnv = {
      ...env,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };

    // No Cloudflare proof: the caller's own `cf-connecting-ip` is not
    // evidence of anything.
    const first = await mcp([toolCall(1, 'survival_stats')], {
      env: quotaEnv,
      headers: { 'cf-connecting-ip': '198.51.100.1' },
    });
    check('the first tool call is served', first.status === 200, `status ${first.status}`);

    const second = await mcp([toolCall(2, 'verify_token', { mint: 'not-a-mint' })], {
      env: quotaEnv,
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    check(
      'a claimed address without a Cloudflare proof buys no allowance',
      second.status === 402,
      `status ${second.status}`,
    );
    const freeKeys = [...store.values.keys()].filter((key) => key.startsWith('x402:free:'));
    check('the two requests shared one allowance record', freeKeys.length === 1, freeKeys.join(', '));
    check(
      'and that record is the shared unknown caller',
      freeKeys.length === 1 && freeKeys[0].includes('hosted-unknown'),
      freeKeys.join(', '),
    );
  }

  {
    // A Cloudflare proof, but no address: the edge did not send one, so the
    // caller still shares the unknown allowance - and `x-forwarded-for`,
    // which the caller writes, is not consulted either.
    const store = new RecordingStore();
    const quotaEnv = {
      ...env,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };

    const first = await mcp([toolCall(1, 'survival_stats')], {
      env: quotaEnv,
      headers: { 'cf-ray': '8f0c2a1b3d4e5f60', 'x-forwarded-for': '198.51.100.1' },
    });
    check('the first tool call is served', first.status === 200, `status ${first.status}`);

    const second = await mcp([toolCall(2, 'verify_token', { mint: 'not-a-mint' })], {
      env: quotaEnv,
      headers: { 'cf-ray': '9a1b2c3d4e5f6071', 'x-forwarded-for': '203.0.113.9' },
    });
    check(
      'a forwarded address buys no allowance',
      second.status === 402,
      `status ${second.status}`,
    );
    const freeKeys = [...store.values.keys()].filter((key) => key.startsWith('x402:free:'));
    check('the two requests shared one allowance record', freeKeys.length === 1, freeKeys.join(', '));
    check(
      'and that record is the shared unknown caller',
      freeKeys.length === 1 && freeKeys[0].includes('hosted-unknown'),
      freeKeys.join(', '),
    );
  }

  // ── the local server's peer address IS the identity ───────────────────────
  {
    const store = new RecordingStore();
    const localEnv = {
      ...env,
      LIQPROOF_HOSTED: undefined,
      PAY_TO,
      X402_FREE_TIER: '1',
      USAGE_STORE: store,
    };
    const from = (peer) => {
      const request = new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([toolCall(1, 'survival_stats')]),
      });
      Object.defineProperty(request, REQUEST_PEER, { value: peer, enumerable: false });
      return handleRequest(request, localEnv);
    };
    await from('10.0.0.1');
    await from('10.0.0.2');
    const freeKeys = [...store.values.keys()].filter((key) => key.startsWith('x402:free:'));
    check(
      'two peers have two allowances',
      freeKeys.length === 2,
      freeKeys.join(', '),
    );
    check(
      'and the peer address is what the key says',
      freeKeys.some((key) => key.includes('10.0.0.1')) && freeKeys.some((key) => key.includes('10.0.0.2')),
      freeKeys.join(', '),
    );
  }

  // ── the deadline CANCELS the work it gives up on ───────────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // payment check raced a 20-second deadline against a facilitator request
  // that was never aborted, so every timed-out request left a facilitator
  // call running behind it - the upstream kept working for a client that
  // had already gone away.
  console.log('');
  console.log('THE DEADLINE CANCELS THE WORK IT GIVES UP ON');
  console.log('-'.repeat(68));

  {
    const controller = new AbortController();
    let aborted = false;
    const hanging = new Promise((_resolve) => {
      controller.signal.addEventListener('abort', () => {
        aborted = true;
      });
    });

    let timedOut = false;
    let error = null;
    try {
      await withDeadline(hanging, 50, 'the work took too long', controller);
    } catch (err) {
      error = err;
      timedOut = err instanceof BuildTimeoutError;
    }
    check('a deadline that passes refuses the answer', timedOut, String(error));
    check('and the work it gave up on is cancelled', aborted === true);
  }

  {
    // Without a controller the deadline still refuses the answer - and the
    // losing promise must not become an unhandled rejection.
    let unhandled = false;
    const onUnhandled = () => {
      unhandled = true;
    };
    process.on('unhandledRejection', onUnhandled);
    const late = new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error('the late failure')), 25);
    });
    let timedOut = false;
    try {
      await withDeadline(late, 10, 'the work took too long');
    } catch (err) {
      timedOut = err instanceof BuildTimeoutError;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
    process.off('unhandledRejection', onUnhandled);
    check('a deadline without a controller still refuses the answer', timedOut);
    check('and the late failure does not crash the isolate', unhandled === false);
  }

  // ── a local payment problem is not reported as "verified" ──────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
  // facilitator that answered `{isValid: true, message: "Payment verified"}`
  // while its payee was not ours had its message shown to the client as the
  // reason the payment was refused.
  console.log('');
  console.log('A LOCAL PAYMENT PROBLEM IS NOT REPORTED AS VERIFIED');
  console.log('-'.repeat(68));

  {
    const mismatchEnv = {
      ...env,
      PAY_TO,
      X402_FACILITATOR: `${base}/facilitator`,
      X402_FREE_TIER: '0',
      USAGE_STORE: new RecordingStore(),
      LIQPROOF_USAGE: new RecordingKv(),
    };
    const payload = {
      x402Version: 2,
      scheme: 'exact',
      payload: { transaction: 'tx-mismatch', signature: 'sig-mismatch' },
    };
    const header = Buffer.from(JSON.stringify(payload)).toString('base64');
    const response = await handleRequest(
      new Request(`${base}/receipt/${MINT}`, { headers: { 'payment-signature': header } }),
      mismatchEnv,
    );
    const text = await response.text();
    check('the payment is refused', response.status === 402, `status ${response.status}`);
    check(
      'and the reason is the payee this server found',
      /not the required/.test(text),
      text.slice(0, 220),
    );
    check(
      'and the facilitator\'s "verified" message is NOT what the client is told',
      !/Payment verified/.test(text),
      text.slice(0, 220),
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
