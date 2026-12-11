// verdicts.ts - the verdict predicates, as PURE functions.
//
// WHY THIS FILE EXISTS
//
// A verdict is the one thing this product says out loud, and three of the
// seven verdicts are ACCUSATIONS: FAKE_LIQUIDITY, NO_DEPTH and DRAINED.
// A mistake in one of them accuses a real project of being fake.
//
// Until this file existed, those predicates were inline in `buildReceipt`,
// which means:
//
//   • they could only be exercised by a LIVE build - a network call, an RPC
//     provider, a Jupiter quote, and a rate limit on top; and
//   • a test could only check them by GREPPING THE SOURCE TEXT for a
//     pattern, which proves the text is there and nothing about the
//     behaviour.
//
// MEASURED DEFECT, found in the 2026-12-10 audit. The DRAINED predicate had
// a real, serious hole - it valued a historical peak at the quote token's
// CURRENT price, so a pool quoted in SOL could clear the "$100 it was ever
// funded" floor on a number it never had - and the only test covering it
// (`scripts/test-drained-evidence.mjs`) read the source as a STRING. It
// would have kept passing after the hole was introduced.
//
// So the predicates live here, they take their inputs as arguments, and they
// are called with the same values the engine uses. The engine imports them;
// the test imports them; the mutation proof breaks them and shows the test
// notices. One implementation, three consumers, no drift.
//
// ── THE RULE THAT SHAPES EVERYTHING HERE ────────────────────────────────────
//
// A rule may only get STRONGER, never weaker, and a failure of evidence
// always means the weaker charge. The engine is built so that:
//
//   • no deposit evidence      -> UNKNOWN (we say nothing)
//   • the money is not there   -> UNBACKED_LIQUIDITY (a fact about a pool)
//   • the mint is canonical    -> UNBACKED_LIQUIDITY (never an accusation)
//   • the gate is shut         -> UNBACKED_LIQUIDITY (never an accusation)
//
// The three accusatory verdicts are only reachable when the money evidence
// is at its most extreme AND the identity gate is fully open.

/** The evidence a verdict predicate needs. Everything is a value, nothing is fetched. */
export interface VerdictInputs {
  /** a quote-side vault was located AND the quote token could be priced */
  hasDepositEvidence: boolean;
  /** the quote route produced output (it did not error) */
  quoteUsable: boolean;
  /** the quote's impact field came back at its worst (>= 0.95) */
  impactSevere: boolean;
  /** the quote API reported an error */
  buyQuoteError: boolean;
  /** the quote-side vault balance, valued in dollars */
  depositedUsd: number;
  /** the advertised liquidity, in dollars */
  claimedLiquidityUsd: number;
  /** deposited / claimed */
  coverage: number;
  /** the quote token's price in dollars */
  quotePriceUsd: number;
  /** the transaction history contains a drain event */
  hasDrainEvent: boolean;
  /** the highest quote-side balance the history ever showed, in dollars */
  peakDepositedUsd: number | null;
}

// ── the thresholds, each with the reason it exists ───────────────────────────

/**
 * NO_DEPTH's absolute floor.
 *
 * The on-chain quote-side reserve must be under this for the pool to have no
 * depth. A pool holding more than this has depth, whatever the ratio says.
 */
export const NO_DEPTH_MAX_DEPOSIT_USD = 10_000;

/** NO_DEPTH's absolute floor on the claim. Below this, the number is not worth a verdict. */
export const NO_DEPTH_MIN_CLAIM_USD = 100_000;

/**
 * NO_DEPTH's coverage ceiling.
 *
 * 5% of the advertised value is a small share. Above it, the pool is
 * funded enough that calling it "no depth" is a stronger claim than the
 * evidence supports.
 */
export const NO_DEPTH_MAX_COVERAGE = 0.05;

/**
 * NO_DEPTH's overstatement floor.
 *
 * The claim must overstate the reserve by MORE than this factor. Without
 * it, a pool holding $9,999 behind a $100,001 claim (10% coverage, a 10x
 * overstatement) would be reported as NO_DEPTH - and it has $9,999 of real
 * money behind it.
 *
 * ── WHY BOTH, WHEN THEY ARE THE SAME BOUNDARY ───────────────────────────────
 *
 * For a positive deposit, `coverage < 0.05` and `overstatement > 20` are
 * the SAME statement written twice: coverage is deposited/claimed, and
 * overstatement is claimed/deposited, so one is the reciprocal of the other.
 * The code applies BOTH, and that is deliberate:
 *
 *   • a reader checking the receipt sees "coverage" and can check 5% in
 *     their head; and
 *   • a reader checking the prose sees "20x overstated" and can check the
 *     factor in their head.
 *
 * Applying both means the rule reads the same way whichever number the
 * reader has in front of them, and it means a mutation to EITHER one is
 * caught by the test. The equivalence is pinned by
 * `scripts/test-verdict-predicates.mjs` rather than left as an accident.
 *
 * The `Math.max(depositedUsd, 0.01)` clamp is the one place they differ:
 * for a vault that is empty to the cent, coverage is 0 while the
 * overstatement is computed against a cent rather than against zero (which
 * would be a division by zero).
 */
export const NO_DEPTH_MIN_OVERSTATEMENT = 20;

/**
 * DRAINED's "it was ever funded" floor.
 *
 * The same $100 the survival study uses to call a pool "alive", so the two
 * studies agree on what "the money was there" means.
 */
export const MIN_DRAINED_PEAK_USD = 100;

/** DRAINED's current-balance ceiling: the vault must be empty now. */
export const MAX_DRAINED_DEPOSIT_USD = 100;

/** DRAINED's absolute floor on the claim. */
export const MIN_DRAINED_CLAIM_USD = 100_000;

/**
 * How far from $1 a quote token may price and still count as dollars.
 *
 * A dollar stable is worth about $1 today and was worth about $1 then, so
 * valuing a historical peak with its current price is accurate to within a
 * fraction of a percent. 5% covers the observed depegs of USDC and USDT.
 */
export const USD_STABLE_PRICE_TOLERANCE = 0.05;

/** FAKE_LIQUIDITY's coverage ceiling: half a percent of the claim is real. */
export const FAKE_MAX_COVERAGE = 0.005;

/** FAKE_LIQUIDITY's absolute depth floor. */
export const FAKE_MAX_DEPOSIT_USD = 1_000;

/** FAKE_LIQUIDITY's absolute claim floor. */
export const FAKE_MIN_CLAIM_USD = 10_000;

/** THIN's coverage ceiling: under 10% of the claim is real money. */
export const THIN_MAX_COVERAGE = 0.1;

/**
 * THIN has no minimum dollar claim.
 *
 * MEASURED DEFECT, found in the 2026-12-12 continuation audit. The old
 * floor was $10,000, so a positive claim below that floor could not be
 * THIN. Three published rows fell through the gap and were called
 * CONSISTENT even though their deposits were effectively zero:
 *
 *   $27.82 claimed  ->  $0.000000063 deposited  (0.000000226% coverage)
 *   $1,393.27       ->  $0.023 deposited        (0.00168% coverage)
 *   $1,420.30       ->  $2.75 deposited         (0.194% coverage)
 *
 * That contradicted the published definition of CONSISTENT ("the claim is
 * backed") and gave a reader false reassurance. A claim is a claim at every
 * size: if less than 10% of it is real money, it is THIN. The floor is zero,
 * which means the predicate requires a positive claim and nothing more.
 */
export const THIN_MIN_CLAIM_USD = 0;

/** NO_ROUTE's deposit floor: the money IS there. */
export const NO_ROUTE_MIN_DEPOSIT_USD = 10_000;

/** NO_ROUTE's claim floor. */
export const NO_ROUTE_MIN_CLAIM_USD = 100_000;

// ── the predicates ───────────────────────────────────────────────────────────

/**
 * NO_DEPTH - the pool advertises depth it does not have.
 *
 * Requires ALL of:
 *   • a real route exists (the quote succeeded) and the quote's impact field
 *     is at its worst, AND
 *   • the on-chain quote-side reserve is genuinely tiny, AND
 *   • the claim is not merely LARGER than the reserve but larger by a
 *     margin, AND
 *   • the reserve is a small share of the claim.
 *
 * The impact field's value is recorded exactly as the quote API reported it.
 * We never assert what it MEANS - only that it came back at that number, and
 * that the on-chain reserve agrees. Two channels must corroborate each other,
 * or there is no verdict.
 */
export function noDepth(x: VerdictInputs): boolean {
  return (
    x.hasDepositEvidence &&
    x.impactSevere &&
    x.depositedUsd < NO_DEPTH_MAX_DEPOSIT_USD &&
    x.claimedLiquidityUsd > NO_DEPTH_MIN_CLAIM_USD &&
    x.coverage < NO_DEPTH_MAX_COVERAGE &&
    x.claimedLiquidityUsd / Math.max(x.depositedUsd, 0.01) > NO_DEPTH_MIN_OVERSTATEMENT
  );
}

/**
 * NO_ROUTE - the money IS there, but no router can reach it.
 *
 * This is NOT an accusation against the token: the pool is funded. It is a
 * finding about the ROUTER, and it is exactly the kind of thing an
 * aggregator's bug bounty pays for.
 */
export function noRoute(x: VerdictInputs): boolean {
  return (
    x.hasDepositEvidence &&
    !x.quoteUsable &&
    x.buyQuoteError &&
    x.depositedUsd >= NO_ROUTE_MIN_DEPOSIT_USD &&
    x.claimedLiquidityUsd > NO_ROUTE_MIN_CLAIM_USD
  );
}

/**
 * Is the quote token priced in DOLLARS?
 *
 * The curve stores token QUANTITIES, not historical dollar values: a point
 * says "the quote vault held 0.5 SOL", not "it held $12". The peak is
 * therefore valued with the quote token's CURRENT price. For a dollar stable
 * (USDC, USDT) that is exact to within a fraction of a percent, because the
 * token is worth about $1 today and was worth about $1 then.
 *
 * For any other quote token it is NOT exact, and the error is in the
 * dangerous direction: SOL quoted at today's $250 makes a peak that was
 * really worth $5 look like $1,250, and the pool would clear the $100 "it
 * was ever funded" floor on a number it never had.
 *
 * So DRAINED - the verdict that says "this pool HAD money and it was taken"
 * - is only issued when the historical peak is valued in dollars. A pool
 * quoted in anything else falls through to FAKE_LIQUIDITY, which is the
 * weaker charge ("it advertises money it does not have") and is correct
 * about the money either way. A weaker charge, never a stronger one.
 */
export function quoteIsUsdDenominated(quotePriceUsd: number): boolean {
  return Math.abs(quotePriceUsd - 1) <= USD_STABLE_PRICE_TOLERANCE;
}

/**
 * DRAINED - the money was there and is gone.
 *
 * Requires a positive signal that money left (a drain event we can point
 * at), not merely a small balance. A pool that was born empty is
 * FAKE_LIQUIDITY; a pool that was robbed is DRAINED, and the receipt links
 * the transaction that emptied it.
 *
 * AND IT REQUIRES THAT THE POOL WAS EVER FUNDED, IN DOLLARS.
 *
 * MEASURED DEFECT, found on 2026-12-09. A pool advertising $16,600,032 with
 * $3.16 in its quote vault was reported as DRAINED - with the headline
 * "Pool drained to $3.16 while still advertising $16.60M" - and its own
 * timeline showed a peak deposit of $7.23. It was never funded. It was BORN
 * EMPTY, which is FAKE_LIQUIDITY, and the receipt's headline was contradicted
 * by the receipt's own evidence a few lines below it.
 *
 * The calibration is measured, not guessed. The native BAT pool - a genuine
 * DRAINED - peaked at $20,520. The born-empty pool peaked at $7.23.
 *
 * MEASURED DEFECT, found on 2026-12-10: the peak is valued with the quote
 * token's CURRENT price, so a non-dollar quote could manufacture the
 * "$100 it was ever funded" evidence. The USD-denomination floor closes it.
 */
export function drained(x: VerdictInputs): boolean {
  return (
    x.hasDepositEvidence &&
    x.depositedUsd < MAX_DRAINED_DEPOSIT_USD &&
    x.claimedLiquidityUsd > MIN_DRAINED_CLAIM_USD &&
    x.hasDrainEvent &&
    quoteIsUsdDenominated(x.quotePriceUsd) &&
    (x.peakDepositedUsd ?? 0) >= MIN_DRAINED_PEAK_USD
  );
}

/**
 * FAKE_LIQUIDITY - the advertised liquidity is essentially not there.
 *
 * The hard, on-chain-only test, and it needs BOTH halves:
 *
 *   - coverage < 0.5%  - less than half a percent of the advertised value is
 *     backed by real money in the quote-side vault, AND
 *   - deposited < $1,000 - the quote-side vault holds less than $1,000 in
 *     total.
 *
 * The absolute floor matters as much as the ratio: a ratio alone would
 * equally accuse a $39,000 pool holding $124 (0.3% coverage) AND a
 * $136,000,000 pool holding $23. Both are fake, and they are fake for the
 * same reason, which is "there is no money", not "the ratio is small".
 *
 * Measured on live pools:
 *   BAT (native)   $136,104,312 claim ->      $23.53  = 0.000017%  -> FAKE
 *   BAT trap #2    $1,099,765,355 claim ->      $22.06  = 0.0000020% -> FAKE
 *   CHZ (fake A)        $48,925,026 claim ->       $9.62  = 0.000019% -> FAKE
 *   GRASS             $242,698 claim ->   $15,600.34  = 6.43%       -> THIN
 *   YZY           $37,992,428 claim ->  $1,535,634.52  = 4.04%       -> THIN
 *   OUSD          $18,741,848 claim -> $12,663,732.85  = 67.6%       -> CONSISTENT
 *   JUP            $1,571,103 claim ->   $851,139.75  = 54.2%       -> CONSISTENT
 *
 * The gap between 0.32% and 4% is more than an order of magnitude wide. Any
 * threshold in between separates the traps from every honest pool we have
 * ever measured, and we chose 0.5% because it is the least aggressive value
 * that still isolates the traps.
 *
 * The rule is stated as a BALANCE, not as an ability. "There is less than
 * $1,000 of quote-side depth" is what we measured. "The pool cannot absorb a
 * single $1 trade" is a statement about what a trade would cost, which
 * depends on the price path, the route and the impact field we deliberately
 * do not interpret here. MEASURED DEFECT, found in the 2026-12-10 audit: the
 * old wording claimed an ability we had not measured.
 */
export function fake(x: VerdictInputs): boolean {
  return (
    x.hasDepositEvidence &&
    x.coverage < FAKE_MAX_COVERAGE &&
    x.depositedUsd < FAKE_MAX_DEPOSIT_USD &&
    x.claimedLiquidityUsd > FAKE_MIN_CLAIM_USD
  );
}

/**
 * THIN - a fact, not an accusation.
 *
 * Less than 10% of the advertised value is real money. This is NOT proof of
 * wrongdoing: a constant-product AMM naturally becomes one-sided when the
 * price moves, and we measured a perfectly tradable pool at 4%. We publish
 * it because a trader needs to know: "the headline number is mostly not
 * cash, and here is how much is actually there."
 *
 * The rule applies to every positive claim. There used to be a $10,000
 * claim floor, which let three small claims with almost no deposit be
 * published as CONSISTENT. See `THIN_MIN_CLAIM_USD`.
 */
export function thin(x: VerdictInputs): boolean {
  return x.hasDepositEvidence && x.coverage < THIN_MAX_COVERAGE && x.claimedLiquidityUsd > THIN_MIN_CLAIM_USD;
}

/**
 * The verdict, from the predicates and the gate.
 *
 * The ORDER is the rule, and it is not cosmetic:
 *
 *   1. no evidence            -> UNKNOWN
 *   2. DRAINED                -> the money was there and is gone (pool fact)
 *   3. FAKE_LIQUIDITY         -> the money is not there (token-level claim)
 *   4. NO_DEPTH               -> the depth is not there (token-level claim)
 *   5. any accusation, gate shut -> UNBACKED_LIQUIDITY (the pool finding)
 *   6. NO_ROUTE               -> the router could not reach funded money
 *   7. THIN                   -> most of the claim is inventory
 *   8. otherwise              -> CONSISTENT
 *
 * `canAccuse` opens DRAINED (a pool and a transaction need no counterpart);
 * `canAccuseToken` opens FAKE_LIQUIDITY and NO_DEPTH (a claim about the
 * token's own market needs a NAMED counterpart to name).
 */
export function decideVerdict(x: {
  inputs: VerdictInputs;
  canAccuse: boolean;
  canAccuseToken: boolean;
}): 'UNKNOWN' | 'DRAINED' | 'FAKE_LIQUIDITY' | 'NO_DEPTH' | 'UNBACKED_LIQUIDITY' | 'NO_ROUTE' | 'THIN' | 'CONSISTENT' {
  const { inputs, canAccuse, canAccuseToken } = x;
  const isDrained = drained(inputs);
  const isFake = fake(inputs);
  const isNoDepth = noDepth(inputs);
  const accusation = isFake || isDrained || isNoDepth;

  if (!inputs.hasDepositEvidence) return 'UNKNOWN';
  if (isDrained && canAccuse) return 'DRAINED';
  if (isFake && canAccuseToken) return 'FAKE_LIQUIDITY';
  if (isNoDepth && canAccuseToken) return 'NO_DEPTH';
  if (accusation) return 'UNBACKED_LIQUIDITY';
  if (noRoute(inputs)) return 'NO_ROUTE';
  if (thin(inputs)) return 'THIN';
  return 'CONSISTENT';
}
