// LIQPROOF — GeckoTerminal-only aggregate over the 16 verified mints.
//
// For every row in data/verified-impersonators.json:
//   1. GET the GeckoTerminal token-pools endpoint and read
//      reserve_in_usd for the pool address the receipt audited.
//   2. Read the pool's SPL token accounts over JSON-RPC and record the
//      REAL quote-side balance (USDC or USDT) that backs the claim.
//
// This produces the table the CoinGecko report needs: what GeckoTerminal
// publishes, versus what the vault actually holds.
//
//   node bugs/collect-gt-aggregate.mjs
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

/**
 * GeckoTerminal's free tier is rate limited (we measured HTTP 429 with an
 * error body that still parses as JSON but has no `data`). Retry with
 * backoff so a throttled response is never mistaken for "no pools".
 */
async function gtJson(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    const j = await res.json().catch(() => null);
    const throttled = res.status === 429 || j?.status?.error_code === 429;
    if (!throttled) return { j, status: res.status };
    const wait = 20_000 * (attempt + 1);
    console.log(`  429 from GeckoTerminal, retrying in ${wait / 1000}s…`);
    await sleep(wait);
  }
  return { j: { data: [] }, status: 429 };
}

const verified = JSON.parse(
  readFileSync(join(HERE, '..', 'data', 'verified-impersonators.json'), 'utf8'),
);

const rows = [];
let gtTotal = 0;
let depositedTotal = 0;

for (const r of verified.results) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${r.mint}/pools`;
  const { j, status } = await gtJson(url);
  await sleep(2500);
  const pools = (j?.data ?? []).map((p) => ({
    pool: p.attributes?.address ?? null,
    name: p.attributes?.name ?? null,
    dex: p.relationships?.dex?.data?.id ?? null,
    reserveInUsd: Number(p.attributes?.reserve_in_usd ?? 0),
    baseTokenPriceUsd: Number(p.attributes?.base_token_price_usd ?? 0),
    volume24hUsd: Number(p.attributes?.volume_usd?.h24 ?? 0),
    baseToken: p.relationships?.base_token?.data?.id?.split('_')[1] ?? null,
    quoteToken: p.relationships?.quote_token?.data?.id?.split('_')[1] ?? null,
  }));
  const hit = pools.find((p) => p.pool === r.pool) ?? null;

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

  const reserve = hit?.reserveInUsd ?? 0;
  const deposited = quote?.uiAmount ?? 0;
  gtTotal += reserve;
  depositedTotal += deposited;

  rows.push({
    mint: r.mint,
    name: r.name,
    symbol: r.symbol,
    canonicalName: r.canonicalName,
    canonicalMint: r.canonicalMint,
    proof: r.proof,
    pool: r.pool,
    geckoTerminal: {
      endpoint: url,
      fetchedAt: new Date().toISOString(),
      httpStatus: status,
      poolsReturned: pools.length,
      poolListed: !!hit,
      poolName: hit?.name ?? null,
      dex: hit?.dex ?? null,
      reserveInUsd: reserve,
      baseTokenPriceUsd: hit?.baseTokenPriceUsd ?? null,
      volume24hUsd: hit?.volume24hUsd ?? null,
      quoteToken: hit?.quoteToken ?? null,
    },
    onChain: {
      tokenAccountsInPool: accounts,
      baseVault: base,
      quoteVault: quote,
      quoteMint: quote?.mint ?? null,
      quoteSymbol: quote?.mint === USDC ? 'USDC' : quote?.mint === USDT ? 'USDT' : 'unknown',
      realQuoteUsd: deposited,
    },
    ratio: deposited > 0 ? reserve / deposited : null,
    coverage: reserve > 0 ? deposited / reserve : null,
    receiptVerdict: r.verdict,
    receiptDeposited: r.deposited,
  });

  console.log(
    `${r.mint.slice(0, 10)}… GT=${usd(reserve).padStart(16)}  quote=${num(deposited, 6)} ${quote?.mint === USDC ? 'USDC' : quote?.mint === USDT ? 'USDT' : '??'}  ratio=${deposited > 0 ? num(reserve / deposited, 0) + 'x' : 'inf'}`,
  );
}

const bundle = {
  slug: 'verified-gt-reserve-in-usd',
  title:
    'GeckoTerminal reserve_in_usd vs the real quote-side balance, for every verified mint',
  generatedAt: new Date().toISOString(),
  tool: { name: 'LIQPROOF', version: '0.1.0', command: 'node bugs/collect-gt-aggregate.mjs' },
  method: {
    claim: 'GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/{mint}/pools -> attributes.reserve_in_usd',
    truth:
      'JSON-RPC getTokenAccountsByOwner(pool, {programId: Tokenkeg…}) on Solana mainnet, then the SPL balance of the quote vault.',
    note: 'Read-only. No key, no account, no signature, no paid API.',
  },
  usdcMint: USDC,
  usdtMint: USDT,
  totals: {
    tokens: rows.length,
    geckoTerminalReserveInUsd: gtTotal,
    realDepositedUsd: depositedTotal,
    overstatement: depositedTotal > 0 ? gtTotal / depositedTotal : null,
    coverage: gtTotal > 0 ? depositedTotal / gtTotal : null,
  },
  rows,
};
writeFileSync(join(OUT, 'verified-gt-reserve-in-usd.json'), JSON.stringify(bundle, null, 2));

const md = [
  '# Evidence — GeckoTerminal `reserve_in_usd` vs the real quote-side balance',
  '',
  `Generated ${bundle.generatedAt} by \`node bugs/collect-gt-aggregate.mjs\`.`,
  '',
  'Claim = GeckoTerminal `reserve_in_usd`. Truth = the SPL balance of the pool\'s quote vault, read over JSON-RPC.',
  '',
  `**Total GeckoTerminal reserve_in_usd: ${usd(gtTotal)}** · **Total actually deposited: ${usd(depositedTotal)}** · overstatement **${num(bundle.totals.overstatement, 0)}×**`,
  '',
  '| mint | claims to be | pool | GeckoTerminal reserve_in_usd | real quote in vault | overstatement |',
  '|---|---|---|---:|---:|---:|',
];
for (const r of rows) {
  md.push(
    `| \`${r.mint}\` | ${r.name} | \`${r.pool}\` | ${usd(r.geckoTerminal.reserveInUsd)} | ${num(r.onChain.realQuoteUsd, 6)} ${r.onChain.quoteSymbol} | ${r.ratio ? num(r.ratio, 0) + '×' : '∞'} |`,
  );
}
md.push('');
for (const r of rows) {
  md.push(`## ${r.name} — \`${r.mint}\``, '');
  md.push(`- canonical: **${r.canonicalName}** \`${r.canonicalMint}\` — ${r.proof}`);
  md.push(`- pool: \`${r.pool}\``);
  md.push(`- GeckoTerminal: ${r.geckoTerminal.endpoint}`);
  md.push(`  - pools listed for this mint: **${r.geckoTerminal.poolsReturned}**`);
  md.push(`  - reserve_in_usd for this pool: **${usd(r.geckoTerminal.reserveInUsd)}**`);
  md.push(`- token accounts owned by the pool:`);
  for (const t of r.onChain.tokenAccountsInPool) {
    md.push(
      `  - \`${t.address}\` — ${num(t.uiAmount, 6)} of \`${t.mint}\` (raw ${t.amountRaw}, ${t.decimals} decimals)`,
    );
  }
  md.push(`- real quote-side value in the vault: **${usd(r.onChain.realQuoteUsd)}**`);
  md.push('');
}
writeFileSync(join(OUT, 'verified-gt-reserve-in-usd.md'), md.join('\n'));

console.log(
  `\nTOTAL GeckoTerminal reserve_in_usd ${usd(gtTotal)} vs deposited ${usd(depositedTotal)} (${num(bundle.totals.overstatement, 0)}x)`,
);
console.log('wrote bugs/evidence/verified-gt-reserve-in-usd.{json,md}');
