// test-hosted-receipt-source.mjs - the hosted server must serve ONE answer,
// from ONE source, and say which source it was.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D12, found on 2026-12-09.
//
// The hosted server built a FRESH receipt while the committed dataset row
// and the committed receipt beside it said something else. The two hosted
// tools then disagreed with each other, for the same mint, at the same
// moment:
//
//   GET /receipt/BTNia…   ->  FAKE_LIQUIDITY   (a fresh build)
//   liquidity_timeline    ->  DRAINED          (the published curve)
//   out/dataset.csv       ->  DRAINED          (the published row)
//
// A server that answers two different verdicts for the same pool is a
// server nobody can put in a report.
//
// THE FIX
//
//   • The published receipt is the DEFAULT answer for a mint that has one.
//   • `?fresh=1` (and the MCP tool's `fresh: true`) asks the chain instead.
//   • Every served body carries `measured_at` and a `provenance.origin`.
//
// WHAT THE TEST DOES
//
// It serves the COMMITTED published artefacts from a LOCAL HTTP server (a
// loopback socket, no egress, no account) and drives the REAL Worker
// request handler against it:
//
//   • `GET /receipt/<mint>`      -> the published receipt, labelled as such
//   • `POST /mcp` verify_token   -> the same verdict
//   • `POST /mcp` liquidity_timeline -> the same verdict
//   • `GET /receipt/<mint>?fresh=1` -> still accepted, still labelled
//   • the free tier still counts a receipt once
//
// The test is offline: the only socket it opens is on 127.0.0.1.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRequest, wantsFresh } from '../dist/worker.js';
import { parsePublishedCsv } from '../dist/csv.js';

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
const committedReceipt = JSON.parse(
  readFileSync(join(ROOT, 'data', 'receipts', `${MINT}.json`), 'utf8'),
);
const committedDatasetRow = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8')
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => l.split(','))
  .find((p) => p[0]?.trim() === MINT);

console.log('\nHOSTED RECEIPT SOURCE');
console.log('-'.repeat(64));

check(
  'the mint is in the published dataset',
  Boolean(committedDatasetRow),
  MINT,
);
check(
  'the published receipt and the dataset row agree on the verdict',
  committedDatasetRow?.[2]?.trim() === committedReceipt.verdict,
  `${committedDatasetRow?.[2]} vs ${committedReceipt.verdict}`,
);

// ── a local server for the published artefacts ───────────────────────────────

// A mint whose PUBLISHED RECEIPT FILE accuses the canonical token, and whose
// DATASET ROW carries an accusation of its own.
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// receipt file was refused by the accusation gate, and the server then
// served the dataset row for the SAME mint - a row whose own identity
// evidence was missing - with the accusation back on it. The accusation came
// back through the other door.
const RESURRECT_MINT = '5J3mA9xK2qR7tV4nB8cD1fG6hJ9kL2mN5pQ8sT3vW7y';
const RESURRECT_HEADER =
  'mint,symbol,verdict,claimed_usd,deposited_usd,coverage,self_denominated_pct,price_impact,first_seen_iso,last_seen_iso,impersonates,measured_at';
const RESURRECT_ROW = [
  RESURRECT_MINT,
  'TEST',
  'DRAINED',
  '1000',
  '0',
  '0',
  '50',
  '',
  '2026-12-12T00:00:00.000Z',
  '2026-12-12T00:00:00.000Z',
  '',
  '2026-12-12T00:00:00.000Z',
].join(',');
const RESURRECT_DATASET = [RESURRECT_HEADER, RESURRECT_ROW].join('\n') + '\n';
// The receipt FILE: it accuses the canonical token, so its own gate refuses
// it.
const RESURRECT_RECEIPT = JSON.stringify({
  version: '1.0',
  generatedAt: '2026-12-12T00:00:00.000Z',
  mint: RESURRECT_MINT,
  symbol: 'TEST',
  verdict: 'FAKE_LIQUIDITY',
  headline: 'TEST — FAKE_LIQUIDITY: $1000.00 advertised, $0.00 actually deposited.',
  summary: 'a file that accuses the canonical token',
  identity: {
    onChainSymbol: 'TEST',
    canonical: { status: 'canonical', isCanonical: true, method: 'published file', confidence: 'confirmed' },
  },
  flags: ['IMPERSONATION'],
  claimed: { liquidityUsd: 1000, priceUsd: 0, sources: [] },
  real: { depositedUsd: 0, heldTokens: 0, coverage: 0, divergenceRatio: null, selfDenominatedPct: 0.5 },
  oracle: {},
  timeline: { points: [], scanned: 0, unavailable: 0, truncated: false, strategy: 'published-dataset', totalSignatures: 0 },
  pools: [],
  evidence: [],
  provenance: { origin: 'published-receipt', measuredAt: '2026-12-12T00:00:00.000Z', consulted: [], limitations: [] },
  methodology: [],
});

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
  if (path === `/data/receipts/${RESURRECT_MINT}.json`) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(RESURRECT_RECEIPT);
    return;
  }
  if (path === '/resurrect/dataset.csv') {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end(RESURRECT_DATASET);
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
  if (path === '/data/timelines.json') {
    send(join(ROOT, 'data', 'timelines.json'), 'application/json');
    return;
  }
  if (path === '/data/verified-impersonators.json') {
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
  // ── the receipt route ──────────────────────────────────────────────────────
  console.log('\nGET /receipt/<mint>');
  console.log('-'.repeat(64));

  const started = Date.now();
  const res = await handleRequest(new Request(`${base}/receipt/${MINT}`), env);
  const elapsed = Date.now() - started;
  const body = await res.json();

  check('the request succeeds', res.status === 200, `status ${res.status}`);
  check(
    'it is served from the PUBLISHED receipt, not a fresh build',
    res.headers.get('x-liqproof-receipt-origin') === 'published-receipt',
    res.headers.get('x-liqproof-receipt-origin'),
  );
  check(
    'the verdict is the published verdict',
    body.verdict === committedReceipt.verdict,
    `${body.verdict} vs ${committedReceipt.verdict}`,
  );
  check(
    'the body agrees with the published dataset row',
    body.verdict === committedDatasetRow?.[2]?.trim(),
    `${body.verdict} vs ${committedDatasetRow?.[2]}`,
  );
  check(
    'the body carries measured_at',
    typeof body.measured_at === 'string' && body.measured_at.length > 0,
    String(body.measured_at),
  );
  check(
    'the body carries provenance.origin',
    body.provenance?.origin === 'published-receipt',
    String(body.provenance?.origin),
  );
  check(
    'the body carries provenance.measuredAt',
    typeof body.provenance?.measuredAt === 'string' && body.provenance.measuredAt.length > 0,
    String(body.provenance?.measuredAt),
  );
  check(
    'the response says when it was measured',
    typeof res.headers.get('x-liqproof-measured-at') === 'string',
    String(res.headers.get('x-liqproof-measured-at')),
  );
  check(
    `it answers quickly (${elapsed} ms, budget 400 ms)`,
    elapsed < 400,
    `${elapsed} ms`,
  );

  // ── a mint in the dataset with NO receipt file ────────────────────────────
  //
  // The published set is the dataset. A row without a receipt file still has
  // a published measurement - the verdict, the claim and the deposit - and
  // the server must serve THAT rather than going to the chain and waiting
  // for a rate limiter.
  console.log('\nA DATASET ROW WITH NO RECEIPT FILE');
  console.log('-'.repeat(64));

  const rowOnlyMint = parsePublishedCsv(
    readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8'),
  ).rows.find(
    (r) =>
      r.mint &&
      !existsSync(join(ROOT, 'out', `${r.mint}.json`)) &&
      !existsSync(join(ROOT, 'data', 'receipts', `${r.mint}.json`)),
  )?.mint;

  check('found a dataset row with no published receipt file', Boolean(rowOnlyMint), String(rowOnlyMint));

  if (rowOnlyMint) {
    const rowRes = await handleRequest(new Request(`${base}/receipt/${rowOnlyMint}`), env);
    const rowText = await rowRes.text();
    let rowBody = {};
    try {
      rowBody = JSON.parse(rowText);
    } catch {
      rowBody = { raw: rowText.slice(0, 120) };
    }
    check('the request succeeds', rowRes.status === 200, `status ${rowRes.status} ${rowText.slice(0, 120)}`);
    check(
      'it is served from the PUBLISHED DATASET row',
      rowRes.headers.get('x-liqproof-receipt-origin') === 'published-dataset',
      rowRes.headers.get('x-liqproof-receipt-origin'),
    );
    check(
      'the body carries measured_at',
      typeof rowBody.measured_at === 'string' && rowBody.measured_at.length > 0,
      String(rowBody.measured_at),
    );
    check(
      'the body carries provenance.origin',
      rowBody.provenance?.origin === 'published-dataset',
      String(rowBody.provenance?.origin),
    );
  }

  // ── the MCP tools must agree with it ───────────────────────────────────────
  console.log('\nTHE MCP TOOLS AGREE WITH THE RECEIPT ROUTE');
  console.log('-'.repeat(64));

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
    const text = parsed?.result?.content?.[0]?.text ?? '';
    return { status: r.status, text };
  }

  const verify = await callTool('verify_token', { mint: MINT });
  check('verify_token succeeds', verify.status === 200, `status ${verify.status}`);
  const verifyBody = JSON.parse(verify.text.slice(verify.text.indexOf('{')));
  check(
    'verify_token reports the SAME verdict as the receipt route',
    verifyBody.verdict === body.verdict,
    `${verifyBody.verdict} vs ${body.verdict}`,
  );
  check(
    'verify_token reports the same advertised liquidity',
    verifyBody.claimed?.liquidityUsd === body.claimed?.liquidityUsd,
    `${verifyBody.claimed?.liquidityUsd} vs ${body.claimed?.liquidityUsd}`,
  );

  const timeline = await callTool('liquidity_timeline', { mint: MINT });
  const timelineBody = JSON.parse(timeline.text);
  check(
    'liquidity_timeline reports the SAME verdict as the receipt route',
    timelineBody.verdict === body.verdict,
    `${timelineBody.verdict} vs ${body.verdict}`,
  );
  check(
    'liquidity_timeline reports the same advertised liquidity',
    timelineBody.claimedUsd === body.claimed?.liquidityUsd,
    `${timelineBody.claimedUsd} vs ${body.claimed?.liquidityUsd}`,
  );
  check(
    'liquidity_timeline says where its curve came from',
    timelineBody.source === 'published' && typeof timelineBody.measuredAt === 'string',
    `${timelineBody.source} @ ${timelineBody.measuredAt}`,
  );

  // ── `?fresh=1` is honoured ─────────────────────────────────────────────────
  console.log('\nTHE FRESH SWITCH');
  console.log('-'.repeat(64));

  check('?fresh=1 is recognised', wantsFresh(new URL('http://x/receipt/m?fresh=1')) === true);
  check('?fresh=true is recognised', wantsFresh(new URL('http://x/receipt/m?fresh=true')) === true);
  check('no switch means the published receipt', wantsFresh(new URL('http://x/receipt/m')) === false);
  check(
    'an unrelated query parameter does not ask for a fresh build',
    wantsFresh(new URL('http://x/receipt/m?format=md')) === false,
  );

  // ── the free tier still counts a receipt once ─────────────────────────────
  console.log('\nTHE FREE TIER IS UNCHANGED');
  console.log('-'.repeat(64));

  const first = await handleRequest(new Request(`${base}/receipt/${MINT}`), env);
  const firstHeaders = {
    tier: first.headers.get('x-liqproof-free-tier'),
    repeat: first.headers.get('x-liqproof-free-tier-repeat'),
  };
  const second = await handleRequest(new Request(`${base}/receipt/${MINT}`), env);
  check(
    'asking for the same mint again does not consume another unit',
    second.headers.get('x-liqproof-free-tier-repeat') === 'true',
    `${firstHeaders.tier} -> ${second.headers.get('x-liqproof-free-tier')} repeat=${second.headers.get('x-liqproof-free-tier-repeat')}`,
  );

  // ── a refused receipt file cannot accuse through the dataset ──────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // receipt FILE accused the canonical token and was refused by the gate; the
  // server then served the DATASET ROW for the same mint, whose own identity
  // evidence was missing, and the accusation was back.
  console.log('\nA REFUSED RECEIPT FILE CANNOT ACCUSE THROUGH THE DATASET');
  console.log('-'.repeat(64));

  const resurrectEnv = {
    ...env,
    LIQPROOF_DATASET_URL: `${base}/resurrect/dataset.csv`,
    LIQPROOF_OUT_RECEIPTS_BASE_URL: `${base}/out`, // no receipt file here
  };
  const resurrectRes = await handleRequest(
    new Request(`${base}/receipt/${RESURRECT_MINT}`),
    resurrectEnv,
  );
  const resurrectBody = await resurrectRes.json();

  check('the request succeeds', resurrectRes.status === 200, `status ${resurrectRes.status}`);
  check(
    'the served verdict is NOT the accusation',
    resurrectBody.verdict !== 'FAKE_LIQUIDITY' && resurrectBody.verdict !== 'DRAINED',
    String(resurrectBody.verdict),
  );
  check(
    'it is the pool finding instead',
    resurrectBody.verdict === 'UNBACKED_LIQUIDITY',
    String(resurrectBody.verdict),
  );
  check(
    'and the receipt says the mint is the canonical token',
    resurrectBody.identity?.canonical?.status === 'canonical',
    JSON.stringify(resurrectBody.identity?.canonical),
  );
  check(
    'and it does not carry the impersonation flag',
    !(resurrectBody.flags ?? []).some((f) => /IMPERSONATION/.test(String(f))),
    JSON.stringify(resurrectBody.flags),
  );
  check(
    'and it says why it was downgraded',
    /downgraded/i.test(JSON.stringify(resurrectBody.provenance ?? {})),
    JSON.stringify(resurrectBody.provenance?.limitations ?? []).slice(0, 200),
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
console.log('  the hosted server serves one answer, from one source, and says so');
