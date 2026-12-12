// verify-hosted-live.mjs - check the DEPLOYED server against the published
// repository, right now.
//
// WHY
//
// The D11-D15 wave was found by asking the deployed server what it knows.
// The fix has to be verified against the DEPLOYED server too, because the
// deployed server is what a judge will call.
//
// Every answer is compared with the committed artefact it should match, so
// this is a check of the PRODUCT, not a smoke test.
//
//   node scripts/verify-hosted-live.mjs
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePublishedCsv } from '../dist/csv.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.LIQPROOF_BASE ?? 'https://liqproof.liqproof.workers.dev';

/**
 * The version the deployed server must report.
 *
 * Read from `package.json`, never typed. MEASURED DEFECT, 2026-12-12: this
 * file pinned '0.1.6' as a literal, so the moment 0.1.7 was deployed the
 * hosted check failed - the verifier was checking the past, not the server.
 */
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const failures = [];
function check(name, ok, detail) {
  const ms = Date.now();
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
  return ms;
}

const MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

const committedReceipt = JSON.parse(
  readFileSync(join(ROOT, 'data', 'receipts', `${MINT}.json`), 'utf8'),
);
const committedRows = parsePublishedCsv(readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8')).rows;
const committedRow = committedRows.find((r) => r.mint === MINT);
const committedTimeline = JSON.parse(
  readFileSync(join(ROOT, 'data', 'timelines.json'), 'utf8'),
).timelines[MINT];

console.log(`\nLIVE HOSTED SERVER - ${BASE}`);
console.log('-'.repeat(64));

// ── /health ──────────────────────────────────────────────────────────────────
{
  const t = Date.now();
  const res = await fetch(`${BASE}/health`);
  const body = await res.json();
  const ms = Date.now() - t;
  check(`health answers 200 (${ms} ms)`, res.status === 200, `status ${res.status}`);
  check('health says ok', body.ok === true, JSON.stringify(body).slice(0, 120));
  check(
    `health reports the new version (${body.version})`,
    body.version === VERSION,
    String(body.version),
  );
  check('health reports the free allowance', body.freeTierPerDay === 100, String(body.freeTierPerDay));
}

// ── GET /receipt/<mint> ──────────────────────────────────────────────────────
//
// The latency budget is on the WARM path.
//
// MEASURED on 2026-12-09 from the deployed Worker: the first request after
// a deploy is a cold isolate plus a fetch of a 122 KB committed receipt from
// `raw.githubusercontent` - 519-1052 ms. Every request after it is 159-251
// ms. The cold path is a fetch of an immutable artefact and is reported, not
// hidden; the budget is on the path a reader actually walks.
console.log('\nGET /receipt/<mint>');
console.log('-'.repeat(64));
let served;
{
  const coldStart = Date.now();
  const cold = await fetch(`${BASE}/receipt/${MINT}`);
  await cold.arrayBuffer();
  const coldMs = Date.now() - coldStart;

  const t = Date.now();
  const res = await fetch(`${BASE}/receipt/${MINT}`);
  const ms = Date.now() - t;
  served = await res.json();

  check(`answers 200 (${ms} ms, warm)`, res.status === 200, `status ${res.status}`);
  check(
    `it is served from the PUBLISHED receipt (${ms} ms, warm)`,
    res.headers.get('x-liqproof-receipt-origin') === 'published-receipt',
    res.headers.get('x-liqproof-receipt-origin'),
  );
  check(
    `the WARM path answers inside the 400 ms budget (${ms} ms)`,
    ms < 400,
    `${ms} ms`,
  );
  console.log(`  ..   the cold path (first request after a deploy) took ${coldMs} ms`);
  check(
    'the verdict matches the committed receipt',
    served.verdict === committedReceipt.verdict,
    `${served.verdict} vs ${committedReceipt.verdict}`,
  );
  check(
    'the advertised liquidity matches the committed receipt',
    served.claimed?.liquidityUsd === committedReceipt.claimed?.liquidityUsd,
    `${served.claimed?.liquidityUsd} vs ${committedReceipt.claimed?.liquidityUsd}`,
  );
  check(
    'the verdict matches the committed dataset row',
    served.verdict === committedRow.verdict,
    `${served.verdict} vs ${committedRow.verdict}`,
  );
  check(
    'the body carries measured_at',
    typeof served.measured_at === 'string' && served.measured_at.length > 0,
    String(served.measured_at),
  );
  check(
    'the body carries provenance.origin',
    served.provenance?.origin === 'published-receipt',
    String(served.provenance?.origin),
  );
  check(
    'the response header carries the measurement date',
    typeof res.headers.get('x-liqproof-measured-at') === 'string',
    String(res.headers.get('x-liqproof-measured-at')),
  );
}

// ── the MCP tools ────────────────────────────────────────────────────────────
console.log('\nTHE MCP TOOLS');
console.log('-'.repeat(64));

async function mcp(method, params) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text), text };
  } catch {
    // A streamable-HTTP server may answer with SSE.
    const data = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('\n');
    try {
      return { status: res.status, json: JSON.parse(data), text };
    } catch {
      return { status: res.status, json: null, text };
    }
  }
}

async function tool(name, args) {
  const r = await mcp('tools/call', { name, arguments: args });
  const content = r.json?.result?.content?.[0]?.text ?? '';
  return { status: r.status, content };
}

{
  const init = await mcp('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'verify-hosted-live', version: '1.0' },
  });
  check('initialize answers', init.status === 200, `status ${init.status}`);
  check(
    'the server reports its name and version',
    init.json?.result?.serverInfo?.name === 'liqproof' &&
      init.json?.result?.serverInfo?.version === VERSION,
    JSON.stringify(init.json?.result?.serverInfo ?? {}),
  );

  const list = await mcp('tools/list', {});
  const names = (list.json?.result?.tools ?? []).map((t) => t.name);
  check('tools/list answers with four tools', names.length === 4, names.join(', '));

  const verify = await tool('verify_token', { mint: MINT });
  const verifyBody = JSON.parse(verify.content.slice(verify.content.indexOf('{')));
  check(
    'verify_token reports the SAME verdict as the receipt route',
    verifyBody.verdict === served.verdict,
    `${verifyBody.verdict} vs ${served.verdict}`,
  );
  check(
    'verify_token reports the SAME advertised liquidity',
    verifyBody.claimed?.liquidityUsd === served.claimed?.liquidityUsd,
    `${verifyBody.claimed?.liquidityUsd} vs ${served.claimed?.liquidityUsd}`,
  );
  check(
    'verify_token carries measured_at',
    typeof verifyBody.measured_at === 'string' && verifyBody.measured_at.length > 0,
    String(verifyBody.measured_at),
  );

  const timeline = await tool('liquidity_timeline', { mint: MINT });
  const timelineBody = JSON.parse(timeline.content);
  check(
    'liquidity_timeline reports the SAME verdict as the receipt route',
    timelineBody.verdict === served.verdict,
    `${timelineBody.verdict} vs ${served.verdict}`,
  );
  check(
    'liquidity_timeline reports the SAME advertised liquidity',
    timelineBody.claimedUsd === served.claimed?.liquidityUsd,
    `${timelineBody.claimedUsd} vs ${served.claimed?.liquidityUsd}`,
  );
  check(
    'liquidity_timeline agrees with the COMMITTED timelines file',
    timelineBody.claimedUsd === committedTimeline.claimedUsd,
    `${timelineBody.claimedUsd} vs ${committedTimeline.claimedUsd}`,
  );
  check(
    'liquidity_timeline says where its curve came from',
    timelineBody.source === 'published' && typeof timelineBody.measuredAt === 'string',
    `${timelineBody.source} @ ${timelineBody.measuredAt}`,
  );

  // D11 - the two dataset-backed tools must SEE the dataset.
  const stats = await tool('survival_stats', { days: 3650 });
  const statsBody = JSON.parse(stats.content);
  check(
    `survival_stats counts every row (${statsBody.total})`,
    statsBody.total === committedRows.length,
    `expected ${committedRows.length}, got ${statsBody.total}`,
  );
  check(
    'survival_stats skips no rows',
    statsBody.malformedRowsSkipped === 0,
    `${statsBody.malformedRowsSkipped} skipped`,
  );
  check(
    'survival_stats reports a non-empty verdict breakdown',
    Object.keys(statsBody.byVerdict ?? {}).length > 0,
    JSON.stringify(statsBody.byVerdict),
  );
  check(
    'survival_stats counts the accusatory verdicts',
    (statsBody.fake ?? 0) > 0,
    `fake=${statsBody.fake}`,
  );

  const sweep = await tool('find_fake_liquidity', { limit: 25, min_claimed_usd: 0 });
  const sweepBody = JSON.parse(sweep.content);
  check(
    `find_fake_liquidity finds the accusatory rows (${sweepBody.findings.length})`,
    sweepBody.findings.length > 0,
    JSON.stringify(sweepBody).slice(0, 160),
  );
  check(
    'find_fake_liquidity skips no rows',
    sweepBody.malformedRowsSkipped === 0,
    `${sweepBody.malformedRowsSkipped} skipped`,
  );
  check(
    'find_fake_liquidity considers every row',
    sweepBody.candidatesConsidered === committedRows.length,
    `expected ${committedRows.length}, got ${sweepBody.candidatesConsidered}`,
  );
}

// ── the fresh switch ─────────────────────────────────────────────────────────
console.log('\nTHE FRESH SWITCH');
console.log('-'.repeat(64));
{
  const res = await fetch(`${BASE}/receipt/${MINT}?fresh=1`);
  const body = await res.json();
  check('?fresh=1 is accepted', res.status === 200 || res.status === 503, `status ${res.status}`);
  check(
    '?fresh=1 does not fall back to the published receipt silently',
    res.headers.get('x-liqproof-receipt-origin') !== 'published-receipt',
    res.headers.get('x-liqproof-receipt-origin'),
  );
  check(
    'the fresh answer says what it is',
    typeof body?.measured_at === 'string' || typeof body?.provenance?.origin === 'string',
    JSON.stringify(body).slice(0, 160),
  );
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the deployed server agrees with the published repository');
