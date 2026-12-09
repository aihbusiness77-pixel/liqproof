// test-history-corroboration.mjs - an empty answer is not evidence.
//
// WHY
//
// `getSignaturesForAddress` on the free RPC tiers has a property that makes
// an empty answer dangerous: it can answer SUCCESSFULLY with an empty array
// for a pool that has history.
//
// MEASURED on 2026-12-08, from this machine:
//
//   solana-rpc.publicnode.com   answered `[]` for a pool with a documented
//                               drain, and answered three real signatures
//                               for the SAME address on the SAME day
//   solana-mainnet.gateway.tatum.io
//                               refused outright (-16401, "not available for
//                               anonymous access")
//   api.mainnet-beta.solana.com answered with real signatures
//
// The old code read `page.length === 0` as "this pool has no history", and
// that is how a drained pool ends up reported as "no timeline". DRAINED is
// the one verdict that names the transaction that took the money, so a pool
// whose history cannot be read can never be reported as DRAINED - the
// missing second opinion silently removes the strongest finding the tool
// can make.
//
// THE RULE
//
//   empty + a second provider also empty  -> 'empty-corroborated'
//                                           ("no history" is a fact)
//   empty + no second provider reachable  -> 'empty-uncorroborated'
//                                           ("history UNKNOWN", never "empty")
//   empty + a second provider HAS history -> use the second provider's
//
//   node scripts/test-history-corroboration.mjs

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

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

console.log('');
console.log('AN EMPTY SIGNATURE LIST IS NOT EVIDENCE OF NO HISTORY');
console.log('-'.repeat(68));

const { fetchSignatures } = await import(
  pathToFileURL(join(ROOT, 'dist', 'curve.js')).href
);

const POOL = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

const SIG = {
  signature: '5'.repeat(88),
  slot: 300000000,
  blockTime: 1765000000,
  err: null,
};

/**
 * A stand-in for the RPC pool.
 *
 * It implements exactly the methods `fetchSignatures` uses, so the test
 * exercises the real decision logic rather than a re-implementation of it.
 *
 * The primary provider is the one `callDetailed` reaches; the others are
 * only reachable through `callOn`. That distinction matters: asking the
 * primary provider twice is not a second opinion, and the implementation
 * must not do it - so the fake reports the primary's endpoint, exactly as
 * the real pool now does.
 */
function fakePool({ primary, primaryEndpoint, others, endpoints }) {
  return {
    endpoints,
    async callDetailed(method, params) {
      const a = primary[method];
      if (!a) return { ok: false, value: null, error: 'no such method' };
      const res = typeof a === 'function' ? await a(params) : a;
      return { ...res, endpoint: primaryEndpoint };
    },
    async callOn(endpoint, method, params) {
      const map = others[endpoint];
      if (!map) return { ok: false, value: null, error: `no answer from ${endpoint}` };
      const a = map[method];
      if (!a) return { ok: false, value: null, error: `no answer from ${endpoint}` };
      return typeof a === 'function' ? await a(params) : a;
    },
    otherEndpoints(exclude) {
      return endpoints.filter((ep) => ep !== exclude);
    },
  };
}

// ── 1. the first provider answers empty, the second has the history ────────
//
// This is the case that the old code got wrong: the curve was empty and the
// receipt said "no history".
{
  const pool = fakePool({
    primary: { getSignaturesForAddress: { ok: true, value: [] } },
    primaryEndpoint: 'https://a.example',
    others: {
      'https://b.example': { getSignaturesForAddress: { ok: true, value: [SIG] } },
    },
    endpoints: ['https://a.example', 'https://b.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'a second provider with the history is used',
    r.signatures.length === 1 && r.signatures[0].signature === SIG.signature,
    JSON.stringify(r.signatures.length),
  );
  check('the status is "read"', r.historyStatus === 'read', r.historyStatus);
}

// ── 2. two providers agree the pool has no history ─────────────────────────
{
  const pool = fakePool({
    primary: { getSignaturesForAddress: { ok: true, value: [] } },
    primaryEndpoint: 'https://a.example',
    others: {
      'https://b.example': { getSignaturesForAddress: { ok: true, value: [] } },
    },
    endpoints: ['https://a.example', 'https://b.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'two providers agreeing means the history is empty, not unknown',
    r.historyStatus === 'empty-corroborated',
    r.historyStatus,
  );
  check('no signatures are invented', r.signatures.length === 0);
  check(
    'the detail names the providers that answered',
    r.detail.includes('https://a.example') && r.detail.includes('https://b.example'),
    r.detail,
  );
}

// ── 3. one provider answers empty and no second provider can be asked ──────
//
// THE CASE THAT MATTERS: the answer must be UNKNOWN, never "no history".
{
  const pool = fakePool({
    primary: { getSignaturesForAddress: { ok: true, value: [] } },
    primaryEndpoint: 'https://a.example',
    others: {
      // https://b.example has no answer at all: every call to it fails.
    },
    endpoints: ['https://a.example', 'https://b.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'an uncorroborated empty answer is "empty-uncorroborated", never "empty"',
    r.historyStatus === 'empty-uncorroborated',
    r.historyStatus,
  );
  check(
    'the detail says the history is UNKNOWN',
    r.detail.toUpperCase().includes('UNKNOWN'),
    r.detail,
  );
}

// ── 4. every provider refuses: the history is unavailable ─────────────────
{
  const pool = fakePool({
    primary: {
      getSignaturesForAddress: {
        ok: false,
        value: null,
        error: '-16401: method not available for anonymous access',
      },
    },
    primaryEndpoint: 'https://a.example',
    others: {},
    endpoints: ['https://a.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'a refusal from every provider is "unavailable"',
    r.historyStatus === 'unavailable',
    r.historyStatus,
  );
  check('the error travels with the answer', !!r.error, JSON.stringify(r.error));
}

// ── 5. the first provider works: no second opinion is needed ──────────────
{
  const pool = fakePool({
    primary: { getSignaturesForAddress: { ok: true, value: [SIG] } },
    primaryEndpoint: 'https://a.example',
    others: {},
    endpoints: ['https://a.example', 'https://b.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'a provider that serves the history is used directly',
    r.signatures.length === 1 && r.historyStatus === 'read',
    `${r.signatures.length} / ${r.historyStatus}`,
  );
}

// ── 6. the primary provider must NOT be asked a second time ───────────────
//
// Asking the same provider twice is not a second opinion, it is the same
// opinion - and a provider that answers differently on a second call (a
// flaky backend, a different shard) would be allowed to "corroborate"
// itself.
//
// The fake makes this observable: the primary answers EMPTY through
// `callDetailed` and answers WITH THE HISTORY through `callOn`. An
// implementation that re-asks the primary would pick up those signatures
// and call the history "read"; a correct implementation asks a different
// provider, gets nothing, and reports the history as UNKNOWN.
{
  const pool = fakePool({
    primary: { getSignaturesForAddress: { ok: true, value: [] } },
    primaryEndpoint: 'https://a.example',
    others: {
      'https://a.example': { getSignaturesForAddress: { ok: true, value: [SIG] } },
    },
    endpoints: ['https://a.example'],
  });
  const r = await fetchSignatures(pool, POOL, 100);
  check(
    'the provider that already answered is not asked again',
    r.signatures.length === 0,
    `${r.signatures.length} signature(s) - the primary was asked twice`,
  );
  check(
    'and so the history is UNKNOWN, not "read"',
    r.historyStatus === 'empty-uncorroborated',
    r.historyStatus,
  );
}

// ── 6. the receipt must not say "no history" when it is unknown ───────────
//
// The rule has to reach the OUTPUT, not just the internal status. The
// receipt's `consulted` block is where the claim is made, so it is read
// straight out of the source and checked.
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(ROOT, 'src', 'receipt.ts'), 'utf8');
  const start = src.indexOf('if (curve) {');
  const block = src.slice(start, start + 2200);

  check(
    'the receipt distinguishes a corroborated empty history from an unknown one',
    /empty-corroborated/.test(block) && /empty-uncorroborated/.test(block),
    'the consulted block does not mention the two states',
  );
  const flat = block.replace(/\s+/g, ' ');
  check(
    'only a CORROBORATED empty answer is reported as "empty"',
    /historyStatus === 'empty-corroborated' \? 'empty'/.test(flat),
    flat.slice(0, 500),
  );
  check(
    'an uncorroborated empty answer is reported as "unavailable", not "empty"',
    /historyStatus === 'empty-uncorroborated' \? 'unavailable'/.test(flat),
    flat.slice(0, 500),
  );
  check(
    'the detail says the history is UNKNOWN rather than empty',
    /UNKNOWN, not empty/.test(block),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
