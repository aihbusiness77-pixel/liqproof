// Full ground-truth for the $1.95B "BCH" pool.
//
// Pool CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f
//   created 2026-12-04 08:58:05
//   drained 2026-12-04 09:25:29 in ONE transaction
//   GeckoTerminal still reports $1,950,302,900 of liquidity
//   declared CLMM vaults now hold 0.001018 BCH + 0.000001 USDT
//
// This dumps: the raw GeckoTerminal payload, the raw DexScreener payload,
// the fake token's own metadata, the canonical BCH mint, and the drain tx.
//
// Read-only.
import { RpcPool } from '../dist/rpc.js';
import { decodeBase58, encodeBase58 } from '../dist/base58.js';
import { tokenMetadata } from '../dist/tokenmeta.js';

const POOL = 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f';
const FAKE = 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const RPC = 'https://api.mainnet-beta.solana.com';

async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

console.log('═'.repeat(100));
console.log('1. GeckoTerminal raw payload');
console.log('═'.repeat(100));
const gt = await (
  await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL}`, {
    headers: { accept: 'application/json' },
  })
).json();
const a = gt?.data?.attributes ?? {};
console.log(`  name                    ${a.name}`);
console.log(`  address                ${a.address}`);
console.log(`  reserve_in_usd         ${a.reserve_in_usd}`);
console.log(`  pool_created_at        ${a.pool_created_at}`);
console.log(`  base_token_price_usd   ${a.base_token_price_usd}`);
console.log(`  quote_token_price_usd  ${a.quote_token_price_usd}`);
console.log(`  volume_usd.h24         ${a.volume_usd?.h24}`);
console.log(`  transactions.h24       ${a.transactions?.h24}`);
console.log(`  price_change_percentage h24 ${a.price_change_percentage?.h24}`);
console.log(`  gt score               ${a.gt_score}`);
console.log(`  full attributes keys   ${Object.keys(a).join(', ')}`);
console.log(`  base token  ${gt?.data?.relationships?.base_token?.data?.attributes?.name} (${gt?.data?.relationships?.base_token?.data?.attributes?.symbol})`);
console.log(`  quote token ${gt?.data?.relationships?.quote_token?.data?.attributes?.name} (${gt?.data?.relationships?.quote_token?.data?.attributes?.symbol})`);

console.log('\n' + '═'.repeat(100));
console.log('2. DexScreener raw payload');
console.log('═'.repeat(100));
const ds = await (await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}`)).json();
const pr = ds?.pair ?? ds?.pairs?.[0];
console.log(JSON.stringify(pr, null, 2).slice(0, 2200));

console.log('\n' + '═'.repeat(100));
console.log('3. The fake token\'s own on-chain metadata');
console.log('═'.repeat(100));
const rpcPool = new RpcPool({ verbose: false });
const md = await tokenMetadata(rpcPool, FAKE);
console.log(`  mint            ${FAKE}`);
console.log(`  on-chain name   ${md?.name}`);
console.log(`  on-chain symbol ${md?.symbol}`);
console.log(`  metadata PDA    ${md?.metadataPda}`);
console.log(`  creators        ${JSON.stringify(md?.creators ?? [])}`);

const mintAcc = await rpc('getAccountInfo', [FAKE, { encoding: 'jsonParsed' }]);
const mi = mintAcc.value?.data?.parsed?.info;
console.log(`  decimals        ${mi?.decimals}`);
console.log(`  supply          ${mi?.supply}`);
console.log(`  mint authority  ${mi?.mintAuthority}`);
console.log(`  freeze authority ${mi?.freezeAuthority}`);

console.log('\n' + '═'.repeat(100));
console.log('4. Canonical Bitcoin Cash (what the name is impersonating)');
console.log('═'.repeat(100));
const cg = await (
  await fetch(
    'https://api.coingecko.com/api/v3/coins/list?include_platform=true',
  )
).json();
for (const c of cg) {
  const sym = (c.symbol ?? '').toUpperCase();
  if (sym === 'BCH' || sym === 'BTC') {
    const sol = c.platforms?.solana;
    if (sol) console.log(`  ${c.name} (${c.symbol}) → solana mint ${sol}`);
  }
}

console.log('\n' + '═'.repeat(100));
console.log('5. The drain transaction');
console.log('═'.repeat(100));
const sigs = await rpc('getSignaturesForAddress', [POOL, { limit: 6 }]);
for (const s of sigs) {
  const tx = await rpc('getTransaction', [
    s.signature,
    { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
  ]);
  if (!tx) continue;
  const m = tx.meta;
  const moved = (m?.postTokenBalances ?? [])
    .map((p) => {
      const pre = (m?.preTokenBalances ?? []).find((x) => x.accountIndex === p.accountIndex);
      const d = Number(p.uiTokenAmount?.uiAmountString ?? 0) - Number(pre?.uiTokenAmount?.uiAmountString ?? 0);
      return d !== 0 ? { owner: p.owner, mint: p.mint, delta: d } : null;
    })
    .filter(Boolean);
  const poolMoves = moved.filter((x) => x.owner === POOL);
  const sum = poolMoves.reduce((s, x) => s + x.delta, 0);
  console.log(`  ${s.signature}`);
  console.log(`     ${new Date(s.blockTime * 1000).toISOString()}  err=${m?.err ? JSON.stringify(m.err) : 'none'}`);
  for (const x of moved) {
    console.log(
      `     ${x.delta > 0 ? '+' : ''}${x.delta.toLocaleString('en-US', { maximumFractionDigits: 6})}  ${x.mint.slice(0, 10)}  owner=${x.owner === POOL ? 'POOL' : x.owner.slice(0, 10) + '…'}`,
    );
  }
}
