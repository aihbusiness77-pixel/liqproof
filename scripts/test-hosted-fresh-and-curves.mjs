// test-hosted-fresh-and-curves.mjs - the hosted server must honour the
// fresh switch, and must say when there is no published curve.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D12, found on 2026-12-09: the hosted server built a
// FRESH receipt while the committed dataset row and the committed receipt
// beside it said something else, so the two hosted tools disagreed with
// each other for the same mint at the same moment.
//
// The fix made the PUBLISHED receipt the default and `?fresh=1` the opt-in.
//
// MEASURED GAP, found in the 2026-12-10 audit: the existing test checked
// that `wantsFresh()` RECOGNISES the switch - a pure function that parses
// a query string. It never checked that the switch actually BYPASSES the
// published receipt. A server could recognise `?fresh=1` and then serve
// the published receipt anyway, and the test would have been green.
//
// So this test drives the REAL request handler and checks the BEHAVIOUR:
//
//   • without the switch, the answer is the published receipt, labelled as
//     such;
//   • with the switch, the published receipt is BYPASSED - the server goes
//     to the chain, and if the chain cannot answer, the answer says so
//     instead of silently handing back the published one;
//   • a mint with no published curve answers `NO_PUBLISHED_CURVE` and says
//     that is not a statement about the pool's history;
//   • every hosted answer carries a measurement date that parses.
//
// The test is offline: the only socket it opens is on 127.0.0.1, and the
// "chain" it points at is a loopback server that answers nothing, so a
// live build fails in a controlled way.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRequest, wantsFresh } from '../dist/worker.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// A mint that is in every published surface.
const MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';
// A syntactically valid mint that is in NO published surface.
const UNKNOWN_MINT = '11111111111111111111111111111111';

console.log('\nHOSTED FRESH SWITCH AND PUBLISHED CURVES');
console.log('-'.repeat(68));

// ── the loopback server ─────────────────────────────────────────────────────
//
// It serves the committed published artefacts. Any other path - which is
// what the live chain read would be - answers 404, so a live build fails
// in a controlled, fast way.

/**
 * The hits are counted SEPARATELY, because they mean different things.
 *
 *   receiptFileHits - the committed RECEIPT files. These are what the
 *                     default answer is served from, and what `?fresh=1`
 *                     must NOT use.
 *   datasetHits     - the committed DATASET row, the verified cohort and
 *                     the curves. The fresh path MAY consult these: it
 *                     looks them up so that it has a FALLBACK to serve if
 *                     the chain cannot answer, and so that a reader is
 *                     given the published measurement rather than an error.
 *                     That fallback is labelled `published-dataset`, never
 *                     `published-receipt`.
 */
let receiptFileHits = 0;
let datasetHits = 0;

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const path = decodeURIComponent(url.pathname);
  // The facilitator stub: it says every payment is valid. The point of the
  // replay test is that the SERVER remembers what it already spent, not
  // that the facilitator does.
  if (path === '/facilitator/verify') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ isValid: true }));
    return;
  }
  const send = (file, type) => {
    if (!existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': type });
    res.end(readFileSync(file));
  };
  if (path.startsWith('/data/receipts/')) {
    receiptFileHits++;
    send(join(ROOT, 'data', 'receipts', path.slice('/data/receipts/'.length)), 'application/json');
    return;
  }
  if (path === '/out/dataset.csv') {
    datasetHits++;
    send(join(ROOT, 'out', 'dataset.csv'), 'text/csv');
    return;
  }
  if (path.startsWith('/out/')) {
    // A receipt file beside the dataset.
    receiptFileHits++;
    send(join(ROOT, 'out', path.slice('/out/'.length)), 'application/json');
    return;
  }
  if (path === '/data/timelines.json') {
    datasetHits++;
    send(join(ROOT, 'data', 'timelines.json'), 'application/json');
    return;
  }
  if (path === '/data/verified-impersonators.json') {
    datasetHits++;
    send(join(ROOT, 'data', 'verified-impersonators.json'), 'application/json');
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
  LIQPROOF_TIMELINES_URL: `${base}/data/timelines.json`,
  X402_FREE_TIER: '100',
};

try {
  // ── the switch is recognised ──────────────────────────────────────────────

  console.log('');
  console.log('THE SWITCH IS RECOGNISED');
  console.log('-'.repeat(68));

  check('?fresh=1 is recognised', wantsFresh(new URL('http://x/receipt/m?fresh=1')) === true);
  check('?fresh=true is recognised', wantsFresh(new URL('http://x/receipt/m?fresh=true')) === true);
  check('?fresh=yes is recognised', wantsFresh(new URL('http://x/receipt/m?fresh=yes')) === true);
  check('no switch means the published receipt', wantsFresh(new URL('http://x/receipt/m')) === false);
  check(
    'an unrelated query parameter does not ask for a fresh build',
    wantsFresh(new URL('http://x/receipt/m?format=md')) === false,
  );

  // ── the default is the published receipt ──────────────────────────────────

  console.log('');
  console.log('THE DEFAULT IS THE PUBLISHED RECEIPT');
  console.log('-'.repeat(68));

  const receiptHitsBefore = receiptFileHits;
  const defaultRes = await handleRequest(new Request(`${base}/receipt/${MINT}`), env);
  const defaultBody = await defaultRes.json();

  check('the request succeeds', defaultRes.status === 200, `status ${defaultRes.status}`);
  check(
    'it is served from the published receipt',
    defaultRes.headers.get('x-liqproof-receipt-origin') === 'published-receipt',
    defaultRes.headers.get('x-liqproof-receipt-origin'),
  );
  check(
    'the published receipt file was actually fetched',
    receiptFileHits > receiptHitsBefore,
    `${receiptFileHits - receiptHitsBefore} hit(s)`,
  );

  // ── `?fresh=1` BYPASSES the published receipt ─────────────────────────────

  console.log('');
  console.log('?fresh=1 BYPASSES THE PUBLISHED RECEIPT');
  console.log('-'.repeat(68));

  const receiptHitsBeforeFresh = receiptFileHits;
  const freshRes = await handleRequest(new Request(`${base}/receipt/${MINT}?fresh=1`), env);
  const freshText = await freshRes.text();
  let freshBody = {};
  try {
    freshBody = JSON.parse(freshText);
  } catch {
    freshBody = { raw: freshText.slice(0, 200) };
  }

  // THE POINT OF THE TEST: the fresh request must NOT have been answered
  // from the published receipt file. The loopback server's published paths
  // are the only source of a published receipt, so a fresh answer that
  // still carries the published origin is a server that ignored the switch.
  check(
    'the fresh request is NOT served from the published receipt file',
    freshRes.headers.get('x-liqproof-receipt-origin') !== 'published-receipt',
    `origin ${freshRes.headers.get('x-liqproof-receipt-origin')}`,
  );
  check(
    'the fresh request did not fetch the published RECEIPT FILE',
    receiptFileHits === receiptHitsBeforeFresh,
    `${receiptFileHits - receiptHitsBeforeFresh} hit(s) after the switch was thrown`,
  );
  check(
    'the fresh request did not hand back the published body',
    freshBody.verdict !== defaultBody.verdict ||
      freshBody.generatedAt !== defaultBody.generatedAt ||
      freshBody.measured_at !== defaultBody.measured_at,
    'the fresh answer is byte-identical to the published one',
  );
  check(
    'the fresh answer carries its own measurement date',
    typeof freshBody.measured_at === 'string' && Number.isFinite(Date.parse(freshBody.measured_at)),
    String(freshBody.measured_at),
  );

  // The isolate cache must not turn a later default request into a fresh
  // answer either - and the default request must still be the published
  // one after a fresh request has happened.
  const afterFresh = await handleRequest(new Request(`${base}/receipt/${MINT}`), env);
  check(
    'a default request after a fresh one is still the published receipt',
    afterFresh.headers.get('x-liqproof-receipt-origin') === 'published-receipt',
    afterFresh.headers.get('x-liqproof-receipt-origin'),
  );

  // ── a mint with no published curve ────────────────────────────────────────

  console.log('');
  console.log('A MINT WITH NO PUBLISHED CURVE');
  console.log('-'.repeat(68));

  const timelineRes = await handleRequest(
    new Request(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'liquidity_timeline', arguments: { mint: UNKNOWN_MINT } },
      }),
    }),
    env,
  );
  const timelineParsed = await timelineRes.json();
  const timelineText = timelineParsed?.result?.content?.[0]?.text ?? '';
  let timelineBody = {};
  try {
    timelineBody = JSON.parse(timelineText);
  } catch {
    timelineBody = { raw: timelineText.slice(0, 200) };
  }

  check(
    'the tool answers',
    timelineRes.status === 200,
    `status ${timelineRes.status}: ${timelineText.slice(0, 200)}`,
  );
  check(
    'it says there is no published curve',
    timelineBody.reasonCode === 'NO_PUBLISHED_CURVE',
    String(timelineBody.reasonCode),
  );
  check(
    'it says the curve is not available',
    timelineBody.timelineAvailable === false,
    String(timelineBody.timelineAvailable),
  );
  check(
    'it explains WHY',
    typeof timelineBody.reason === 'string' && timelineBody.reason.length > 20,
    String(timelineBody.reason),
  );
  check(
    'it says that is NOT a statement about the pool having no history',
    typeof timelineBody.note === 'string' &&
      timelineBody.note.includes('NOT a statement that the pool has no history'),
    String(timelineBody.note),
  );
  check(
    'it still carries a measurement date that parses',
    typeof timelineBody.measured_at === 'string' && Number.isFinite(Date.parse(timelineBody.measured_at)),
    String(timelineBody.measured_at),
  );
  check(
    'it still carries the provenance',
    typeof timelineBody.provenance?.origin === 'string' &&
      typeof timelineBody.provenance?.measuredAt === 'string' &&
      Number.isFinite(Date.parse(timelineBody.provenance.measuredAt)),
    JSON.stringify(timelineBody.provenance),
  );

  // ── every hosted answer carries a parseable date ──────────────────────────

  console.log('');
  console.log('EVERY HOSTED ANSWER CARRIES A PARSEABLE DATE');
  console.log('-'.repeat(68));

  async function callTool(name, args) {
    const r = await handleRequest(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
      env,
    );
    const parsed = await r.json();
    return { status: r.status, text: parsed?.result?.content?.[0]?.text ?? '' };
  }

  const publishedTimeline = await callTool('liquidity_timeline', { mint: MINT });
  const publishedTimelineBody = JSON.parse(publishedTimeline.text);
  check(
    'the published curve carries a parseable measuredAt',
    typeof publishedTimelineBody.measuredAt === 'string' &&
      Number.isFinite(Date.parse(publishedTimelineBody.measuredAt)),
    String(publishedTimelineBody.measuredAt),
  );
  check(
    'the published curve says where it came from',
    publishedTimelineBody.source === 'published',
    String(publishedTimelineBody.source),
  );
  check(
    'the published curve carries the history status',
    typeof publishedTimelineBody.historyStatus === 'string' &&
      publishedTimelineBody.historyStatus.length > 0,
    String(publishedTimelineBody.historyStatus),
  );
  check(
    'the published curve says where the history status came from',
    publishedTimelineBody.historyStatusSource === 'receipt' ||
      publishedTimelineBody.historyStatusSource === 'derived',
    String(publishedTimelineBody.historyStatusSource),
  );

  const verify = await callTool('verify_token', { mint: MINT });
  const verifyBody = JSON.parse(verify.text.slice(verify.text.indexOf('{')));
  check(
    'verify_token carries a parseable measured_at',
    typeof verifyBody.measured_at === 'string' && Number.isFinite(Date.parse(verifyBody.measured_at)),
    String(verifyBody.measured_at),
  );
  check(
    'verify_token carries a parseable provenance.measuredAt',
    typeof verifyBody.provenance?.measuredAt === 'string' &&
      Number.isFinite(Date.parse(verifyBody.provenance.measuredAt)),
    String(verifyBody.provenance?.measuredAt),
  );

  // ── a verified payment is spent once ─────────────────────────────────────
  //
  // MEASURED DEFECT, found by the 2026-12-12 adversarial review: x402's
  // /verify is stateless, so the same payment header bought unlimited
  // receipts. A separate env is used so the checks above are untouched.
  console.log('');
  console.log('A VERIFIED PAYMENT IS SPENT ONCE');
  console.log('-'.repeat(68));

  const paidStore = new Map();
  const paidEnv = {
    ...env,
    PAY_TO: '8oApra2ycYtmuC9DDhwX3YFti5GY21H8GndF2FnRgHhe',
    X402_FACILITATOR: `${base}/facilitator`,
    // The hosted server refuses paid requests without a DURABLE store: a
    // payment that cannot be recorded is a payment that could be replayed.
    // So the test gives it one, backed by a map.
    LIQPROOF_USAGE: {
      get: async (key) => paidStore.get(key) ?? null,
      put: async (key, value) => {
        paidStore.set(key, value);
      },
    },
  };
  const paymentHeader = Buffer.from(
    JSON.stringify({ x402Version: 2, scheme: 'exact', payload: { transaction: 'not-a-real-tx' } }),
  ).toString('base64');
  const paidRequest = () =>
    new Request(`${base}/receipt/${MINT}`, {
      headers: { 'payment-signature': paymentHeader },
    });

  const firstPaid = await handleRequest(paidRequest(), paidEnv);
  check('the first use of the payment is served', firstPaid.status === 200, `status ${firstPaid.status}`);
  check(
    'and it is labelled paid',
    firstPaid.headers.get('x-liqproof-access') === 'paid',
    firstPaid.headers.get('x-liqproof-access'),
  );

  const replay = await handleRequest(paidRequest(), paidEnv);
  const replayText = await replay.text();
  check('the SAME payment replayed is refused', replay.status === 402, `status ${replay.status}`);
  check(
    'and the reason says it was already used',
    replayText.includes('already been used'),
    replayText.slice(0, 160),
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the hosted server honours the fresh switch and dates every answer');
