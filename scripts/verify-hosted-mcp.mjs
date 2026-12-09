// verify-hosted-mcp.mjs - exercise the LIVE hosted MCP server.
//
// WHY
//
// The hosted server is what an agent actually talks to, and it is a
// different code path from the CLI: it cannot read a transaction history
// from Cloudflare's shared egress, it cannot open a store, and it has a
// 10 ms CPU budget. A tool that works locally and refuses itself on the
// host is a broken product.
//
// This script calls the live server the way a client does - initialize,
// tools/list, then one call per tool - and prints what came back, with
// the timing. It is a measurement script, not a test: the assertions
// live in the project ledger.
//
//   node scripts/verify-hosted-mcp.mjs
//
// Read-only, no key, no account, no payment.

const BASE = process.env.LIQPROOF_HOST ?? 'https://liqproof.liqproof.workers.dev';

let session = null;

async function rpc(method, params) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (session) headers['mcp-session-id'] = session;
  const started = Date.now();
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  const sid = res.headers.get('mcp-session-id');
  if (sid) session = sid;
  const text = await res.text();
  const ms = Date.now() - started;

  let body = null;
  const dataLine = text
    .split('\n')
    .find((l) => l.startsWith('data:'));
  if (dataLine) {
    try {
      body = JSON.parse(dataLine.slice(5).trim());
    } catch {
      body = null;
    }
  } else {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { status: res.status, ms, body, raw: text };
}

function summarise(result) {
  const b = result.body?.result;
  if (!b) return JSON.stringify(result.body).slice(0, 400);
  if (b.content) {
    return b.content
      .map((c) => c.text ?? '')
      .join(' ')
      .slice(0, 700);
  }
  if (b.tools) return `${b.tools.length} tools: ${b.tools.map((t) => t.name).join(', ')}`;
  return JSON.stringify(b).slice(0, 700);
}

console.log(`hosted MCP: ${BASE}`);
console.log('');

const init = await rpc('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'liqproof-hosted-check', version: '1.0.0' },
});
console.log(`initialize   ${init.status}  ${init.ms} ms`);
console.log(`  ${JSON.stringify(init.body?.result?.serverInfo ?? init.body).slice(0, 200)}`);

const list = await rpc('tools/list', {});
console.log(`tools/list   ${list.status}  ${list.ms} ms`);
console.log(`  ${summarise(list)}`);

const MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

const calls = [
  ['verify_token', { mint: MINT }],
  ['liquidity_timeline', { mint: MINT }],
  ['find_fake_liquidity', { limit: 5 }],
  ['survival_stats', {}],
];

for (const [name, args] of calls) {
  const r = await rpc('tools/call', { name, arguments: args });
  console.log('');
  console.log(`${name}  ${r.status}  ${r.ms} ms`);
  console.log(`  ${summarise(r)}`);
}
