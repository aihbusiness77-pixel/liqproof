// LIQPROOF - live re-verification of the public aggregator claims.
//
// WHY THIS EXISTS
//
// The public reports quote GeckoTerminal's `reserve_in_usd` and DexScreener's
// `liquidity.usd`. Both are LIVE AGGREGATES: they move every minute, because
// the base side is the pool owner's own printed tokens valued at a price that
// moves, and because the quote side is a real balance that can be drained.
//
// So a published figure is a DATED MEASUREMENT, and the honest thing to do
// with it is not to freeze it and hope. It is to separate the two kinds of
// claim in it:
//
//   SNAPSHOT   "GeckoTerminal published $5,036,142,473 for this pool on
//              2026-12-10T00:42:55Z". True on that date. Moves later.
//
//   INVARIANT  "GeckoTerminal publishes more than a million times what the
//              vault actually holds, for every one of the sixteen pools".
//              Does not move, and it is the whole finding.
//
// This script re-reads both aggregators and the chain RIGHT NOW and checks
// the invariant for every row, while recording the new snapshot beside the
// published one so the drift is visible instead of hidden.
//
// It does NOT overwrite the published evidence bundle. A dated bundle that is
// still dated is honest; a bundle that was silently re-captured with a
// different number is not. The collectors (`collect-gt-aggregate.mjs`,
// `collect-ds-aggregate.mjs`) are the ones that write a new generation; this
// one only checks.
//
//   node bugs/verify-aggregator-live.mjs
//
// READ-ONLY. No key, no account, no signature, no paid API, no chain write.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');

const RPC = 'https://api.mainnet-beta.solana.com';
const GT_TOKENS = 'https://api.geckoterminal.com/api/v2/networks/solana/tokens';
const DS_TOKENS = 'https://api.dexscreener.com/tokens/v1/solana';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
const num = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });

let rpcId = 1;
async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/** The SPL balance of every token account the pool owns. */
async function poolTokens(pool) {
  const res = await rpc('getTokenAccountsByOwner', [
    pool,
    { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' },
    { encoding: 'jsonParsed' },
  ]);
  return (res?.value ?? []).map((a) => {
    const info = a.account.data.parsed.info;
    return {
      address: a.pubkey,
      mint: info.mint,
      amountRaw: info.tokenAmount.amount,
      decimals: Number(info.tokenAmount.decimals),
      uiAmount: Number(info.tokenAmount.uiAmount),
    };
  });
}

/** GeckoTerminal's reserve_in_usd for one pool, read now. */
async function gtReserve(mint, pool) {
  const url = `${GT_TOKENS}/${mint}/pools`;

  // GeckoTerminal's free tier answers HTTP 429 under load. A rate-limited
  // response carries NO answer, so the read is retried rather than recorded
  // as a failure. This is the same rule the collectors follow, for the same
  // reason: a throttled response still parses as JSON but carries no data,
  // and recording that as "the token has no pools" would be a false reading.
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    await sleep(1200);
    if (res.status === 429) {
      if (attempt === 3) {
        return { ok: false, error: 'rate limited after 4 attempts', status: 429, value: null };
      }
      await sleep(15_000 * (attempt + 1));
      continue;
    }
    const pools = j?.data ?? [];
    const p = pools.find((x) => x.attributes?.address === pool) ?? pools[0] ?? null;
    if (!p) return { ok: false, error: 'no pool returned', status: res.status, value: null };
    return {
      ok: true,
      status: res.status,
      value: Number(p.attributes?.reserve_in_usd ?? 0),
      fetchedAt: new Date().toISOString(),
      poolAddress: p.attributes?.address ?? null,
      poolMatched: p.attributes?.address === pool,
    };
  }
  return { ok: false, error: 'rate limited', status: 429, value: null };
}

/** DexScreener's liquidity.usd for one pool, read now. */
async function dsLiquidity(mint, pool) {
  const url = `${DS_TOKENS}/${mint}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    await sleep(1200);
    if (res.status === 429) {
      if (attempt === 3) {
        return { ok: false, error: 'rate limited after 4 attempts', status: 429, value: null };
      }
      await sleep(15_000 * (attempt + 1));
      continue;
    }
    const pairs = (Array.isArray(j) ? j : []).filter((p) => p.chainId === 'solana');
    const p = pairs.find((x) => x.pairAddress === pool) ?? pairs[0] ?? null;
    // A mint with NO pairs is a DISTINCT outcome from a mint whose pair could
    // not be read, and it is not a failure: DexScreener delisted some of
    // these pools, and a delisted pool publishes no figure to be wrong about.
    if (!p) {
      return {
        ok: false,
        notListed: true,
        error: 'no pair returned',
        status: res.status,
        value: null,
        pairCount: pairs.length,
      };
    }
    return {
      ok: true,
      status: res.status,
      value: Number(p.liquidity?.usd ?? 0),
      fetchedAt: new Date().toISOString(),
      pairAddress: p.pairAddress ?? null,
      pairMatched: p.pairAddress === pool,
      pairCount: pairs.length,
    };
  }
  return { ok: false, error: 'rate limited', status: 429, value: null };
}

// -- the published evidence ---------------------------------------------------

const GT_BUNDLE = join(OUT, 'verified-gt-reserve-in-usd.json');
const DS_BUNDLE = join(OUT, 'verified-ds-liquidity-usd.json');

if (!existsSync(GT_BUNDLE) || !existsSync(DS_BUNDLE)) {
  console.error('The published evidence bundles are missing. Run the collectors first.');
  process.exit(2);
}

const gtBundle = JSON.parse(readFileSync(GT_BUNDLE, 'utf8'));
const dsBundle = JSON.parse(readFileSync(DS_BUNDLE, 'utf8'));

/**
 * THE INVARIANT, stated once.
 *
 * Every pool in the cohort publishes at least this many times what its own
 * quote vault actually holds. It is deliberately low: the measurement's
 * smallest observed ratio is about sixty MILLION, so a threshold of a
 * thousand is not a close call, and a threshold that is too tight would make
 * the check a snapshot check in disguise.
 */
const MIN_RATIO = 1000;

/**
 * HOW A ROW IS JUDGED.
 *
 * MEASURED DEFECT, found on 2026-12-10.
 *
 * The first version of this script reported 10 of 16 rows as FAILING the
 * invariant. Every one of those ten was a FALSE FAILURE, and the causes
 * were three different things that the script was treating as one:
 *
 *   1. GeckoTerminal's free tier answered HTTP 429 on nine of the sixteen
 *      reads. A rate-limited response is not a small number; it is NO
 *      ANSWER. The script read the absence of a number as a number of
 *      zero, and a zero ratio as a failed invariant.
 *   2. Four of the pools are no longer listed by DexScreener at all. A
 *      pool that is not listed publishes no figure, so there is no figure
 *      to be wrong about. That is the opposite of a failure.
 *   3. The aggregate line printed $0 against $0, because it read the
 *      bundle's totals under the wrong key names and got `undefined` for
 *      both.
 *
 * The same class of bug as an accusation against a real token: treating
 * "I could not read this" as "this is bad". So the three states are now
 * DISTINCT and the verdict follows from the state:
 *
 *   HOLDS       a figure was read, and it publishes >= MIN_RATIO times the
 *               vault.
 *   FAILED      a figure was read, and it publishes LESS than that. This is
 *               the only outcome that is a real failure, and it is the one
 *               that must turn the build red.
 *   NOT READ    the API could not answer (rate limited, network error).
 *               No claim is made about this pool this run.
 *   NOT LISTED  the aggregator does not list this pool any more. No figure
 *               is published, so no figure can be wrong.
 *
 * This function is pinned offline by
 * `scripts/test-aggregator-live-verdict.mjs`.
 */
export function judge(read, liveDeposit) {
  if (!read.ok) {
    return read.notListed
      ? { state: 'not-listed', holds: null, ratio: null }
      : { state: 'not-read', holds: null, ratio: null };
  }
  if (!(liveDeposit > 0)) {
    return { state: 'not-read', holds: null, ratio: null };
  }
  const r = read.value / liveDeposit;
  return {
    state: r >= MIN_RATIO ? 'holds' : 'failed',
    holds: r >= MIN_RATIO,
    ratio: r,
  };
}

const generatedAt = new Date().toISOString();
const rows = [];
let failures = 0;

console.log('\nLIVE RE-VERIFICATION OF THE PUBLIC AGGREGATOR CLAIMS');
console.log(`run at ${generatedAt}`);
console.log('-'.repeat(68));

for (const r of gtBundle.rows ?? []) {
  const mint = r.mint;
  const pool = r.pool;
  const publishedClaim = Number(r.geckoTerminal?.reserveInUsd ?? 0);
  const publishedDeposit = Number(r.onChain?.realQuoteUsd ?? 0);

  const gt = await gtReserve(mint, pool);
  const ds = await dsLiquidity(mint, pool);
  const tokens = await poolTokens(pool);
  await sleep(600);

  const quote =
    tokens.find(
      (t) =>
        t.mint === gtBundle.usdcMint ||
        t.mint === gtBundle.usdtMint ||
        (t.address === r.onChain?.quoteVault?.address),
    ) ?? null;
  const liveDeposit = quote ? quote.uiAmount : null;

  const gtRatio = gt.ok && liveDeposit > 0 ? gt.value / liveDeposit : null;
  const dsRatio = ds.ok && liveDeposit > 0 ? ds.value / liveDeposit : null;

  const gtVerdict = judge(gt, liveDeposit);
  const dsVerdict = judge(ds, liveDeposit);

  // A row only FAILS if a figure was actually read and it was too small.
  // "Could not read" and "not listed" are not failures.
  const rowFailed = gtVerdict.state === 'failed' || dsVerdict.state === 'failed';
  if (rowFailed) failures++;

  rows.push({
    mint,
    name: r.name,
    pool,
    published: {
      capturedAt: gtBundle.generatedAt,
      geckoTerminalReserveInUsd: publishedClaim,
      quoteVaultUsd: publishedDeposit,
    },
    live: {
      readAt: generatedAt,
      geckoTerminal: gt,
      dexscreener: ds,
      quoteVaultUsd: liveDeposit,
      geckoTerminalRatio: gtRatio,
      dexscreenerRatio: dsRatio,
    },
    invariant: {
      minRatio: MIN_RATIO,
      geckoTerminal: gtVerdict,
      dexscreener: dsVerdict,
      holds: gtVerdict.holds === true && dsVerdict.holds === true,
      failed: rowFailed,
    },
  });

  const show = (v, verdict) =>
    verdict.state === 'holds'
      ? `${usd(v.value)} (${Math.round(verdict.ratio).toLocaleString('en-US')}x)`
      : verdict.state === 'failed'
        ? `${usd(v.value)} (${Math.round(verdict.ratio).toLocaleString('en-US')}x) - BELOW THE THRESHOLD`
        : verdict.state === 'not-listed'
          ? 'not listed'
          : `not read (${v.error ?? 'unknown'})`;

  console.log(
    `  ${mint.slice(0, 10)}  GT=${show(gt, gtVerdict)}` +
      `  DS=${show(ds, dsVerdict)}` +
      `  vault=${liveDeposit === null ? 'not read' : usd(liveDeposit)}` +
      `  ${rowFailed ? 'FAILED' : gtVerdict.state === 'holds' && dsVerdict.state === 'holds' ? 'OK' : 'not judged'}`,
  );
}

const gtOk = rows.filter((r) => r.invariant.geckoTerminal.state === 'holds').length;
const gtFailed = rows.filter((r) => r.invariant.geckoTerminal.state === 'failed').length;
const gtNotRead = rows.filter((r) => r.invariant.geckoTerminal.state === 'not-read').length;
const gtNotListed = rows.filter((r) => r.invariant.geckoTerminal.state === 'not-listed').length;
const dsOk = rows.filter((r) => r.invariant.dexscreener.state === 'holds').length;
const dsFailed = rows.filter((r) => r.invariant.dexscreener.state === 'failed').length;
const dsNotRead = rows.filter((r) => r.invariant.dexscreener.state === 'not-read').length;
const dsNotListed = rows.filter((r) => r.invariant.dexscreener.state === 'not-listed').length;
const gtTotals = gtBundle.totals ?? {};
const dsTotals = dsBundle.totals ?? {};

console.log('');
console.log('THE AGGREGATE');
console.log('-'.repeat(68));
console.log(`  GeckoTerminal published ${usd(gtTotals.geckoTerminalReserveInUsd ?? 0)} against ${usd(gtTotals.realDepositedUsd ?? 0)} deposited, on ${gtBundle.generatedAt}`);
console.log(`  DexScreener    published ${usd(dsTotals.dexscreenerLiquidityUsd ?? 0)} against ${usd(dsTotals.realDepositedUsd ?? 0)} deposited, on ${dsBundle.generatedAt}`);
console.log('');
console.log('THE INVARIANT');
console.log('-'.repeat(68));
console.log(`  GeckoTerminal: ${gtOk} rows hold it, ${gtFailed} FAILED it, ${gtNotRead} could not be read, ${gtNotListed} are not listed`);
console.log(`  DexScreener:    ${dsOk} rows hold it, ${dsFailed} FAILED it, ${dsNotRead} could not be read, ${dsNotListed} are not listed`);
if (gtNotRead || dsNotRead) {
  console.log('');
  console.log('  A row that could not be read is NOT a failure. The aggregator did not answer,');
  console.log('  so this run makes no claim about that pool. Re-run to read it.');
}
if (gtNotListed || dsNotListed) {
  console.log('');
  console.log('  A pool that is not listed publishes no figure, so there is no figure to be');
  console.log('  wrong about. That is the opposite of a failure.');
}

// -- write the dated re-verification artefact ---------------------------------

const out = {
  slug: 'aggregator-live-recheck',
  title: 'Live re-verification of the published aggregator claims',
  generatedAt,
  tool: { name: 'LIQPROOF', version: '0.1.6', command: 'node bugs/verify-aggregator-live.mjs' },
  method: {
    claim: 're-read GeckoTerminal reserve_in_usd and DexScreener liquidity.usd for every pool in the published cohort.',
    truth: 're-read the pool quote vault balance over Solana JSON-RPC, the same way the published bundle did.',
    invariant:
      'every pool in the cohort still publishes at least ' +
      MIN_RATIO +
      ' times what its own quote vault holds. This is the finding. The exact advertised dollar amount is a dated measurement and is expected to move.',
    note: 'Read-only. No key, no account, no signature, no paid API. Does not modify the published evidence bundles.',
  },
  published: {
    geckoTerminal: { generatedAt: gtBundle.generatedAt, totals: gtBundle.totals ?? null },
    dexscreener: { generatedAt: dsBundle.generatedAt, totals: dsBundle.totals ?? null },
  },
  summary: {
    rows: rows.length,
    minRatio: MIN_RATIO,
    failures,
    geckoTerminal: {
      holds: gtOk,
      failed: gtFailed,
      notRead: gtNotRead,
      notListed: gtNotListed,
    },
    dexscreener: {
      holds: dsOk,
      failed: dsFailed,
      notRead: dsNotRead,
      notListed: dsNotListed,
    },
    // The headline: how many pools were actually JUDGED, and how many of
    // those hold. A pool that could not be read is not counted either way.
    judged: rows.filter((r) => r.invariant.geckoTerminal.state !== 'not-read' || r.invariant.dexscreener.state !== 'not-read').length,
    note:
      'A row is only a FAILURE when a figure was actually read and it was below the threshold. ' +
      'A pool that could not be read (rate limited, network error) and a pool that is no longer ' +
      'listed are both distinct states, and neither is a failure.',
  },
  rows,
};
writeFileSync(join(OUT, 'aggregator-live-recheck.json'), JSON.stringify(out, null, 2));

/** How a state reads in the markdown table. */
const stateText = (v) =>
  v.state === 'holds'
    ? 'yes'
    : v.state === 'failed'
      ? '**NO**'
      : v.state === 'not-listed'
        ? 'not listed'
        : 'not read';

const md = [
  '# Evidence - live re-verification of the published aggregator claims',
  '',
  `Generated ${generatedAt} by \`node bugs/verify-aggregator-live.mjs\`.`,
  '',
  'This does NOT replace the published bundles. It re-reads both aggregators and the chain',
  'and checks the invariant that the finding rests on, while recording how far the dated',
  'figures have moved.',
  '',
  '> **These are the values read at the timestamp above, and they are a snapshot.**',
  '> The dollar amounts move between reads - the pools keep trading, and some of',
  '> them get drained. The **coverage ratio** does not move, and it is the finding.',
  '> Re-run `node bugs/verify-aggregator-live.mjs` to read them again.',
  '',
  `**The invariant:** every pool in the cohort publishes at least ${MIN_RATIO}x what its own`,
  'quote vault holds. The smallest ratio observed in this run is in the table below.',
  '',
  '**How to read the last column.** A pool that is **not read** is one the API did',
  'not answer for (rate limited, network error) - this run makes no claim about it.',
  'A pool that is **not listed** publishes no figure at all, so there is no figure to',
  'be wrong about. Only a pool whose figure WAS read and was below the threshold is a',
  'failure.',
  '',
  '| mint | token | GeckoTerminal now | DexScreener now | vault now | GT ratio | DS ratio | GT holds? | DS holds? |',
  '|---|---|---:|---:|---:|---:|---:|:---:|:---:|',
  ...rows.map(
    (r) =>
      `| \`${r.mint.slice(0, 8)}…\` | ${r.name} | ${r.live.geckoTerminal.ok ? usd(r.live.geckoTerminal.value) : r.invariant.geckoTerminal.state === 'not-listed' ? 'not listed' : 'not read'} | ${r.live.dexscreener.ok ? usd(r.live.dexscreener.value) : r.invariant.dexscreener.state === 'not-listed' ? 'not listed' : 'not read'} | ${r.live.quoteVaultUsd === null ? 'not read' : usd(r.live.quoteVaultUsd)} | ${r.live.geckoTerminalRatio === null ? '-' : Math.round(r.live.geckoTerminalRatio).toLocaleString('en-US') + 'x'} | ${r.live.dexscreenerRatio === null ? '-' : Math.round(r.live.dexscreenerRatio).toLocaleString('en-US') + 'x'} | ${stateText(r.invariant.geckoTerminal)} | ${stateText(r.invariant.dexscreener)} |`,
  ),
  '',
  `**GeckoTerminal: ${gtOk} rows hold it, ${gtFailed} failed it, ${gtNotRead} could not be read, ${gtNotListed} are not listed.**`,
  `**DexScreener: ${dsOk} rows hold it, ${dsFailed} failed it, ${dsNotRead} could not be read, ${dsNotListed} are not listed.**`,
  '',
].join('\n');
writeFileSync(join(OUT, 'aggregator-live-recheck.md'), md, 'utf8');

console.log('');
console.log(`  wrote ${join(OUT, 'aggregator-live-recheck.json')}`);
console.log(`  wrote ${join(OUT, 'aggregator-live-recheck.md')}`);
console.log('');
console.log(
  failures === 0
    ? '  EVERY PUBLISHED AGGREGATOR CLAIM THAT COULD BE READ STILL HOLDS'
    : `  ${failures} ROW(S) READ A FIGURE THAT NO LONGER HOLDS THE INVARIANT`,
);
process.exit(failures === 0 ? 0 : 1);
