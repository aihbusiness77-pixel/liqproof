// test-verdict-predicates.mjs - the verdict predicates, driven as BEHAVIOUR.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found in the 2026-12-10 audit.
//
// Three of the seven verdicts are ACCUSATIONS: FAKE_LIQUIDITY, NO_DEPTH and
// DRAINED. Until now the only test that covered them read the source file
// as a STRING and looked for a pattern:
//
//     /peakDepositedUsd\s*\?\?\s*0\)\s*>=\s*MIN_DRAINED_PEAK_USD/.test(src)
//
// That proves the text is present. It proves NOTHING about what the code
// does. And it would have kept passing after a real defect was introduced -
// which is exactly what happened: the DRAINED predicate valued a historical
// peak at the quote token's CURRENT price, so a pool quoted in SOL could
// clear the "$100 it was ever funded" floor on a number it never had. The
// string-matching test never noticed.
//
// So the predicates now live in `src/verdicts.ts` as pure functions, and
// this test DRIVES them with synthetic evidence. Every case below is a
// number that was measured or a number that a reader could check by
// arithmetic.
//
// The rules under test, and what each one is FOR:
//
//   DRAINED     the money was there and is gone
//   FAKE_LIQUIDITY the money is not there
//   NO_DEPTH    there is no depth to trade against
//   THIN        most of the claim is inventory (a fact, not an accusation)
//   NO_ROUTE    the money is there and the router cannot reach it
//
// and the ORDER: an accusation that the gate does not open becomes
// UNBACKED_LIQUIDITY, never a verdict that accuses.
//
//   node scripts/test-verdict-predicates.mjs

import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const V = await import(pathToFileURL(join(ROOT, 'dist', 'verdicts.js')).href);

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

/**
 * A pool with money in it and a claim that is far bigger.
 *
 * The defaults are a HEALTHY pool: the deposit is well above every
 * accusatory floor, so a case only becomes accusatory when the test says
 * so. That matters: a test that starts from an accusatory default can
 * only prove that ONE thing, and a mutation that moves a threshold is
 * invisible.
 */
const healthy = {
  hasDepositEvidence: true,
  quoteUsable: true,
  impactSevere: false,
  buyQuoteError: false,
  depositedUsd: 500_000,
  claimedLiquidityUsd: 1_000_000_000,
  coverage: 0.5,
  quotePriceUsd: 1,
  hasDrainEvent: false,
  peakDepositedUsd: 500_000,
};

console.log('\nVERDICT PREDICATES');
console.log('-'.repeat(68));

// ── the healthy pool accuses nothing ────────────────────────────────────────

console.log('');
console.log('A HEALTHY POOL ACCUSES NOTHING');
console.log('-'.repeat(68));

check('DRAINED does not fire', V.drained(healthy) === false);
check('FAKE_LIQUIDITY does not fire', V.fake(healthy) === false);
check('NO_DEPTH does not fire', V.noDepth(healthy) === false);
check('NO_ROUTE does not fire', V.noRoute(healthy) === false);
check('THIN does not fire', V.thin(healthy) === false);
check(
  'the verdict is CONSISTENT',
  V.decideVerdict({ inputs: healthy, canAccuse: true, canAccuseToken: true }) === 'CONSISTENT',
);

// ── A SMALL CLAIM IS NOT A FREE PASS FOR CONSISTENT ──────────────────────────
//
// MEASURED DEFECT, found in the 2026-12-12 continuation audit.
//
// THIN used to require a claim above $10,000. Below that floor, a positive
// claim with almost no deposit fell through every predicate and was called
// CONSISTENT. Three rows in the published dataset did exactly that:
//
//   $27.82 claimed  ->  $0.000000063 deposited
//   $1,393.27       ->  $0.023 deposited
//   $1,420.30       ->  $2.75 deposited
//
// CONSISTENT is documented as "the claim is backed", so this was false
// reassurance. The size of a claim does not change whether it is backed.
console.log('');
console.log('A SMALL CLAIM IS NOT A FREE PASS FOR CONSISTENT');
console.log('-'.repeat(68));

const SMALL_UNBACKED = [
  {
    label: 'the $27.82 claim with $0.000000063 deposited',
    claim: 27.8195,
    deposit: 6.292000000000001e-8,
  },
  {
    label: 'the $1,393.27 claim with $0.023 deposited',
    claim: 1393.2685,
    deposit: 0.02337616424,
  },
  {
    label: 'the $1,420.30 claim with $2.75 deposited',
    claim: 1420.3027,
    deposit: 2.75165254936,
  },
];
for (const c of SMALL_UNBACKED) {
  const inputs = {
    ...healthy,
    depositedUsd: c.deposit,
    claimedLiquidityUsd: c.claim,
    coverage: c.deposit / c.claim,
  };
  check(`THIN fires for ${c.label}`, V.thin(inputs) === true);
  check(
    `and the verdict is THIN for ${c.label}`,
    V.decideVerdict({ inputs, canAccuse: true, canAccuseToken: true }) === 'THIN',
  );
}

check(
  'a small claim with adequate backing is still CONSISTENT',
  V.decideVerdict({
    inputs: {
      ...healthy,
      depositedUsd: 500,
      claimedLiquidityUsd: 1000,
      coverage: 0.5,
    },
    canAccuse: true,
    canAccuseToken: true,
  }) === 'CONSISTENT',
);
check(
  'exactly 10% coverage is not THIN',
  V.thin({ ...healthy, depositedUsd: 100, claimedLiquidityUsd: 1000, coverage: 0.1 }) === false,
);
check(
  'a zero claim is not THIN, because there is no positive claim to back',
  V.thin({ ...healthy, depositedUsd: 0, claimedLiquidityUsd: 0, coverage: 0 }) === false,
);

// ── DRAINED ─────────────────────────────────────────────────────────────────

console.log('');
console.log('DRAINED - THE MONEY WAS THERE AND IS GONE');
console.log('-'.repeat(68));

/** A pool that was drained: funded once, empty now, with the transaction. */
const drainedPool = {
  ...healthy,
  depositedUsd: 31.968725,
  coverage: 31.968725 / 136_463_783.5643,
  quotePriceUsd: 1,
  hasDrainEvent: true,
  peakDepositedUsd: 25_012.325376,
};

check('a drained pool is DRAINED', V.drained(drainedPool) === true);
check(
  'and the verdict is DRAINED',
  V.decideVerdict({ inputs: drainedPool, canAccuse: true, canAccuseToken: true }) === 'DRAINED',
);

// The three ways it must NOT fire.
check(
  'a pool that was never funded is not DRAINED',
  V.drained({ ...drainedPool, peakDepositedUsd: 7.236896 }) === false,
);
check(
  'a pool with no drain event is not DRAINED',
  V.drained({ ...drainedPool, hasDrainEvent: false }) === false,
);
check(
  'a pool that still holds its money is not DRAINED',
  V.drained({ ...drainedPool, depositedUsd: 500_000 }) === false,
);

// THE 2026-12-10 DEFECT: the peak valued at the CURRENT price of a
// non-dollar quote.
check(
  'a pool quoted in a NON-dollar token is not DRAINED, because its peak is valued at today\'s price',
  V.drained({ ...drainedPool, quotePriceUsd: 250 }) === false,
  'the peak would be inflated 250-fold by the current price',
);
check(
  'a pool quoted in a non-dollar token falls through to the weaker charge',
  V.decideVerdict({
    inputs: { ...drainedPool, quotePriceUsd: 250 },
    canAccuse: true,
    canAccuseToken: true,
  }) === 'FAKE_LIQUIDITY',
);
check(
  'a dollar stable quoted at $0.98 still counts as dollars',
  V.quoteIsUsdDenominated(0.98) === true,
);
check(
  'a dollar stable quoted at $1.02 still counts as dollars',
  V.quoteIsUsdDenominated(1.02) === true,
);
check(
  'a token quoted at $1.20 does NOT count as dollars',
  V.quoteIsUsdDenominated(1.2) === false,
);

// The measured calibrations from the published receipts.
const CALIBRATION = [
  {
    label: 'native BAT - genuinely drained',
    peakUsd: 25_012.325376,
    quotePriceUsd: 1,
    expect: true,
  },
  {
    label: 'the look-alike "USDT" - born empty',
    peakUsd: 3.176210845104735,
    quotePriceUsd: 1,
    expect: false,
  },
  {
    label: 'the BCH trap - genuinely drained',
    peakUsd: 12_377.708440689985,
    quotePriceUsd: 1,
    expect: true,
  },
];
for (const c of CALIBRATION) {
  const got = V.drained({
    ...drainedPool,
    peakDepositedUsd: c.peakUsd,
    quotePriceUsd: c.quotePriceUsd,
  });
  check(`the calibration holds: ${c.label}`, got === c.expect, `got ${got}, expected ${c.expect}`);
}

// ── FAKE_LIQUIDITY ──────────────────────────────────────────────────────────

console.log('');
console.log('FAKE_LIQUIDITY - THE MONEY IS NOT THERE');
console.log('-'.repeat(68));

/** The measured BAT trap: $136,463,783 advertised, $31.97 deposited. */
const fakePool = {
  ...healthy,
  depositedUsd: 31.968725,
  coverage: 31.968725 / 136_463_783.5643,
};

check('a pool with $31.97 behind a $136M claim is FAKE', V.fake(fakePool) === true);
check(
  'a pool holding $1,500 behind a huge claim is NOT fake - it has depth',
  V.fake({ ...fakePool, depositedUsd: 1_500 }) === false,
);
check(
  'a pool with 1% coverage is NOT fake - the ratio alone does not accuse',
  V.fake({ ...fakePool, depositedUsd: 1_364_637.835643 }) === false,
);

// ── NO_DEPTH ────────────────────────────────────────────────────────────────

console.log('');
console.log('NO_DEPTH - THERE IS NO DEPTH TO TRADE AGAINST');
console.log('-'.repeat(68));

/** A pool with a real route whose impact field came back at its worst. */
const noDepthPool = {
  ...healthy,
  depositedUsd: 9.616416,
  coverage: 9.616416 / 49_597_315.6522,
  impactSevere: true,
  quoteUsable: true,
};

check('a pool with $9.62 behind a $49.6M claim is NO_DEPTH', V.noDepth(noDepthPool) === true);

// THE 2026-12-10 DEFECT: the old predicate was
// `deposited < $10,000 && claimed > $100,000`, which is satisfied by a pool
// holding $9,999 behind a $100,001 claim.
check(
  'a pool holding $9,999 behind a $100,001 claim is NOT NO_DEPTH',
  V.noDepth({
    ...noDepthPool,
    depositedUsd: 9_999,
    coverage: 9_999 / 100_001,
  }) === false,
  '10% coverage and a 10x overstatement are not "no depth"',
);
check(
  'a pool holding $500 behind a $100,001 claim IS NO_DEPTH (2% coverage, 200x overstated)',
  V.noDepth({ ...noDepthPool, depositedUsd: 500, coverage: 500 / 100_001 }) === true,
);
check(
  'a pool holding $2,500 behind a $100,001 claim IS NO_DEPTH (2.5% coverage, 40x overstated)',
  V.noDepth({ ...noDepthPool, depositedUsd: 2_500, coverage: 2_500 / 100_001 }) === true,
);
check(
  'a pool with a healthy impact field is not NO_DEPTH',
  V.noDepth({ ...noDepthPool, impactSevere: false }) === false,
);
check(
  'a pool with no deposit evidence is not NO_DEPTH',
  V.noDepth({ ...noDepthPool, hasDepositEvidence: false }) === false,
);

// The two floors are the SAME boundary expressed twice (coverage < 5% and
// overstatement >= 20x are reciprocals), and the code applies both so the
// rule reads the same way whichever number a reader has in front of them.
// This pins the equivalence: a reader who checks one and not the other must
// get the same answer, and a mutation to either one must be visible.
console.log('');
console.log('THE TWO NO_DEPTH FLOORS ARE THE SAME BOUNDARY');
console.log('-'.repeat(68));

let floorsAgree = true;
let floorDetail = '';
for (const claim of [100_001, 1_000_000, 49_597_315.6522, 136_463_783.5643]) {
  for (const deposit of [0.001, 0.5, 2, 500, 2_500, 9_999, 50_000]) {
    const coverage = deposit / claim;
    const overstatement = claim / Math.max(deposit, 0.01);
    const byCoverage = coverage < V.NO_DEPTH_MAX_COVERAGE;
    const byOverstatement = overstatement > V.NO_DEPTH_MIN_OVERSTATEMENT;
    if (byCoverage !== byOverstatement) {
      floorsAgree = false;
      floorDetail = `claim ${claim} deposit ${deposit}: coverage says ${byCoverage}, overstatement says ${byOverstatement}`;
      break;
    }
  }
  if (!floorsAgree) break;
}
check(
  'the coverage ceiling and the overstatement floor agree on every measured case',
  floorsAgree,
  floorDetail,
);
check(
  'the coverage ceiling is the reciprocal of the overstatement floor',
  Math.abs(1 / V.NO_DEPTH_MAX_COVERAGE - V.NO_DEPTH_MIN_OVERSTATEMENT) < 1e-9,
  `1/${V.NO_DEPTH_MAX_COVERAGE} vs ${V.NO_DEPTH_MIN_OVERSTATEMENT}`,
);

// ── WHY BOTH FLOORS ARE APPLIED, WHEN THEY LOOK REDUNDANT ───────────────────
//
// For a well-formed input, `coverage < 5%` and `overstatement >= 20x` are
// the same statement. They are NOT the same statement when `coverage` is a
// STALE or WRONG field.
//
// `coverage` arrives as a number the caller computed; the overstatement is
// recomputed HERE from the two raw balances. If the two ever disagree - a
// caller that passed the coverage of a different pool, a rounding slip, a
// field left over from another measurement - the overstatement check is the
// one that catches it, because it reads the money and not the summary.
//
// So a receipt whose coverage says 1% but whose balances say a 10x
// overstatement must NOT be NO_DEPTH. Without the second floor it would be.
const staleCoverage = {
  ...noDepthPool,
  claimedLiquidityUsd: 100_001,
  depositedUsd: 9_999,
  coverage: 0.01, // stale: says 1%
  // the balances say 100,001 / 9,999 = 10.001x, which is NOT enough
};

check(
  'a STALE coverage field does not make a pool NO_DEPTH when the balances say 10x',
  V.noDepth(staleCoverage) === false,
  'the overstatement floor is the check that reads the money rather than the summary',
);
check(
  'the same pool with an HONEST coverage field is also not NO_DEPTH',
  V.noDepth({ ...staleCoverage, coverage: 9_999 / 100_001 }) === false,
);
check(
  'a pool whose balances really do overstate 20x IS NO_DEPTH, whatever the coverage field says',
  V.noDepth({ ...staleCoverage, depositedUsd: 500, coverage: 0.01 }) === true,
);

// ── the gate decides whether an accusation is issued ────────────────────────

console.log('');
console.log('THE GATE DOWNGRADES AN ACCUSATION');
console.log('-'.repeat(68));

check(
  'a fake pool with the gate shut becomes UNBACKED_LIQUIDITY',
  V.decideVerdict({ inputs: fakePool, canAccuse: false, canAccuseToken: false }) ===
    'UNBACKED_LIQUIDITY',
);
check(
  'a fake pool with the pool gate open but the token gate shut becomes UNBACKED_LIQUIDITY',
  V.decideVerdict({ inputs: fakePool, canAccuse: true, canAccuseToken: false }) ===
    'UNBACKED_LIQUIDITY',
);
check(
  'a drained pool with the pool gate open stays DRAINED (it needs no counterpart)',
  V.decideVerdict({ inputs: drainedPool, canAccuse: true, canAccuseToken: false }) === 'DRAINED',
);
check(
  'no deposit evidence is always UNKNOWN, whatever the gate says',
  V.decideVerdict({
    inputs: { ...healthy, hasDepositEvidence: false },
    canAccuse: true,
    canAccuseToken: true,
  }) === 'UNKNOWN',
);

// ── the order: DRAINED wins over FAKE_LIQUIDITY ─────────────────────────────

console.log('');
console.log('THE ORDER OF THE CHARGES');
console.log('-'.repeat(68));

check(
  'a pool that is both drained and fake is reported as DRAINED (the stronger, more specific fact)',
  V.decideVerdict({ inputs: drainedPool, canAccuse: true, canAccuseToken: true }) === 'DRAINED',
);
check(
  'a pool that is both fake and no-depth is reported as FAKE_LIQUIDITY',
  V.decideVerdict({
    inputs: { ...fakePool, impactSevere: true },
    canAccuse: true,
    canAccuseToken: true,
  }) === 'FAKE_LIQUIDITY',
);

// ── the thresholds are the ones the documents say ──────────────────────────

console.log('');
console.log('THE THRESHOLDS ARE THE ONES THE DOCUMENTS STATE');
console.log('-'.repeat(68));

check('the NO_DEPTH deposit floor is $10,000', V.NO_DEPTH_MAX_DEPOSIT_USD === 10_000);
check('the NO_DEPTH claim floor is $100,000', V.NO_DEPTH_MIN_CLAIM_USD === 100_000);
check('the NO_DEPTH coverage ceiling is 5%', V.NO_DEPTH_MAX_COVERAGE === 0.05);
check('the NO_DEPTH overstatement floor is 20x', V.NO_DEPTH_MIN_OVERSTATEMENT === 20);
check('the DRAINED peak floor is $100', V.MIN_DRAINED_PEAK_USD === 100);
check('the DRAINED current-balance ceiling is $100', V.MAX_DRAINED_DEPOSIT_USD === 100);
check('the DRAINED claim floor is $100,000', V.MIN_DRAINED_CLAIM_USD === 100_000);
check('the dollar-stable tolerance is 5%', V.USD_STABLE_PRICE_TOLERANCE === 0.05);
check('the FAKE coverage ceiling is 0.5%', V.FAKE_MAX_COVERAGE === 0.005);
check('the FAKE deposit floor is $1,000', V.FAKE_MAX_DEPOSIT_USD === 1_000);
check('the FAKE claim floor is $10,000', V.FAKE_MIN_CLAIM_USD === 10_000);
check('the THIN coverage ceiling is 10%', V.THIN_MAX_COVERAGE === 0.1);
check('THIN has no minimum dollar claim', V.THIN_MIN_CLAIM_USD === 0);
check('the NO_ROUTE deposit floor is $10,000', V.NO_ROUTE_MIN_DEPOSIT_USD === 10_000);

// ── every published receipt keeps its verdict ───────────────────────────────

console.log('');
console.log('EVERY PUBLISHED RECEIPT KEEPS ITS VERDICT');
console.log('-'.repeat(68));

// The published receipts were produced by the engine BEFORE these rules
// changed. The engine changes must not invalidate a published artefact -
// so the rules are re-applied to the published receipts' OWN numbers, and
// every one of them must still produce the verdict it was published with.
//
// The receipt carries the numbers the predicates read, so this is a real
// re-derivation, not a check of a label.
const { readFileSync, readdirSync } = await import('node:fs');
const receiptDir = join(ROOT, 'data', 'receipts');
const receiptFiles = readdirSync(receiptDir)
  .filter((f) => f.endsWith('.json'))
  .sort();

let reDerived = 0;
let disagreements = 0;
const detail = [];
for (const file of receiptFiles) {
  const r = JSON.parse(readFileSync(join(receiptDir, file), 'utf8'));
  const claimed = r.claimed?.liquidityUsd ?? 0;
  const deposited = r.real?.depositedUsd ?? 0;
  const coverage = r.real?.coverage ?? 0;
  const peak = r.real?.peakDepositedUsd ?? null;

  // The quote token's price is not in the receipt, so it is read from the
  // receipt's own evidence: every published receipt was quoted against
  // USDC, whose price is $1 by definition of the measurement.
  const quotePriceUsd = 1;

  const inputs = {
    hasDepositEvidence: true,
    quoteUsable: true,
    impactSevere: false,
    buyQuoteError: false,
    depositedUsd: deposited,
    claimedLiquidityUsd: claimed,
    coverage,
    quotePriceUsd,
    hasDrainEvent: !!r.real?.drainSignature,
    peakDepositedUsd: peak,
  };

  const isDrained = V.drained(inputs);
  const isFake = V.fake(inputs);
  const isNoDepth = V.noDepth(inputs);

  // The verdict the rules produce, ignoring the gate (the gate's decision
  // is recorded in the receipt itself, and the published rows that the gate
  // blocked are already published as UNBACKED_LIQUIDITY).
  let produced = 'CONSISTENT';
  if (isDrained) produced = 'DRAINED';
  else if (isFake) produced = 'FAKE_LIQUIDITY';
  else if (isNoDepth) produced = 'NO_DEPTH';
  else if (V.thin(inputs)) produced = 'THIN';

  const published = r.verdict;
  // A published UNBACKED_LIQUIDITY is the gate's doing, not the predicates'
  // doing, so it is compared against "an accusation was possible".
  if (published === 'UNBACKED_LIQUIDITY') {
    if (!isDrained && !isFake && !isNoDepth && !V.thin(inputs)) {
      disagreements++;
      detail.push(`${r.mint}: published UNBACKED_LIQUIDITY but no predicate fires`);
    }
    reDerived++;
    continue;
  }
  if (produced !== published) {
    disagreements++;
    detail.push(`${r.mint}: published ${published} but the rules produce ${produced}`);
  }
  reDerived++;
}

check(
  `all ${reDerived} published receipts keep their verdict under the new rules`,
  disagreements === 0,
  detail.slice(0, 4).join(' | '),
);

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the verdict predicates behave as the documents say they do');
