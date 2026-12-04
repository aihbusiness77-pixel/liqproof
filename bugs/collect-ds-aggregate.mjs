// LIQPROOF — DexScreener-side aggregate over the 16 verified mints.
//
// For every row in data/verified-impersonators.json:
//   1. GET https://api.dexscreener.com/tokens/v1/solana/{mint}
//      and read liquidity.usd for the pool address the receipt audited.
//   2. GET https://api.dexscreener.com/latest/dex/pairs/solana/{pool}
//      (the address-keyed endpoint) and read the same field.
//   3. Read the pool's SPL token accounts over JSON-RPC and record the
//      REAL quote-side balance (USDC or USDT) that backs the claim.
//
//   node bugs/collect-ds-aggregate.mjs
//
// READ-ONLY. No key, no account, no signature, no paid API, no chain mutation.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');
mkdirSync(OUT, { recursive: true });

const RPC = 'https://api.mainnet-beta.solana.com';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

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

const verified = JSON.parse(
  readFileSync(join(HERE, '..', 'data', 'verified-impersonators.json'), 'utf8'),
);

const rows = [];
let dsTotal = 0;
let depositedTotal = 0;
let listedCount = 0;

for (const r of verified.results) {
  const tokenUrl = `https://api.dexscreener.com/tokens/v1/solana/${r.mint}`;
  const tokenRes = await fetch(tokenUrl);
  const tokenJson = await tokenRes.json().catch(() => null);
  await sleep(1200);
  const tokenPairs = (Array.isArray(tokenJson) ? tokenJson : [])
    .filter((p) => p.chainId === 'solana')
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
      baseToken: p.baseToken?.address ?? null,
      quoteToken: p.quoteToken?.address ?? null,
    }));
  const hit = tokenPairs.find((p) => p.pairAddress === r.pool) ?? null;

  const pairUrl = `https://api.dexscreener.com/latest/dex/pairs/solana/${r.pool}`;
  const pairRes = await fetch(pairUrl);
  const pairJson = await pairRes.json().catch(() => null);
  await sleep(1200);
  const pairHit = pairJson?.pairs?.[0] ?? null;

  const tas = await rpc('getTokenAccountsByOwner', [
    r.pool,
    { programId: TOKEN_PROGRAM },
    { encoding: 'jsonParsed' },
  ]);
  await sleep(1200);
  const accounts = (tas?.value ?? []).map((t) => {
    const i = t.account?.data?.parsed?.info ?? {};
    return {
      address: t.pubkey,
      mint: i.mint,
      uiAmount: Number(i.tokenAmount?.uiAmount ?? 0),
      decimals: Number(i.tokenAmount?.decimals ?? 0),
      amountRaw: i.tokenAmount?.amount ?? null,
    };
  });
  const quote = accounts.find((t) => t.mint === USDC) ?? accounts.find((t) => t.mint === USDT) ?? null;
  const base = accounts.find((t) => t.mint === r.mint) ?? null;

  const claim = hit?.liquidityUsd ?? pairHit?.liquidity?.usd ?? 0;
  const deposited = quote?.uiAmount ?? 0;
  dsTotal += claim;
  depositedTotal += deposited;
  if (hit || pairHit) listedCount++;

  rows.push({
    mint: r.mint,
    name: r.name,
    symbol: r.symbol,
    canonicalName: r.canonicalName,
    canonicalMint: r.canonicalMint,
    proof: r.proof,
    pool: r.pool,
    dexscreener: {
      tokenEndpoint: tokenUrl,
      tokenEndpointHttpStatus: tokenRes.status,
      tokenEndpointPairCount: tokenPairs.length,
      poolListed: !!hit,
      pool: hit,
      pairEndpoint: pairUrl,
      pairEndpointHttpStatus: pairRes.status,
      pairEndpointListed: !!pairHit,
      pairEndpointLiquidityUsd: pairHit ? Number(pairHit.liquidity?.usd ?? 0) : null,
      claimUsd: claim,
    },
    onChain: {
      tokenAccountsInPool: accounts,
      baseVault: base,
      quoteVault: quote,
      quoteMint: quote?.mint ?? null,
      quoteSymbol: quote?.mint === USDC ? 'USDC' : quote?.mint === USDT ? 'USDT' : 'none',
      realQuoteUsd: deposited,
    },
    ratio: deposited > 0 ? claim / deposited : null,
    coverage: claim > 0 ? deposited / claim : null,
    receiptVerdict: r.verdict,
    receiptDeposited: r.deposited,
  });

  console.log(
    `${r.mint.slice(0, 10)}… DS=${usd(claim).padStart(16)} (${tokenPairs.length} pairs)  quote=${num(deposited, 6)} ${quote?.mint === USDC ? 'USDC' : quote?.mint === USDT ? 'USDT' : 'NONE'}  ratio=${deposited > 0 ? num(claim / deposited, 0) + 'x' : 'inf'}`,
  );
}

const bundle = {
  slug: 'verified-ds-liquidity-usd',
  title:
    'DexScreener liquidity.usd vs the real quote-side balance, for every verified mint',
  generatedAt: new Date().toISOString(),
  tool: { name: 'LIQPROOF', version: '0.1.0', command: 'node bugs/collect-ds-aggregate.mjs' },
  method: {
    claim:
      'GET https://api.dexscreener.com/tokens/v1/solana/{mint} -> pairs[].liquidity.usd (cross-checked against GET /latest/dex/pairs/solana/{pool})',
    truth:
      'JSON-RPC getTokenAccountsByOwner(pool, {programId: Tokenkeg…}) on Solana mainnet, then the SPL balance of the quote vault.',
    note: 'Read-only. No key, no account, no signature, no paid API.',
  },
  usdcMint: USDC,
  usdtMint: USDT,
  totals: {
    tokens: rows.length,
    mintsWithADexScreenerPair: listedCount,
    dexscreenerLiquidityUsd: dsTotal,
    realDepositedUsd: depositedTotal,
    overstatement: depositedTotal > 0 ? dsTotal / depositedTotal : null,
    coverage: dsTotal > 0 ? depositedTotal / dsTotal : null,
  },
  rows,
};
writeFileSync(join(OUT, 'verified-ds-liquidity-usd.json'), JSON.stringify(bundle, null, 2));

const md = [
  '# Evidence — DexScreener `liquidity.usd` vs the real quote-side balance',
  '',
  `Generated ${bundle.generatedAt} by \`node bugs/collect-ds-aggregate.mjs\`.`,
  '',
  'Claim = DexScreener `liquidity.usd`. Truth = the SPL balance of the pool\'s quote vault, read over JSON-RPC.',
  '',
  `**Total DexScreener liquidity.usd across the ${rows.length} verified mints: ${usd(dsTotal)}** · **Total actually deposited: ${usd(depositedTotal)}** · overstatement **${num(bundle.totals.overstatement, 0)}×**`,
  '',
  '| mint | claims to be | pool | DexScreener liquidity.usd | real quote in vault | overstatement |',
  '|---|---|---|---:|---:|---:|',
];
for (const r of rows) {
  md.push(
    `| \`${r.mint}\` | ${r.name} | \`${r.pool}\` | ${r.dexscreener.claimUsd ? usd(r.dexscreener.claimUsd) : 'NO PAIR'} | ${num(r.onChain.realQuoteUsd, 6)} ${r.onChain.quoteSymbol} | ${r.ratio ? num(r.ratio, 0) + '×' : '∞'} |`,
  );
}
md.push('');
for (const r of rows) {
  md.push(`## ${r.name} — \`${r.mint}\``, '');
  md.push(`- canonical: **${r.canonicalName}** \`${r.canonicalMint}\` — ${r.proof}`);
  md.push(`- pool: \`${r.pool}\``);
  md.push(`- DexScreener token endpoint: ${r.dexscreener.tokenEndpoint}`);
  md.push(`  - HTTP ${r.dexscreener.tokenEndpointHttpStatus}, Solana pairs returned: **${r.dexscreener.tokenEndpointPairCount}**`);
  md.push(`  - liquidity.usd for this pool: **${usd(r.dexscreener.claimUsd)}**`);
  md.push(`- DexScreener pair endpoint: ${r.dexscreener.pairEndpoint}`);
  md.push(`  - HTTP ${r.dexscreener.pairEndpointHttpStatus}, pair returned: **${r.dexscreener.pairEndpointListed ? 'yes' : 'no'}**`);
  md.push('- token accounts owned by the pool:');
  for (const t of r.onChain.tokenAccountsInPool) {
    md.push(
      `  - \`${t.address}\` — ${num(t.uiAmount, 6)} of \`${t.mint}\` (raw ${t.amountRaw}, ${t.decimals} decimals)`,
    );
  }
  md.push(`- real quote-side value in the vault: **${usd(r.onChain.realQuoteUsd)}**`);
  md.push('');
}
writeFileSync(join(OUT, 'verified-ds-liquidity-usd.md'), md.join('\n'));

console.log(
  `\nTOTAL DexScreener liquidity.usd ${usd(dsTotal)} vs deposited ${usd(depositedTotal)} (${num(bundle.totals.overstatement, 0)}x)`,
);
console.log('wrote bugs/evidence/verified-ds-liquidity-usd.{json,md}');
