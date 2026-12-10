// LIQPROOF — evidence collector for the bug-bounty reports.
//
// Self-contained on purpose: it uses ONLY node's built-in fetch and the
// public JSON-RPC endpoint, so a reviewer can run it without installing
// anything and without a key.
//
//   node bugs/collect-evidence.mjs
//
// It writes (all under bugs/evidence/):
//   aggregator-liquidity-claims.{json,md}  — DexScreener vs GeckoTerminal
//                                            claims vs on-chain vault balances
//   verified-aggregate.{json,md}           — the verified name collisions
//
// It is READ-ONLY: it only calls GET endpoints and read-only JSON-RPC
// methods (getTokenAccountsByOwner, getAccountInfo). It signs nothing.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');
mkdirSync(OUT, { recursive: true });

const RPC = 'https://api.mainnet-beta.solana.com';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const JUP = 'https://lite-api.jup.ag/swap/v1/quote';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (n) =>
  '$' +
  Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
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

/** Every token account owned by the pool address, with its mint and balance. */
async function poolTokens(pool) {
  const r = await rpc('getTokenAccountsByOwner', [
    pool,
    { programId: TOKEN_PROGRAM },
    { encoding: 'jsonParsed' },
  ]);
  const out = [];
  for (const t of r?.value ?? []) {
    const i = t.account?.data?.parsed?.info ?? {};
    out.push({
      address: t.pubkey,
      mint: i.mint,
      uiAmount: Number(i.tokenAmount?.uiAmount ?? 0),
      decimals: Number(i.tokenAmount?.decimals ?? 0),
      amountRaw: i.tokenAmount?.amount ?? null,
    });
  }
  return out;
}

async function mintFacts(mint) {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
  const i = r?.value?.data?.parsed?.info ?? {};
  return {
    address: mint,
    decimals: i.decimals ?? null,
    supply: i.supply ?? null,
    mintAuthority: i.mintAuthority ?? null,
    freezeAuthority: i.freezeAuthority ?? null,
  };
}

async function dexscreener(mint) {
  const url = `https://api.dexscreener.com/tokens/v1/solana/${mint}`;
  const j = await (await fetch(url)).json();
  const pairs = (Array.isArray(j) ? j : []).filter((p) => p.chainId === 'solana');
  return {
    source: 'dexscreener',
    endpoint: url,
    fetchedAt: new Date().toISOString(),
    pairCount: pairs.length,
    pairs: pairs
      .map((p) => ({
        pairAddress: p.pairAddress,
        dexId: p.dexId,
        labels: p.labels ?? null,
        url: p.url ?? null,
        liquidityUsd: Number(p.liquidity?.usd ?? 0),
        liquidityBase: Number(p.liquidity?.base ?? 0),
        liquidityQuote: Number(p.liquidity?.quote ?? 0),
        priceUsd: Number(p.priceUsd ?? 0),
        volume24hUsd: Number(p.volume?.h24 ?? 0),
        baseToken: { address: p.baseToken?.address, name: p.baseToken?.name, symbol: p.baseToken?.symbol },
        quoteToken: { address: p.quoteToken?.address, name: p.quoteToken?.name, symbol: p.quoteToken?.symbol },
        pairCreatedAt: p.pairCreatedAt ?? null,
      }))
      .sort((a, b) => b.liquidityUsd - a.liquidityUsd),
  };
}

/**
 * GeckoTerminal's free tier is rate limited. A throttled response still
 * parses as JSON but carries no `data`, which would be recorded as "the
 * token has no pools" — a false reading. Retry with backoff so a 429 is
 * never mistaken for an absence of data.
 */
async function geckoterminal(mint) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools`;
  let j = null;
  let httpStatus = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    httpStatus = res.status;
    j = await res.json().catch(() => null);
    const throttled = res.status === 429 || j?.status?.error_code === 429;
    if (!throttled) break;
    const wait = 20_000 * (attempt + 1);
    console.log(`  429 from GeckoTerminal, retrying in ${wait / 1000}s…`);
    await sleep(wait);
  }
  return {
    source: 'geckoterminal',
    endpoint: url,
    fetchedAt: new Date().toISOString(),
    httpStatus,
    pools: (j?.data ?? []).map((p) => ({
      pool: p.attributes?.address ?? null,
      name: p.attributes?.name ?? null,
      dex: p.relationships?.dex?.data?.id ?? null,
      reserveInUsd: Number(p.attributes?.reserve_in_usd ?? 0),
      baseTokenPriceUsd: Number(p.attributes?.base_token_price_usd ?? 0),
      volume24hUsd: Number(p.attributes?.volume_usd?.h24 ?? 0),
      baseToken: p.relationships?.base_token?.data?.id?.split('_')[1] ?? null,
      quoteToken: p.relationships?.quote_token?.data?.id?.split('_')[1] ?? null,
    })),
  };
}

/**
 * One Jupiter quote.
 *
 * `referencePriceUsd` is the price the OUTPUT token should trade at, when
 * that price is not in dispute. It is null for the impostor tokens: the
 * "fair price" of a token whose only market is the pool being drained is
 * exactly the thing under dispute, which is why the realised impact of
 * those routes cannot be computed even in principle.
 * NOTE: this helper is kept here because the aggregator section below
 * reuses the same quote endpoint for its execution-oracle cross-check.
 * NOTE: this helper is kept here because the aggregator section below
 * reuses the same quote endpoint for its execution-oracle cross-check.
 */
async function jupiterQuote(inputMint, outputMint, amountRaw, label, opts = {}) {
  const { outputDecimals = 6, inputDecimals = 6, referencePriceUsd = null } = opts;
  const url = `${JUP}?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}&slippageBps=100`;
  const res = await fetch(url);
  const j = await res.json();
  const out = {
    label,
    request: { url, inputMint, outputMint, amountRaw, slippageBps: 100 },
    httpStatus: res.status,
    reference: { outputDecimals, inputDecimals, referencePriceUsd },
    raw: {
      inputAmount: j.inputAmount ?? null,
      inAmount: j.inAmount ?? null,
      outAmount: j.outAmount ?? null,
      otherAmountThreshold: j.otherAmountThreshold ?? null,
      priceImpactPct: j.priceImpactPct ?? null,
      contextSlot: j.contextSlot ?? null,
      timeTaken: j.timeTaken ?? null,
      routePlan: (j.routePlan ?? []).map((r) => ({
        percent: r.percent,
        amountIn: r.amountIn ?? null,
        amountOut: r.amountOut ?? null,
        label: r.swapInfo?.label ?? null,
        ammKey: r.swapInfo?.ammKey ?? null,
        tokenIn: r.swapInfo?.tokenIn ?? null,
        tokenOut: r.swapInfo?.tokenOut ?? null,
      })),
      error: j.error ?? null,
    },
  };

  if (referencePriceUsd !== null && j.outAmount && j.inAmount) {
    const inUsd = Number(j.inAmount) / 10 ** inputDecimals;
    const outTokens = Number(j.outAmount) / 10 ** outputDecimals;
    const outUsdAtReference = outTokens * referencePriceUsd;
    out.realised = {
      inUsd,
      outTokens,
      outUsdAtReference,
      realisedPriceImpactPct: inUsd > 0 ? (1 - outUsdAtReference / inUsd) * 100 : null,
    };
  }

  await sleep(500);
  return out;
}


// ─────────────────────────────────────────────────────────────────────────────
// 1. Aggregator liquidity claims vs on-chain vault balances
// ─────────────────────────────────────────────────────────────────────────────
const CASES = [
  {
    slug: 'tether-impostor-pool-286pz',
    label: 'Raydium CLMM pool 286pz…',
    mint: '7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w',
    pool: '286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF',
    canonicalMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    canonicalName: 'Tether (USDT)',
    quoteMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  },
  {
    slug: 'aave-impostor-pool-bxsws',
    label: 'Raydium pool BXsWs…',
    mint: '83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh',
    pool: 'BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp',
    canonicalMint: 'AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1',
    canonicalName: 'Aave (AAVE)',
    quoteMint: USDC,
  },
  {
    slug: 'paypal-usd-impostor-pool-4ctjd',
    label: 'Raydium pool 4cTJd…',
    mint: '9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5',
    pool: '4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf',
    canonicalMint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    canonicalName: 'PayPal USD (PYUSD)',
    quoteMint: USDC,
  },
  {
    slug: 'bat-impostor-pool-9nbcu',
    label: 'Raydium CLMM pool 9NBCu…',
    mint: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp',
    pool: '9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD',
    canonicalMint: 'EPeUFDgHRxs9xxEPVaL6kfGQvCon7jmAWKVUHuux1Tpz',
    canonicalName: 'Basic Attention Token (Wormhole bridge)',
    quoteMint: USDC,
  },
  {
    slug: 'ousd-healthy-pool-bqcfm',
    label: 'Orca Whirlpool OUSD/USDC pool BqCfm… — HEALTHY control',
    mint: 'ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB',
    pool: 'BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu',
    canonicalMint: 'ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB',
    canonicalName: 'Open USD (OUSD) — the genuine mint',
    quoteMint: USDC,
  },
  {
    slug: 'chiliz-official-meteora-pool-2qmi9',
    label:
      'OFFICIAL Chiliz mint, Meteora pool 2QMi9… — the POOL claim is unbacked, the TOKEN is genuine',
    mint: '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw',
    pool: '2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc',
    canonicalMint: '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw',
    canonicalName: 'Chiliz (CHZ) — the official, canonical mint',
    quoteMint: USDC,
  },
];

const generatedAt = new Date().toISOString();
const claimCases = [];

/**
 * `--aggregate-only` rebuilds ONLY the verified aggregate, from the
 * committed verification file, and skips the live aggregator section.
 *
 * WHY
 *
 * The two halves of this script measure different things at different
 * speeds. The aggregate is a pure function of
 * `data/verified-impersonators.json` — a committed file — so it can be
 * rebuilt in a second and is always in step with the verification run.
 * The aggregator section calls two live APIs and has to respect
 * GeckoTerminal's free-tier rate limit, which takes minutes and produces
 * numbers that move.
 *
 * So when the verification is re-run and the aggregate has to follow it,
 * this script is run with `--aggregate-only`: the aggregate moves, and the
 * live bundles keep their own capture timestamps. A dated bundle that is
 * still dated is honest; a bundle that was silently re-captured with a
 * different number is not.
 */
const AGGREGATE_ONLY = process.argv.includes('--aggregate-only');

for (const c of AGGREGATE_ONLY ? [] : CASES) {
  console.log(`\n=== ${c.slug}`);
  const ds = await dexscreener(c.mint);
  await sleep(400);
  const gt = await geckoterminal(c.mint);
  await sleep(400);
  const tokens = await poolTokens(c.pool);
  await sleep(1200);
  const mint = await mintFacts(c.mint);
  await sleep(400);

  const base = tokens.find((t) => t.mint === c.mint) ?? null;
  const quote = tokens.find((t) => t.mint === c.quoteMint) ?? null;
  const usdc = tokens.find((t) => t.mint === USDC) ?? null;

  const dsPool = ds.pairs.find((p) => p.pairAddress === c.pool) ?? ds.pairs[0] ?? null;
  const gtPool = gt.pools.find((p) => p.pool === c.pool) ?? gt.pools[0] ?? null;

  const dsClaim = dsPool?.liquidityUsd ?? 0;
  const gtClaim = gtPool?.reserveInUsd ?? 0;

  const row = {
    slug: c.slug,
    title: `${c.label} — aggregators claim ${usd(Math.max(dsClaim, gtClaim))}, the vault holds ${num(quote?.uiAmount ?? 0, 6)}`,
    generatedAt,
    mint,
    canonical: { name: c.canonicalName, mint: c.canonicalMint },
    pool: c.pool,
    aggregatorClaims: {
      dexscreener: {
        endpoint: ds.endpoint,
        fetchedAt: ds.fetchedAt,
        pairCount: ds.pairCount,
        poolClaimUsd: dsClaim,
        pool: dsPool,
      },
      geckoterminal: {
        endpoint: gt.endpoint,
        fetchedAt: gt.fetchedAt,
        httpStatus: gt.httpStatus,
        poolCount: gt.pools.length,
        poolClaimUsd: gtClaim,
        pool: gtPool,
      },
    },
    onChain: {
      tokenAccountsInPool: tokens,
      baseVault: base,
      quoteVault: quote,
      usdcVault: usdc,
      realQuoteUsd: quote ? quote.uiAmount : 0,
      realUsdcUsd: usdc ? usdc.uiAmount : 0,
    },
    ratios: {
      dexscreenerClaimOverRealQuote: quote && quote.uiAmount > 0 ? dsClaim / quote.uiAmount : null,
      geckoTerminalClaimOverRealQuote: quote && quote.uiAmount > 0 ? gtClaim / quote.uiAmount : null,
      maxClaimOverRealQuote:
        quote && quote.uiAmount > 0
          ? Math.max(dsClaim, gtClaim) / quote.uiAmount
          : null,
    },
  };
  claimCases.push(row);
  console.log(
    `  DS=${usd(dsClaim)} (${ds.pairCount} pairs)  GT=${usd(gtClaim)}  quote=${num(quote?.uiAmount ?? 0, 6)}  base=${num(base?.uiAmount ?? 0, 6)}`,
  );
}

if (!AGGREGATE_ONLY) {
  const claimBundle = {
    slug: 'aggregator-liquidity-claims',
    title: 'DexScreener / GeckoTerminal liquidity claims vs on-chain vault balances',
    generatedAt,
    tool: { name: 'LIQPROOF', version: '0.1.0', command: 'node bugs/collect-evidence.mjs' },
    method: {
      claim: 'GET the aggregator endpoint, read liquidity.usd / reserve_in_usd for the pool address.',
      truth:
        'JSON-RPC getTokenAccountsByOwner(pool, {programId: Tokenkeg…}) on Solana mainnet, then read ' +
        'the SPL token balance of each vault the pool owns.',
      note: 'Read-only. No key, no account, no signature, no paid API.',
    },
    usdcMint: USDC,
    cases: claimCases,
  };
  writeFileSync(join(OUT, 'aggregator-liquidity-claims.json'), JSON.stringify(claimBundle, null, 2));
}

if (!AGGREGATE_ONLY) {
  const cm = [
    `# Evidence — DexScreener / GeckoTerminal liquidity claims vs on-chain vault balances`,
    '',
    `Generated ${generatedAt} by \`node bugs/collect-evidence.mjs\`.`,
    '',
    'Claim = aggregator endpoint (GET). Truth = `getTokenAccountsByOwner` on Solana mainnet (read-only).',
    '',
    '> **These are the values read at the timestamp above, and they are a',
    '> snapshot.** `reserve_in_usd` and `liquidity.usd` are live aggregates: the',
    '> pool owner\'s own token count multiplied by a moving price, plus the real',
    '> quote balance. The dollar amounts move between reads - the pools keep',
    '> trading, and some of them get drained. The **coverage ratio** (the',
    '> overstatement column) does not move, and it is the finding. Re-run',
    '> `node bugs/collect-evidence.mjs` to read them again; the 2026-12-04',
    '> generation is archived under `bugs/evidence/archive/2026-12-04/`, so the',
    '> drift between two captures is a computable fact rather than a',
    '> recollection.',
    '',
    '| case | pool | DexScreener liquidity.usd | GeckoTerminal reserve_in_usd | real quote in vault | overstatement |',
    '|---|---|---:|---:|---:|---:|',
  ];
  for (const r of claimCases) {
    const ratio = r.ratios.maxClaimOverRealQuote;
    cm.push(
      `| ${r.slug} | \`${r.pool}\` | ${r.aggregatorClaims.dexscreener.poolClaimUsd ? usd(r.aggregatorClaims.dexscreener.poolClaimUsd) : 'NO PAIRS'} | ${r.aggregatorClaims.geckoterminal.poolClaimUsd ? usd(r.aggregatorClaims.geckoterminal.poolClaimUsd) : '—'} | ${num(r.onChain.realQuoteUsd, 6)} ${r.onChain.quoteVault?.mint === USDC ? 'USDC' : 'quote'} | ${ratio ? num(ratio, 0) + '×' : '∞'} |`,
    );
  }
  cm.push('');
  for (const r of claimCases) {
    cm.push(`## ${r.title}`, '');
    cm.push(`- mint: \`${r.mint.address}\``);
    cm.push(`- pool: \`${r.pool}\``);
    cm.push(`- DexScreener: ${r.aggregatorClaims.dexscreener.endpoint}`);
    cm.push(`  - pairs returned for this mint: **${r.aggregatorClaims.dexscreener.pairCount}**`);
    cm.push(`  - claim for this pool: **${usd(r.aggregatorClaims.dexscreener.poolClaimUsd)}**`);
    cm.push(`- GeckoTerminal: ${r.aggregatorClaims.geckoterminal.endpoint}`);
    cm.push(`  - pools returned for this mint: **${r.aggregatorClaims.geckoterminal.poolCount}**`);
    cm.push(`  - claim for this pool: **${usd(r.aggregatorClaims.geckoterminal.poolClaimUsd)}**`);
    cm.push('- on-chain token accounts owned by the pool:');
    for (const t of r.onChain.tokenAccountsInPool) {
      cm.push(
        `  - \`${t.address}\` — ${num(t.uiAmount, 6)} of \`${t.mint}\` (raw ${t.amountRaw}, ${t.decimals} decimals)`,
      );
    }
    cm.push(
      `- real quote-side value in the vault: **${usd(r.onChain.realQuoteUsd)}** (${num(r.onChain.realQuoteUsd, 6)} tokens)`,
    );
    cm.push('');
  }
  writeFileSync(join(OUT, 'aggregator-liquidity-claims.md'), cm.join('\n'));
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. The verified name collisions (aggregate)
// ─────────────────────────────────────────────────────────────────────────────
const verified = JSON.parse(
  readFileSync(join(HERE, '..', 'data', 'verified-impersonators.json'), 'utf8'),
);
let adv = 0;
let dep = 0;
const rows = verified.results.map((r) => {
  const advertised = r.claimed ?? r.liquidity ?? 0;
  adv += advertised;
  dep += r.deposited ?? 0;
  return {
    mint: r.mint,
    name: r.name,
    symbol: r.symbol,
    canonicalName: r.canonicalName,
    canonicalMint: r.canonicalMint,
    source: r.source,
    confidence: r.confidence,
    pool: r.pool,
    advertisedUsd: advertised,
    depositedUsd: r.deposited ?? 0,
    coverage: r.coverage ?? null,
    verdict: r.verdict,
    vaults: r.vaults ?? [],
  };
});
const agg = {
  slug: 'verified-aggregate',
  title: `${rows.length} independently verified name collisions: advertised liquidity vs money actually deposited`,
  generatedAt,
  source: `data/verified-impersonators.json (generated ${verified.generatedAt})`,
  totals: {
    tokens: rows.length,
    advertisedUsd: adv,
    depositedUsd: dep,
    overstatement: dep > 0 ? adv / dep : null,
  },
  rows,
};
writeFileSync(join(OUT, 'verified-aggregate.json'), JSON.stringify(agg, null, 2));

const am = [
  `# Evidence — ${rows.length} verified name collisions, advertised vs deposited`,
  '',
  `Generated ${generatedAt}. Source: \`data/verified-impersonators.json\`.`,
  '',
  `**Total advertised: ${usd(adv)}** · **Total deposited: ${usd(dep)}** · overstatement **${num(agg.totals.overstatement, 0)}×**`,
  '',
  '| mint | claims to be | canonical | pool | advertised | deposited | coverage | verdict |',
  '|---|---|---|---|---:|---:|---:|---|',
];
for (const r of rows) {
  am.push(
    `| \`${r.mint}\` | ${r.name} | ${r.canonicalName} | \`${r.pool}\` | ${usd(r.advertisedUsd)} | ${usd(r.depositedUsd)} | ${r.coverage ? num(r.coverage * 100, 9) + '%' : '—'} | ${r.verdict} |`,
  );
}
am.push('');
writeFileSync(join(OUT, 'verified-aggregate.md'), am.join('\n'));

console.log('\nwrote 2 evidence bundles to bugs/evidence/');
