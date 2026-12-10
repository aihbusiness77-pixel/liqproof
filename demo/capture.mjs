// LIQPROOF demo capture - records REAL terminal output for the hackathon video.
//
// Every frame of the demo video is this project's own output, captured from
// the chain. Nothing in the video is typed by hand or rendered by a mock.
//
//   node demo/capture.mjs
//
// Output: demo/raw/<scene>.txt  (raw bytes, ANSI colour intact)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const RAW = join(HERE, 'raw');
mkdirSync(RAW, { recursive: true });

const SCENES = [
  {
    name: '01-bch-drained',
    cmd: ['node', 'dist/cli.js', 'receipt', 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85'],
  },
  {
    name: '02-bat-timeline',
    cmd: ['node', 'dist/cli.js', 'timeline', 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp', '--txs=60'],
  },
  {
    name: '03a-jup-clean',
    cmd: ['node', 'dist/cli.js', 'receipt', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', '--no-curve'],
  },
  {
    name: '03b-yzy-thin',
    cmd: ['node', 'dist/cli.js', 'receipt', 'DrZ26cKJDksVRWib3DVVsjo9eeXccc7hKhDJviiYEEZY', '--no-curve'],
  },
  {
    name: '03c-chz-canonical',
    cmd: ['node', 'dist/cli.js', 'receipt', '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw', '--no-curve'],
  },
  {
    name: '04-scan',
    cmd: ['node', 'dist/cli.js', 'scan', '--feed=universe', '--limit=12'],
  },
  {
    // MEASURED DEFECT, found on 2026-12-10.
    //
    // This scene used to run `liqproof export` - the store path. The local
    // store has DRIFTED past the published snapshot, so that command writes
    // a DIFFERENT dataset over `out/dataset.csv` and `out/index.html`. The
    // published artefact is the file people analyse and the file the
    // dashboards and the reports are built from, so a demo capture must
    // never overwrite it.
    //
    // `--published` is the reproducible path: it rebuilds the dataset and
    // the dashboard from the COMMITTED rows, with no store, no chain and no
    // network. It is byte-identical to what is committed, and it is the
    // command a judge should run.
    name: '05-export',
    cmd: ['node', 'dist/cli.js', 'export', '--published'],
  },
  {
    name: '06-verify',
    cmd: ['node', 'dist/cli.js', 'verify'],
  },
  {
    name: '07-safety',
    cmd: ['node', 'scripts/assert-no-canonical-accusations.mjs'],
  },
];

function run(cmd, input = null) {
  return new Promise((resolve) => {
    // NO_COLOR is removed rather than set to an empty string: Node prints a
    // warning when both NO_COLOR and FORCE_COLOR are present, and the raw
    // captures should contain the tool's output and nothing else.
    const env = { ...process.env, FORCE_COLOR: '1' };
    delete env.NO_COLOR;
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd: ROOT,
      env,
    });
    const chunks = [];
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('close', (code) => resolve({ code, out: Buffer.concat(chunks) }));
    if (input !== null) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

const only = process.argv[2];

for (const scene of SCENES) {
  if (only && !scene.name.includes(only)) continue;
  const t0 = Date.now();
  const { code, out } = await run(scene.cmd);
  const file = join(RAW, `${scene.name}.txt`);
  writeFileSync(file, out);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `${scene.name.padEnd(20)} exit=${code} ${String(out.length).padStart(7)} bytes  ${secs}s`,
  );
}

// The MCP scene is a JSON-RPC conversation over stdio, captured the same way.
const mcpInput =
  [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'demo', version: '1.0.0' },
      },
    }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'verify_token',
        arguments: { mint: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp' },
      },
    }),
    '',
  ].join('\n');

if (!only || '08-mcp'.includes(only)) {
  const t0 = Date.now();
  const { code, out } = await run(['node', 'dist/cli.js', 'mcp'], mcpInput);
  writeFileSync(join(RAW, '08-mcp.txt'), out);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `${'08-mcp'.padEnd(20)} exit=${code} ${String(out.length).padStart(7)} bytes  ${secs}s`,
  );
}
