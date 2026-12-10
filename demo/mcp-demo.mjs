// LIQPROOF MCP demo transcript.
//
// Runs the real MCP server over stdio, issues the real JSON-RPC calls, and
// prints the server's real responses in a readable transcript.
//
// Nothing here is fabricated: every line is either a message the server
// printed or a field taken from the server's own JSON-RPC response.
//
//   node demo/mcp-demo.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const RAW = join(HERE, 'raw');
mkdirSync(RAW, { recursive: true });

const MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

const requests = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'demo', version: '1.0.0' },
    },
  },
  { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'verify_token',
      // MEASURED, 2026-12-10.
      //
      // `include_curve` is on, and it has to be. Without the transaction
      // history the engine cannot see that the pool was DRAINED - it can
      // only see that the money is not there now, which it reports as
      // FAKE_LIQUIDITY. With the history it reports DRAINED and names the
      // drain transaction, which is what the committed receipt says and
      // what the timeline scene in this same video shows. Two scenes of one
      // video must not give two verdicts for one mint.
      arguments: { mint: MINT, include_curve: true },
    },
  },
];

const child = spawn('node', ['dist/cli.js', 'mcp'], {
  cwd: ROOT,
  env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '' },
});

const out = [];
let buffer = '';

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl);
    buffer = buffer.slice(nl + 1);
    out.push(line);
  }
});
child.stderr.on('data', () => {});

for (const req of requests) {
  child.stdin.write(`${JSON.stringify(req)}\n`);
}
child.stdin.end();

await new Promise((resolve) => child.on('close', resolve));

const byId = new Map();
for (const line of out) {
  const t = line.trim();
  if (!t.startsWith('{')) continue;
  try {
    const msg = JSON.parse(t);
    if (msg.id !== undefined) byId.set(msg.id, msg);
  } catch {
    /* the server's own log lines are not JSON */
  }
}

const transcript = [];
const serverLines = out.filter((l) => l.startsWith('[liqproof:mcp]'));
for (const l of serverLines) transcript.push(l.replace(/^.*?\[liqproof/, '[liqproof'));

const init = byId.get(1)?.result;
if (init) {
  transcript.push('> initialize');
  transcript.push(
    `  server ${init.serverInfo.name} v${init.serverInfo.version} - protocol ${init.protocolVersion}`,
  );
}

const tools = byId.get(2)?.result?.tools ?? [];
if (tools.length) {
  transcript.push('> tools/list');
  for (const t of tools) {
    const first = t.description.split('. ')[0];
    transcript.push(`  ${t.name.padEnd(20)} ${first}.`);
  }
}

const call = byId.get(3)?.result;
if (call) {
  transcript.push(`> tools/call verify_token { mint: ${MINT.slice(0, 8)}... }`);
  const text = call.content?.map((c) => c.text).join('\n') ?? '';
  const [summary, ...rest] = text.split('\n');
  transcript.push(`  ${summary}`);
  let receipt = null;
  try {
    receipt = JSON.parse(rest.join('\n'));
  } catch {
    /* the text part may not be a JSON document */
  }
  if (receipt) {
    const usd = (n) =>
      typeof n === 'number'
        ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
        : String(n);
    transcript.push(`  verdict            ${receipt.verdict}`);
    transcript.push(`  headline           ${receipt.headline}`);
    transcript.push(`  claimed            ${usd(receipt.claimed?.liquidityUsd)}`);
    transcript.push(`  deposited          ${usd(receipt.real?.depositedUsd)}`);
    transcript.push(
      `  coverage           ${((receipt.real?.coverage ?? 0) * 100).toFixed(4)}%`,
    );
    transcript.push(
      `  canonical          ${receipt.identity?.canonical?.status} (${receipt.identity?.canonical?.method})`,
    );
  }
}

const text = transcript.join('\n');
const file = join(RAW, '08-mcp-transcript.txt');
writeFileSync(file, text, 'utf8');
console.log(text);
console.log(`\nwrote ${file}`);
