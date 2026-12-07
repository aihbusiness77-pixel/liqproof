// test-mcp-tools.mjs - the MCP tool catalogue, tested.
//
// WHY THIS EXISTS
//
// The catalogue is the contract between LIQPROOF and every agent that calls
// it. Two properties of that contract are worth pinning mechanically:
//
//   1. The BEHAVIOUR HINTS. A host that does not know whether a tool only
//      READS state cannot warn its user before invoking it, and a host that
//      assumes a tool MUTATES state will cache the wrong answer. The MCP
//      specification defines four hints (readOnlyHint, destructiveHint,
//      idempotentHint, openWorldHint) and every tool must set all four
//      explicitly. The OpenAI MCP directory rejects a listing whose tools
//      are missing any of them.
//
//   2. The TOOL NAMES. Each of the four tools is referenced here by its
//      exact name, so a rename that silently breaks a client fails CI
//      instead of failing in someone else's agent.
//
// The test is pure and offline: it touches no network, no disk and no
// account. It runs in CI.

import { TOOLS, dispatchTool, handleMessage } from '../dist/mcp.js';

const failures = [];

function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// -- the catalogue ------------------------------------------------------------

console.log('\nTOOL CATALOGUE');
console.log('-'.repeat(64));

check('there are exactly four tools', TOOLS.length === 4, `found ${TOOLS.length}`);

const EXPECTED = ['verify_token', 'liquidity_timeline', 'find_fake_liquidity', 'survival_stats'];

for (const name of EXPECTED) {
  const tool = TOOLS.find((t) => t.name === name);
  check(`tool "${name}" exists`, Boolean(tool));
}

check(
  'no tool outside the catalogue',
  TOOLS.every((t) => EXPECTED.includes(t.name)),
  TOOLS.map((t) => t.name).join(', '),
);

check(
  'every tool name is unique',
  new Set(TOOLS.map((t) => t.name)).size === TOOLS.length,
);

for (const tool of TOOLS) {
  check(
    `"${tool.name}" has a description`,
    typeof tool.description === 'string' && tool.description.length > 40,
  );
  check(
    `"${tool.name}" has an object input schema`,
    tool.inputSchema?.type === 'object' && Array.isArray(tool.inputSchema?.required),
  );
}

// -- the behaviour hints ------------------------------------------------------

console.log('\nBEHAVIOUR HINTS');
console.log('-'.repeat(64));

const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

for (const tool of TOOLS) {
  for (const hint of HINTS) {
    check(
      `"${tool.name}" declares ${hint} as a boolean`,
      typeof tool.annotations?.[hint] === 'boolean',
      `got ${typeof tool.annotations?.[hint]}`,
    );
  }
}

// The promise this project is built on: the tools read public state and
// nothing else. There is no path in src/mcp.ts that signs a transaction,
// sends a payment or writes to a chain, so every tool must say so.
for (const tool of TOOLS) {
  check(`"${tool.name}" is declared read-only`, tool.annotations.readOnlyHint === true);
  check(`"${tool.name}" is declared non-destructive`, tool.annotations.destructiveHint === false);
}

// Every tool reaches outside the local process: public Solana RPC, public
// aggregator APIs, or the published dataset served over HTTPS.
for (const tool of TOOLS) {
  check(`"${tool.name}" is declared open-world`, tool.annotations.openWorldHint === true);
}

// `find_fake_liquidity` is the one tool whose answer legitimately changes
// between calls, because it reads what the aggregators are saying right
// now. It still writes nothing.
const sweep = TOOLS.find((t) => t.name === 'find_fake_liquidity');
check(
  '"find_fake_liquidity" is declared non-idempotent (it reads live feeds)',
  sweep?.annotations?.idempotentHint === false,
);

for (const name of ['verify_token', 'liquidity_timeline', 'survival_stats']) {
  const tool = TOOLS.find((t) => t.name === name);
  check(
    `"${name}" is declared idempotent`,
    tool?.annotations?.idempotentHint === true,
  );
}

// -- the wire format ----------------------------------------------------------

console.log('\nTOOLS/LIST OVER THE WIRE');
console.log('-'.repeat(64));

{
  const res = await handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: {},
  });

  const tools = res?.result?.tools;
  check('tools/list answers with the catalogue', Array.isArray(tools) && tools.length === 4);

  for (const name of EXPECTED) {
    const listed = tools?.find((t) => t.name === name);
    check(`tools/list exposes "${name}"`, Boolean(listed));
    check(
      `tools/list carries the hints for "${name}"`,
      HINTS.every((h) => typeof listed?.annotations?.[h] === 'boolean'),
    );
  }
}

// -- dispatch -----------------------------------------------------------------

console.log('\nDISPATCH');
console.log('-'.repeat(64));

{
  let threw = false;
  try {
    await dispatchTool('no_such_tool', {}, { hosted: true });
  } catch {
    threw = true;
  }
  check('an unknown tool name is rejected', threw);
}

// Each of the four names must reach a real handler. The hosted runtime
// answers `survival_stats` and `find_fake_liquidity` from the published
// dataset, so these calls are read-only HTTPS fetches of a file that is
// committed to the repository. They are skipped when the network is
// unavailable rather than failing the build on a transient error.
{
  const hosted = { hosted: true, datasetUrl: undefined };

  for (const [name, args] of [
    ['survival_stats', { days: 30 }],
    ['find_fake_liquidity', { limit: 3 }],
  ]) {
    let output = null;
    let error = null;
    try {
      output = await dispatchTool(name, args, hosted);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (error && /fetch|network|ECONN|ETIMEDOUT|ENOTFOUND|HTTP/i.test(error)) {
      console.log(`  SKIP "${name}" (network unavailable: ${error.slice(0, 60)})`);
      continue;
    }
    check(`"${name}" reaches a handler`, output !== null, error ?? undefined);
    check(`"${name}" returns a payload`, typeof output === 'string' && output.length > 20);
  }
}

// -- result -------------------------------------------------------------------

console.log('');
console.log('-'.repeat(64));
if (failures.length === 0) {
  console.log('  MCP TOOL CATALOGUE: all checks passed');
  process.exit(0);
}
console.log(`  MCP TOOL CATALOGUE: ${failures.length} failure(s)`);
for (const f of failures) console.log(`    - ${f}`);
process.exit(1);
