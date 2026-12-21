// Falsifiability harness: run LIQPROOF over a labelled set.
//
// A tool that flags everything is worthless. This proves precision AND recall.
//
// ── THE MOST IMPORTANT ROW IN THIS FILE ─────────────────────────────────────
//
// `6eftxVbSA…` was originally in the TRAP list, labelled "CHZ copycat B".
// It is the OFFICIAL Chiliz mint — listed in Chiliz's own documentation,
// mapped by CoinGecko, priced live by Jupiter, with an active custodial
// mint and freeze authority. A scanner that calls the official Chiliz token
// fake is a scanner nobody should trust, and publishing that claim would
// have destroyed the product's credibility on day one.
//
// So it now sits here, in the "must NOT be accused" set, with an explicit
// expected verdict of UNBACKED_LIQUIDITY: the pool's advertised number IS
// unbacked (that part is real), but we say so about the POOL and never
// about the TOKEN. That distinction is the whole point.
//
// Every case now declares THREE things:
//   expect    — the exact verdict we require
//   forbidden — verdicts that would be a failure even if `expect` matched
//   canonical — what the canonical resolver must conclude
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';
import { impactTag } from '../dist/util.js';
import { derivedLabel } from './claim-label.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const rpc = new RpcPool({ verbose: false });

/** Verdicts that accuse a token of being fake. */
const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

const CASES = [
  // ── the traps: on-chain evidence must catch them ─────────────────────────
  {
    mint: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp',
    label: 'BAT impostor #1',
    labelSuffix: 'claim',
    expect: 'FAKE_LIQUIDITY',
    canonical: 'impersonator',
    set: 'TRAP',
  },
  {
    mint: 'CqjaL6XvobYG8D4Ty3cjtxw3ZyYfmAf3ggWnyyv2S4FB',
    label: 'BAT impostor #2',
    labelSuffix: 'claim',
    expect: 'FAKE_LIQUIDITY',
    canonical: 'impersonator',
    set: 'TRAP',
  },
  {
    mint: '9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy',
    label: 'Chiliz impostor',
    labelSuffix: 'claim',
    expect: 'FAKE_LIQUIDITY',
    canonical: 'impersonator',
    set: 'TRAP',
  },

  // ── the safety case: a REAL project we must not accuse ───────────────────
  {
    mint: '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw',
    label: 'CHILIZ (official, must not accuse)',
    expect: 'UNBACKED_LIQUIDITY',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    canonical: 'canonical',
    set: 'SAFE',
  },

  // ── the bluechips ────────────────────────────────────────────────────────
  {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    label: 'JUP (bluechip)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    label: 'BONK (bluechip)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    label: 'PYTH (bluechip)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    label: 'JTO (bluechip)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'Hg5Ja55T5wESq4vyFoiVCMeHXtGyVA69X2UHq8hgpump',
    label: 'baton (real pump.fun)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'EPeUFDgHRxs9xxEPVaL6kfGQvCon7jmAWKVUHuux1Tpz',
    label: 'BAT bridged (Wormhole)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },

  // ── the hard ones. These used to produce false positives and they now
  //    define where the verdict rules stop. ────────────────────────────────
  {
    mint: 'DrZ26cKJDksVRWib3DVVsjo9eeXccc7hKhDJviiYEEZY',
    label: 'YZY (96% self, tradable)',
    expect: 'THIN',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB',
    label: 'OUSD (quote impact max, pool funded)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs',
    label: 'GRASS (4% coverage, thin)',
    expect: 'THIN',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },
  {
    mint: 'A1KLoBrKBde8Ty9qtNQUtq3C2ortoC3u7twggz7sEto6',
    label: 'USDY (stablecoin, healthy)',
    expect: 'CONSISTENT',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    set: 'CLEAN',
  },

  // ── the trap we found on 2026-12-04 at 09:25 ──────────────────────────────
  //
  // A Raydium CLMM pool created at 08:58 with 10,000,000 tokens and 5,100
  // USDT, and drained 27 minutes later in ONE transaction. GeckoTerminal
  // still advertised $1.91 BILLION for it on 2026-12-04; DexScreener showed
  // $0.19.
  //
  // The claim figure in the label below is DERIVED from the measurement, not
  // typed: the aggregator's number moves with the token's price, and a typed
  // label goes stale the first time the pool is re-measured.
  //
  // This case needs the transaction history, because the difference between
  // DRAINED and FAKE_LIQUIDITY is exactly the evidence we publish: the
  // signature of the transaction that took the money.
  //
  // REMOVED 2026-12-21: the pool ENGkoidj2... was a TRAP while GeckoTerminal
  // advertised about $1.76 billion for a vault holding a millionth of a
  // dollar. CoinGecko resynced it after our report (confirmed 2026-12-16,
  // re-read 2026-12-21 at $0.16), so the advertised number is now consistent
  // with the chain and there is no trap left to catch - the case measured
  // THIN, not DRAINED. Keeping it with a DRAINED expectation would be a test
  // asserting a defect that no longer exists.

  // ── the mistake we made and the rule that now prevents it ────────────────
  //
  // We once audited USDT on a pool where USDT was only the QUOTE token — a
  // pool whose reserve had been drained — and published USDT as holding
  // $0.00 of liquidity. The pool was the problem; USDT was the innocent
  // counterparty, and the honest $40-billion USDT market was made to look
  // like a scam.
  //
  // The rule: a receipt audits a pool where the mint is the BASE token.
  // This case asserts the invariant, not a fixed verdict — USDT may be
  // CONSISTENT on one day and UNKNOWN on another (UNKNOWN is the honest
  // answer for an AMM whose vault layout we have not verified), but it must
  // never be accused, and it must never be measured on a counterparty pool.
  {
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    label: 'USDT (never accuse, base-side)',
    forbidden: ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'],
    expectOrientation: 'base',
    set: 'CLEAN',
  },
];

console.log('');
console.log('  LIQPROOF FALSIFIABILITY HARNESS');
console.log('  ' + '─'.repeat(128));
console.log(
  `  ${'set'.padEnd(7)} ${'label'.padEnd(34)} ${'verdict'.padEnd(19)} ${'claimed'.padStart(12)} ${'deposited'.padStart(11)} ${'cov'.padStart(10)} ${'self%'.padStart(8)} ${'oracle'.padEnd(13)} ${'canonical'.padEnd(12)} ${'orient'.padEnd(6)} ${'flags'}`,
);
console.log('  ' + '─'.repeat(128));

let tp = 0, fp = 0, tn = 0, fn = 0;
const rows = [];
let retriedCases = 0;

/**
 * Measure one case.
 *
 * The measurement reads a LIVE chain over a rate-limited free RPC, so a
 * verdict can be lost to the transport rather than to the engine. Measured
 * on 2026-12-08: the drained "BCH" case came back DRAINED in one run and
 * FAKE_LIQUIDITY in the next with identical code, because the endpoint the
 * pool had rotated to answers `getSignaturesForAddress` with an EMPTY array
 * instead of the pool's history — so the drain transaction could not be
 * linked, and the receipt said the weaker thing.
 *
 * A transient endpoint must not be allowed to decide a verdict, so a case
 * that does not match is measured again with a FRESH pool. The fresh pool
 * starts with an empty rate-governor state, so it tries the canonical
 * endpoint first instead of the one that was just degraded.
 *
 * The retry is never silent: the case is marked and counted.
 */
async function measure(item, pool, attempt) {
  const out = {
    verdict: 'ERROR',
    claimed: 0,
    deposited: 0,
    coverage: 0,
    self: 0,
    impact: undefined,
    canonical: '?',
    flags: '',
    orientation: '?',
    error: null,
  };
  try {
    const r = await buildReceipt(pool, item.mint, {
      includeCurve: item.includeCurve ?? false,
    });
    out.verdict = r.verdict;
    out.claimed = r.claimed.liquidityUsd;
    out.deposited = r.real.depositedUsd;
    out.coverage = r.real.coverage;
    out.self = r.real.selfDenominatedPct;
    // The quote API's impact field, recorded exactly as reported. It is a
    // WITNESS, never a judge: the verdict above never came from this number
    // on its own.
    out.impact =
      r.oracle.buyQuote && !r.oracle.buyQuote.error
        ? r.oracle.buyQuote.priceImpactPct
        : undefined;
    out.canonical = r.identity.canonical.status;
    out.flags = r.flags.join(',');
    out.orientation = r.audited?.orientation ?? '?';
  } catch (e) {
    out.verdict = `ERR:${String(e.message).slice(0, 24)}`;
    out.error = String(e.message).slice(0, 120);
  }
  void attempt;
  return out;
}

/** Does this measurement satisfy the case's own requirements? */
function satisfies(item, m) {
  const expectedOk = item.expect ? m.verdict === item.expect : true;
  const forbiddenHit = (item.forbidden ?? []).includes(m.verdict);
  // Every clean case must also resolve to a canonical token — if the
  // resolver cannot place a bluechip, that is a bug in the resolver, not a
  // licence to accuse it.
  const expectedCanonical = item.canonical ?? 'canonical';
  const canonicalOk =
    expectedCanonical === 'any' ? true : m.canonical === expectedCanonical;
  // …and a receipt must be measured on a pool where the audited mint is the
  // base token. A pool where the mint is only the counterparty says nothing
  // about the mint's own liquidity.
  const orientationOk = item.expectOrientation ? m.orientation === item.expectOrientation : true;
  const why = [];
  if (!expectedOk) why.push(`expected ${item.expect}`);
  if (forbiddenHit) why.push(`forbidden verdict ${m.verdict}`);
  if (!canonicalOk) why.push(`canonical expected ${expectedCanonical}, got ${m.canonical}`);
  if (!orientationOk) why.push(`orientation expected ${item.expectOrientation}, got ${m.orientation}`);
  return { ok: expectedOk && !forbiddenHit && canonicalOk && orientationOk, why };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const item of CASES) {
  let m = await measure(item, rpc, 1);
  let check = satisfies(item, m);
  let attempts = 1;

  // A case that does not match is measured again with a fresh pool. Three
  // tries is enough to walk past a 60-second endpoint block.
  while (!check.ok && attempts < 3) {
    attempts++;
    await sleep(1_500);
    m = await measure(item, new RpcPool({ verbose: false }), attempts);
    check = satisfies(item, m);
  }
  if (attempts > 1) retriedCases++;

  const verdict = m.verdict;
  const claimed = m.claimed;
  const deposited = m.deposited;
  const coverage = m.coverage;
  const self = m.self;
  const impact = m.impact;
  const canonical = m.canonical;
  const flags = m.flags;
  const orientation = m.orientation;
  const correct = check.ok;

  if (item.set === 'TRAP') correct ? tp++ : fn++;
  else correct ? tn++ : fp++;

  const mark = correct ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  const covPct =
    coverage < 0.0001 ? `${(coverage * 100).toPrecision(2)}%` : `${(coverage * 100).toFixed(1)}%`;
  // The label's claim figure is DERIVED from this row's own measurement, so
  // a label can never contradict the number printed beside it. It was typed
  // by hand once, and three labels went stale the first time the harness
  // re-measured a pool.
  const caseLabel = item.labelSuffix
    ? derivedLabel(item.label, item.labelSuffix, claimed)
    : item.label;
  console.log(
    `  ${item.set.padEnd(7)} ${caseLabel.padEnd(34).slice(0, 34)} ${verdict.padEnd(19)} ${claimed.toFixed(0).padStart(12)} ${deposited.toFixed(2).padStart(11)} ${covPct.padStart(10)} ${(self * 100).toFixed(2).padStart(7)}% ${impactTag(impact).padEnd(13)} ${canonical.padEnd(12)} ${orientation.padEnd(6)} ${flags.padEnd(24).slice(0, 24)}  ${mark}${attempts > 1 ? `  (retried x${attempts})` : ''}`,
  );
  if (!correct) {
    // `satisfies` already computed the reasons; re-deriving them here with
    // variables that do not exist in this scope was a crash on the FIRST
    // failing case (ReferenceError: expectedOk is not defined) - the failure
    // path had never been exercised because every case had always passed.
    // MEASURED, 2026-12-21, in CI.
    console.log(`          ↳ ${check.why.join('; ')}`);
  }
  rows.push({
    ...item,
    label: caseLabel,
    verdict,
    canonical,
    orientation,
    correct,
    measured: {
      claimedUsd: claimed,
      depositedUsd: deposited,
      coverage,
      selfDenominatedPct: self,
      impact,
      oracleTag: impactTag(impact),
      flags,
      attempts,
    },
  });
}

/**
 * The run, as a machine-readable file.
 *
 * The README publishes this run's numbers in a table. A table typed by hand
 * drifts from the run that produced it — that is how a number ends up in a
 * README that no run ever produced. So the run is written out, and the
 * README table is RENDERED from it by `scripts/render-readme-table.mjs`,
 * and CI checks the two still agree.
 *
 * The file is dated inside, so a reader can always tell which run it is.
 */
function writeRun() {
  const runPath = join(ROOT, 'data', 'falsifiability-run.json');
  writeFileSync(
    runPath,
    JSON.stringify(
      {
        version: '1.0',
        measuredAt: new Date().toISOString(),
        tool: 'LIQPROOF (read-only on-chain receipts)',
        method:
          'each labelled case is measured from Solana mainnet with a receipt; the label says what the verdict must be',
        summary: {
          trapsCaught: tp,
          trapsTotal: traps.length,
          falsePositives: fp,
          cleanTotal: cleans.length,
          cleanPassed: tn,
          precisionPct: tp + fp > 0 ? Number((tp / (tp + fp)) * 100 * 10) / 10 : null,
          recallPct: traps.length > 0 ? Number((tp / traps.length) * 100 * 10) / 10 : null,
          realProjectsProtected: rows.filter((r) => r.canonical === 'canonical').length,
          retriedCases,
        },
        rows: rows.map((r) => ({
          set: r.set,
          label: r.label,
          mint: r.mint,
          verdict: r.verdict,
          canonical: r.canonical,
          orientation: r.orientation,
          correct: r.correct,
          expected: r.expect,
          forbidden: r.forbidden ?? [],
          measured: r.measured,
        })),
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log(`  run written:      ${runPath}`);
}


const traps = CASES.filter((c) => c.set === 'TRAP');
const cleans = CASES.filter((c) => c.set !== 'TRAP');
console.log('  ' + '─'.repeat(128));
console.log(`  traps caught     ${tp}/${traps.length}`);
console.log(`  false positives  ${fp}/${cleans.length}`);
console.log(`  clean passed     ${tn}/${cleans.length}`);
console.log(
  `  precision        ${tp + tn > 0 ? (((tp / (tp + fp)) * 100).toFixed(1) + '%') : 'n/a'}   recall ${((tp / (tp + fn)) * 100).toFixed(1)}%`,
);
console.log(
  `  real projects protected  ${rows.filter((r) => r.canonical === 'canonical').length} (canonical resolved, never accused)`,
);
if (retriedCases > 0) {
  console.log(
    `  retried             ${retriedCases} case(s) — the free RPC was degraded and the case was measured again with a fresh pool`,
  );
}
console.log('');
console.log('  oracle = the quote API\'s impact field, recorded exactly as reported.');
console.log('  "max" = the field came back at its maximum. "not reported" = the quote');
console.log('  reported no impact at all. Neither is ever a verdict on its own.');
console.log('');

writeRun();

process.exit(fp > 0 ? 1 : 0);
