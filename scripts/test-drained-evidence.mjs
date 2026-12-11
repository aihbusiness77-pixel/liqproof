// test-drained-evidence.mjs - two rules about the DRAINED verdict.
//
// WHY
//
// DRAINED means "the money was there and is gone", and it is the only
// verdict that names a TRANSACTION. Two defects (both measured on
// 2026-12-09) made the tool say it when it should not, and made it
// impossible to say it when it should:
//
//   D4 - a pool that was BORN EMPTY was reported as DRAINED. The headline
//        said "Pool drained to $3.16 while still advertising $16.60M" and
//        the receipt's own timeline said the peak deposit was $7.23. It
//        was never funded.
//
//   D5 - a pool that was drained AFTER it was first measured could never
//        be promoted to DRAINED, because the store refresh only fetched
//        the transaction history for tokens that were ALREADY drained.
//
// The first is a rule in `src/verdicts.ts`; the second is a rule in
// `scripts/refresh-store.mjs`.
//
// ── WHY THIS FILE NO LONGER GREPS THE SOURCE ───────────────────────────────
//
// MEASURED DEFECT, found in the 2026-12-10 audit. This test used to read
// `src/receipt.ts` as a STRING and look for a pattern:
//
//     /peakDepositedUsd\s*\?\?\s*0\)\s*>=\s*MIN_DRAINED_PEAK_USD/.test(src)
//
// That proves the text is present. It proves NOTHING about what the code
// does - and it would have kept passing after a real defect was
// introduced. It did: the DRAINED predicate valued a historical peak at
// the quote token's CURRENT price, so a pool quoted in SOL could clear the
// "$100 it was ever funded" floor on a number it never had.
//
// The predicates now live in `src/verdicts.ts` as pure functions, and this
// test CALLS them with the measured evidence. The rule about the refresh
// script is still a source check - it is a rule about what a script does
// with a string, not about a computation - and it is checked by pattern
// because that is the only way to check it.
//
//   node scripts/test-drained-evidence.mjs

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const V = await import(pathToFileURL(join(ROOT, 'dist', 'verdicts.js')).href);

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// ── D4: a pool that was never funded is not DRAINED ─────────────────────────
//
// The rule, DRIVEN with the measured evidence.

console.log('');
console.log('D4 - A POOL THAT WAS NEVER FUNDED IS NOT "DRAINED"');
console.log('-'.repeat(68));

/** A pool that was drained: funded once, empty now, with the transaction. */
const drainedPool = {
  hasDepositEvidence: true,
  quoteUsable: true,
  impactSevere: false,
  buyQuoteError: false,
  depositedUsd: 31.968725,
  claimedLiquidityUsd: 136_463_783.5643,
  coverage: 31.968725 / 136_463_783.5643,
  quotePriceUsd: 1,
  hasDrainEvent: true,
  peakDepositedUsd: 25_012.325376,
};

check(
  'the DRAINED rule requires a peak deposit',
  V.drained({ ...drainedPool, peakDepositedUsd: null }) === false,
);
check(
  'the peak deposit must clear a floor',
  V.drained({ ...drainedPool, peakDepositedUsd: 99.99 }) === false,
);
check(
  'the floor is $100, the same threshold the survival study calls "alive"',
  V.MIN_DRAINED_PEAK_USD === 100,
  String(V.MIN_DRAINED_PEAK_USD),
);
check(
  'the DRAINED rule still requires a drain event',
  V.drained({ ...drainedPool, hasDrainEvent: false }) === false,
);
check(
  'the DRAINED rule still requires an empty vault',
  V.drained({ ...drainedPool, depositedUsd: 100 }) === false,
);

// The measured calibration, written down so a reader can check the number
// rather than take the threshold on faith.
const CALIBRATION = {
  'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp': {
    label: 'native BAT - genuinely drained',
    peakUsd: 25_012.325376,
    expect: 'DRAINED',
  },
  '3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN': {
    label: 'the look-alike "USDT" - born empty',
    peakUsd: 3.176210845104735,
    expect: 'FAKE_LIQUIDITY',
  },
};
for (const [mint, c] of Object.entries(CALIBRATION)) {
  const inputs = { ...drainedPool, peakDepositedUsd: c.peakUsd };
  const verdict = V.decideVerdict({ inputs, canAccuse: true, canAccuseToken: true });
  check(
    `the calibration holds: ${c.label} -> ${c.expect}`,
    verdict === c.expect,
    `got ${verdict}`,
  );
}

// ── D5: a pool drained after it was measured can still become DRAINED ───────

console.log('');
console.log('D5 - A POOL DRAINED AFTER IT WAS MEASURED CAN STILL BECOME "DRAINED"');
console.log('-'.repeat(68));

const refreshSrc = readFileSync(join(ROOT, 'scripts', 'refresh-store.mjs'), 'utf8');

check(
  'the refresh fetches the transaction history for DRAINED candidates, not only for tokens already DRAINED',
  /drainedCandidate/.test(refreshSrc) &&
    /includeCurve\s*=\s*before\s*===\s*'DRAINED'\s*\|\|\s*drainedCandidate/.test(
      refreshSrc,
    ),
  'the includeCurve rule still only covers tokens that are already DRAINED',
);
check(
  'the DRAINED candidate test uses the claim and the deposit',
  /claimBefore\s*>\s*100_000/.test(refreshSrc) &&
    /depositBefore\s*<\s*100/.test(refreshSrc),
);
check(
  'the old, previous value is read once and reused',
  /const previous\s*=\s*store\.getToken\(mint\)/.test(refreshSrc),
);

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
