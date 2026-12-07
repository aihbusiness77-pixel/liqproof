// Evidence bundle generator for bug reports.
//
// Produces, for each reported finding:
//   bugs/evidence/<slug>.json   — every fact, with the raw RPC/quote values
//   bugs/evidence/<slug>.md     — a human-readable evidence sheet
//
// Everything here is reproducible: `node scripts/bundle-evidence.mjs`.
// The numbers in the bug reports are copied from these files, not typed by
// hand, so a reviewer can regenerate them and get the same answer.

import { writeFileSync, mkdirSync } from 'node:fs';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const OUT = new URL('../bugs/evidence/', import.meta.url).pathname.replace(/^\//, '');
mkdirSync(OUT, { recursive: true });

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const CASES = [
  {
    slug: 'bat-native-pool-drained',
    title: 'Native BAT/USDC pool advertises $136,104,316 but the quote vault holds $25.60',
    mint: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp',
    pool: '9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD',
    symbol: 'BAT',
    dex: 'raydium',
    txs: 600,
  },
  {
    slug: 'chz-impersonator-pool-drained',
    title: 'Token presented as "CHZ / Chiliz" advertises $49,597,316 but the quote vault holds $9.62',
    mint: '9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy',
    pool: '3ZbtieoKXDvbHsYC9KKjqRAFtW4TSnq5cWc2WmEQBsB7',
    symbol: 'CHZ',
    dex: 'raydium',
    txs: 120,
  },
  // NOTE: there is deliberately no "chz-copycat-b" case here any more.
  //
  // `6eftxVbSA…` was in this list labelled as a Chiliz copycat. It is the
  // OFFICIAL $CHZ mint on Solana — listed in Chiliz's own documentation,
  // mapped by CoinGecko, priced live by Jupiter, with an active custodial
  // mint and freeze authority. Publishing it as a counterfeit would have
  // been a false accusation against a real top-30 project.
  //
  // It now lives in `scripts/falsifiability.mjs` as a SAFE case whose
  // expected verdict is UNBACKED_LIQUIDITY — a finding about its POOL, never
  // an accusation against the token. The rule that changed it is the
  // canonical resolver in `src/canonical.ts`.
];

const rpc = new RpcPool({ verbose: false });

for (const c of CASES) {
  console.log(`\n=== ${c.slug}`);

  // on-chain mint facts
  const acc = await rpc.callDetailed('getAccountInfo', [c.mint, { encoding: 'jsonParsed' }]);
  const info = acc.value?.value?.data?.parsed?.info ?? {};
  const mintFacts = {
    address: c.mint,
    decimals: info.decimals ?? null,
    supply: info.supply ?? null,
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    isInitialized: info.isInitialized ?? null,
  };

  // aggregator claims (independent, public, keyless)
  const ds = await (await fetch(`https://api.dexscreener.com/tokens/v1/solana/${c.mint}`)).json();
  const dsPair = (Array.isArray(ds) ? ds : []).find((p) => p.pairAddress === c.pool) ?? (Array.isArray(ds) ? ds[0] : null);
  const dsClaim = {
    source: 'dexscreener',
    endpoint: `https://api.dexscreener.com/tokens/v1/solana/${c.mint}`,
    fetchedAt: new Date().toISOString(),
    pairAddress: dsPair?.pairAddress ?? null,
    liquidityUsd: Number(dsPair?.liquidity?.usd ?? 0),
    volume24hUsd: Number(dsPair?.volume?.h24 ?? 0),
    baseTokenName: dsPair?.baseToken?.name ?? null,
    baseTokenSymbol: dsPair?.baseToken?.symbol ?? null,
    priceUsd: Number(dsPair?.priceUsd ?? 0),
    labels: dsPair?.labels ?? null,
    dexId: dsPair?.dexId ?? null,
    pairCreatedAt: dsPair?.pairCreatedAt ?? null,
    url: dsPair?.url ?? null,
  };

  const gt = await (await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${c.mint}/pools`)).json();
  const gtPool = (gt?.data ?? []).find((p) => p.attributes?.address === c.pool);
  const gtClaim = {
    source: 'geckoterminal',
    endpoint: `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${c.mint}/pools`,
    fetchedAt: new Date().toISOString(),
    pool: gtPool?.attributes?.address ?? null,
    reserveInUsd: Number(gtPool?.attributes?.reserve_in_usd ?? 0),
    volume24hUsd: Number(gtPool?.attributes?.volume_usd?.h24 ?? 0),
    baseTokenPriceUsd: Number(gtPool?.attributes?.base_token_price_usd ?? 0),
    name: gtPool?.attributes?.name ?? null,
  };

  // the receipt
  const rec = await buildReceipt(rpc, c.mint, {
    includeCurve: true,
    maxTransactions: c.txs,
    focusPool: c.pool,
    focusPoolData: {
      address: c.pool,
      name: c.symbol,
      dexId: c.dex,
      reportedLiquidityUsd: dsClaim.liquidityUsd,
      reportedVolume24hUsd: dsClaim.volume24hUsd,
      baseTokenAddress: c.mint,
      baseTokenSymbol: c.symbol,
      quoteTokenAddress: USDC,
      quoteTokenSymbol: 'USDC',
      basePriceUsd: dsClaim.priceUsd,
      quotePriceUsd: 0,
      source: 'dexscreener',
    },
  });

  const snap = rec.pools?.[0];
  const vaults = (snap?.vaults ?? []).map((v) => ({
    side: v.side,
    address: v.address,
    mint: v.mint,
    uiAmount: v.uiAmount,
    decimals: v.decimals,
    method: v.method,
  }));

  const bundle = {
    slug: c.slug,
    title: c.title,
    generatedAt: new Date().toISOString(),
    tool: { name: 'LIQPROOF', version: '0.1.0', command: `liqproof receipt ${c.mint} --txs=${c.txs}` },
    subject: {
      mint: c.mint,
      symbol: c.symbol,
      pool: c.pool,
      dex: c.dex,
      mintFacts,
    },
    aggregatorClaims: [dsClaim, gtClaim],
    onChain: {
      verdict: rec.verdict,
      claimedUsd: rec.claimed.liquidityUsd,
      depositedUsd: rec.real.depositedUsd,
      coverage: rec.real.coverage,
      selfDenominatedPct: rec.real.selfDenominatedPct,
      divergenceRatio: rec.real.divergenceRatio,
      heldTokens: rec.real.heldTokens,
      peakDepositedUsd: rec.real.peakDepositedUsd,
      drainAt: rec.real.drainAt ?? null,
      drainSlot: rec.real.drainSlot ?? null,
      drainSignature: rec.real.drainSignature ?? null,
      drainDeltaUsd: rec.real.drainDeltaUsd ?? null,
      vaults,
      vaultDiscoveryMethod: snap?.method ?? null,
    },
    executionOracle: {
      source: 'https://lite-api.jup.ag/swap/v1/quote',
      buy: rec.oracle.buyQuote,
      sell: rec.oracle.sellQuote,
    },
    timeline: (rec.curve?.points ?? []).map((p) => ({
      timestamp: p.timestamp ?? null,
      slot: p.slot ?? null,
      depositedUsd: p.depositedUsd,
      deltaUsd: p.deltaUsd,
      signature: p.signature ?? null,
    })),
  };

  writeFileSync(`${OUT}${c.slug}.json`, JSON.stringify(bundle, null, 2));

  const md = `# Evidence — ${c.title}

Generated ${bundle.generatedAt} by \`${bundle.tool.command}\`.
Regenerate with: \`node scripts/bundle-evidence.mjs\`

## Subject

| field | value |
|---|---|
| token | \`${c.mint}\` (${c.symbol}) |
| pool | \`${c.pool}\` (${c.dex}) |
| decimals | ${mintFacts.decimals} |
| supply | ${mintFacts.supply} |
| mint authority | ${mintFacts.mintAuthority ?? 'none (renounced)'} |
| freeze authority | ${mintFacts.freezeAuthority ?? 'none'} |

## What the aggregators claim

| source | endpoint | claim |
|---|---|---|
| DexScreener | \`${dsClaim.endpoint}\` | **$${dsClaim.liquidityUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}** (24h vol $${dsClaim.volume24hUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}) |
| GeckoTerminal | \`${gtClaim.endpoint}\` | **$${gtClaim.reserveInUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}** (24h vol $${gtClaim.volume24hUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}) |

## What the chain says

| field | value |
|---|---|
| verdict | **${rec.verdict}** |
| claimed (in receipt) | $${rec.claimed.liquidityUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} |
| **deposited (quote vault)** | **$${rec.real.depositedUsd.toFixed(2)}** |
| deposit coverage | **${(rec.real.coverage * 100).toPrecision(3)}%** |
| self-denominated | ${(rec.real.selfDenominatedPct * 100).toFixed(2)}% |
| overstatement | **${Number.isFinite(rec.real.divergenceRatio) ? rec.real.divergenceRatio.toLocaleString('en-US', { maximumFractionDigits: 0 }) + '×' : '∞'}** |
| peak ever deposited | $${(rec.real.peakDepositedUsd ?? 0).toFixed(2)} |
| drain | ${rec.real.drainAt ?? 'n/a'} |
| drain tx | \`${rec.real.drainSignature ?? 'n/a'}\` |
| drain delta | $${(rec.real.drainDeltaUsd ?? 0).toFixed(2)} |

### Vaults (read directly with \`getMultipleAccounts\`)

${vaults.map((v) => `| ${v.side} | \`${v.address}\` | ${v.uiAmount} ${v.mint === USDC ? 'USDC' : 'token'} | ${v.method} |`).join('\n')}

## Execution oracle (Jupiter, live route)

| direction | out | priceImpactPct | route |
|---|---|---|---|
| buy 1 USDC | ${rec.oracle.buyQuote?.outAmount ?? '—'} | ${rec.oracle.buyQuote?.priceImpactPct ?? '—'} | ${rec.oracle.buyQuote?.routePlan?.map((r) => r.swapInfo?.label).join(' → ') ?? '—'} |
| sell 1 token | ${rec.oracle.sellQuote?.outAmount ?? '—'} | ${rec.oracle.sellQuote?.priceImpactPct ?? '—'} | ${rec.oracle.sellQuote?.routePlan?.map((r) => r.swapInfo?.label).join(' → ') ?? '—'} |

\`priceImpactPct\` is the ratio Jupiter returns for the quote. \`1\` is the value
it returns for this route. The depth figures in this sheet are read directly
from the chain, not from that field.
`;
  writeFileSync(`${OUT}${c.slug}.md`, md);

  console.log(
    `  ${rec.verdict} claim=$${rec.claimed.liquidityUsd.toFixed(0)} dep=$${rec.real.depositedUsd.toFixed(2)} cov=${(rec.real.coverage * 100).toPrecision(3)}% drain=${rec.real.drainSignature?.slice(0, 12) ?? 'n/a'}`,
  );
  await new Promise((x) => setTimeout(x, 1500));
}

console.log(`\nwrote evidence to ${OUT}`);
