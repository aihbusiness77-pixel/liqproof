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
// The first is a rule in `src/receipt.ts`; the second is a rule in
// `scripts/refresh-store.mjs`. Both are pinned here, offline.
//
//   node scripts/test-drained-evidence.mjs

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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

// ── D4: a pool that was never funded is not DRAINED ─────────────────────────
//
// The rule, read straight out of the source. This is not a re-implementation
// of the rule: it reads the file that CI builds and runs, so if somebody
// weakens the condition the test fails.

console.log('');
console.log('D4 - A POOL THAT WAS NEVER FUNDED IS NOT "DRAINED"');
console.log('-'.repeat(68));

const receiptSrc = readFileSync(join(ROOT, 'src', 'receipt.ts'), 'utf8');

const soldOutBlock = receiptSrc.slice(
  receiptSrc.indexOf('const soldOut ='),
  receiptSrc.indexOf('const soldOut =') + 400,
);

check(
  'the DRAINED rule requires a peak deposit',
  /peakDepositedUsd/.test(soldOutBlock),
  'the soldOut condition does not mention the peak deposit at all',
);
check(
  'the peak deposit must clear a floor',
  /peakDepositedUsd\s*\?\?\s*0\)\s*>=\s*MIN_DRAINED_PEAK_USD/.test(soldOutBlock),
  soldOutBlock.split('\n').slice(0, 12).join(' | '),
);
check(
  'the floor is $100, the same threshold the survival study calls "alive"',
  /MIN_DRAINED_PEAK_USD\s*=\s*100;/.test(receiptSrc),
);
check(
  'the DRAINED rule still requires a drain event',
  /curve\?\.drain/.test(soldOutBlock),
);
check(
  'the DRAINED rule still requires an empty vault',
  /depositedUsd\s*<\s*100/.test(soldOutBlock),
);

// The measured calibration, written down so a reader can check the number
// rather than take the threshold on faith.
const CALIBRATION = {
  'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp': {
    label: 'native BAT - genuinely drained',
    peakUsd: 20520,
    expect: 'DRAINED',
  },
  '3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN': {
    label: 'the look-alike "USDT" - born empty',
    peakUsd: 3.18,
    expect: 'FAKE_LIQUIDITY',
  },
};
for (const [mint, c] of Object.entries(CALIBRATION)) {
  const threshold = 100;
  const wouldBeDrained = c.peakUsd >= threshold;
  check(
    `the calibration holds: ${c.label} -> ${c.expect}`,
    wouldBeDrained
      ? c.expect === 'DRAINED'
      : c.expect !== 'DRAINED',
    `peak $${c.peakUsd}`,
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
