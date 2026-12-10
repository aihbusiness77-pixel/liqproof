// LIQPROOF - the live aggregator verifier must never report a false failure.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The first version of `bugs/verify-aggregator-live.mjs` reported **10 of
// 16 rows as FAILING** the invariant. Every one of those ten was a FALSE
// FAILURE, and the causes were three different things the script was
// treating as one:
//
//   1. GeckoTerminal's free tier answered HTTP 429 on nine reads. A
//      rate-limited response is not a small number; it is NO ANSWER. The
//      script read the absence of a number as a number of zero, and a zero
//      ratio as a failed invariant.
//   2. Four of the pools are no longer listed by DexScreener at all. A pool
//      that is not listed publishes no figure, so there is no figure to be
//      wrong about. That is the opposite of a failure.
//   3. The aggregate line printed $0 against $0, because it read the
//      bundle's totals under the wrong key names.
//
// This is the same class of bug as an accusation against a real token:
// treating "I could not read this" as "this is bad". So the verdict logic
// is extracted into a pure function and pinned here, offline.
//
//   node scripts/test-aggregator-live-verdict.mjs

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

// The verdict function is IMPORTED from the verifier itself, so this test
// cannot drift away from the code it is testing. (The verifier's top-level
// code runs on import, so it is read as a source file for the other checks
// and the function is extracted from that same source - the import path
// would run the whole network script.)
const src = readFileSync(join(ROOT, 'bugs', 'verify-aggregator-live.mjs'), 'utf8');

const match = src.match(/export function judge\(read, liveDeposit\) \{[\s\S]*?\n\}/);
if (!match) {
  console.error('  FAIL could not find the judge() function in the verifier');
  process.exit(1);
}

// eslint-disable-next-line no-new-func
const judge = new Function(
  'read',
  'liveDeposit',
  'MIN_RATIO',
  match[0].replace(/^export function judge/, 'return function judge'),
)(undefined, undefined, 1000);

console.log('\nTHE LIVE VERIFIER MUST NOT REPORT A FALSE FAILURE');
console.log('-'.repeat(68));

// 1. A figure that was read and is enormous HOLDS.
check(
  'a figure of 5,000,000,000 against a vault of 10 HOLDS',
  judge({ ok: true, value: 5_000_000_000 }, 10).state === 'holds',
  JSON.stringify(judge({ ok: true, value: 5_000_000_000 }, 10)),
);

// 2. A figure that was read and is TINY FAILS. This is the only failure.
check(
  'a figure of 50 against a vault of 10 FAILS',
  judge({ ok: true, value: 50 }, 10).state === 'failed',
  JSON.stringify(judge({ ok: true, value: 50 }, 10)),
);
check(
  'a figure of 0 against a vault of 10 FAILS',
  judge({ ok: true, value: 0 }, 10).state === 'failed',
  JSON.stringify(judge({ ok: true, value: 0 }, 10)),
);

// 3. A RATE-LIMITED read is NOT a failure.
const limited = judge({ ok: false, error: 'rate limited', status: 429, value: null }, 10);
check('a rate-limited read is NOT read, not failed', limited.state === 'not-read', JSON.stringify(limited));
check('a rate-limited read does not claim a failure', limited.holds === null, JSON.stringify(limited));

// 4. A DELISTED pool is NOT a failure.
const delisted = judge({ ok: false, notListed: true, error: 'no pair returned', status: 200, value: null }, 10);
check('a delisted pool is NOT listed, not failed', delisted.state === 'not-listed', JSON.stringify(delisted));
check('a delisted pool does not claim a failure', delisted.holds === null, JSON.stringify(delisted));

// 5. A vault that could not be read is NOT a failure.
const noVault = judge({ ok: true, value: 5_000_000_000 }, null);
check('a vault that could not be read is NOT read, not failed', noVault.state === 'not-read', JSON.stringify(noVault));

// 6. A network error is NOT a failure.
const broken = judge({ ok: false, error: 'fetch failed' }, 10);
check('a network error is NOT read, not failed', broken.state === 'not-read', JSON.stringify(broken));

// 7. The threshold itself is what the reports claim.
const MIN_RATIO = 1000;
check(
  'exactly at the threshold HOLDS',
  judge({ ok: true, value: MIN_RATIO * 10 }, 10).state === 'holds',
  JSON.stringify(judge({ ok: true, value: MIN_RATIO * 10 }, 10)),
);
check(
  'just under the threshold FAILS',
  judge({ ok: true, value: MIN_RATIO * 10 - 1 }, 10).state === 'failed',
  JSON.stringify(judge({ ok: true, value: MIN_RATIO * 10 - 1 }, 10)),
);

// 8. The aggregate line must read the bundle's REAL key names.
//
// This is the third measured defect: the totals were read as
// `totalReserveInUsd` and `totalLiquidityUsd`, and the bundles call them
// `geckoTerminalReserveInUsd` and `dexscreenerLiquidityUsd`. Both printed
// $0.
const gtBundle = JSON.parse(
  readFileSync(join(ROOT, 'bugs', 'evidence', 'verified-gt-reserve-in-usd.json'), 'utf8'),
);
const dsBundle = JSON.parse(
  readFileSync(join(ROOT, 'bugs', 'evidence', 'verified-ds-liquidity-usd.json'), 'utf8'),
);
check(
  'the GeckoTerminal total is not zero',
  (gtBundle.totals?.geckoTerminalReserveInUsd ?? 0) > 1e9,
  String(gtBundle.totals?.geckoTerminalReserveInUsd),
);
check(
  'the DexScreener total is not zero',
  (dsBundle.totals?.dexscreenerLiquidityUsd ?? 0) > 1e9,
  String(dsBundle.totals?.dexscreenerLiquidityUsd),
);
check(
  'the verifier reads the GeckoTerminal total under its real key',
  src.includes('gtTotals.geckoTerminalReserveInUsd'),
  'the verifier still uses the wrong key',
);
check(
  'the verifier reads the DexScreener total under its real key',
  src.includes('dsTotals.dexscreenerLiquidityUsd'),
  'the verifier still uses the wrong key',
);
check(
  'the verifier no longer reads the key that did not exist',
  !src.includes('totalReserveInUsd') && !src.includes('totalLiquidityUsd'),
  'the verifier still reads a key the bundle does not have',
);

// 9. The verdict function must be exported from a module the test can
// import, so the code under test is the code that runs.
check(
  'the verifier module exports the verdict function',
  /export\s+(function|const)\s+judge/.test(src) || /export\s*\{[^}]*judge/.test(src),
  'judge() is not exported, so the test and the script can drift apart',
);

console.log('');
console.log(
  failures === 0
    ? '  THE VERIFIER CANNOT REPORT A FALSE FAILURE'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
