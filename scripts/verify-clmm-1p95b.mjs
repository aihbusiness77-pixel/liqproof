// Independent raw-RPC verification of the $1.95 BILLION claim.
//
// Pool CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f
//   GeckoTerminal reserve_in_usd = $1,950,302,900
//   declared CLMM vaults hold    = 0.001018 base + 0.000001 quote
//
// This script uses NO LIQPROOF code paths (raw fetch + base58 decode only)
// and checks three independent things:
//   1. the two declared vaults, straight from the chain
//   2. DexScreener's independent claim for the same pool
//   3. the pool's recent on-chain history — did real USDC ever move through
//      it, and when did it stop?
//
// Read-only.
import { RpcPool } from '../dist/rpc.js';
import { decodeBase58, encodeBase58 } from '../dist/base58.js';

const RPC = 'https://api.mainnet-beta.solana.com';
const POOL = 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f';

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

console.log(`POOL ${POOL}\n${'═'.repeat(100)}\n`);

// ── 1. the pool account + declared vaults ───────────────────────────────────
const acc = await rpc('getAccountInfo', [POOL, { encoding: 'base64' }]);
const pv = acc.value;
const buf = Buffer.from(pv.data[0], 'base64');
const at = (o) => encodeBase58(buf.subarray(o, o + 32));

console.log(`owner program : ${pv.owner}`);
console.log(`data length   : ${buf.length}`);
const m0 = at(73);
const m1 = at(105);
const v0 = at(137);
const v1 = at(169);
console.log(`token_0_mint  : ${m0}`);
console.log(`token_1_mint  : ${m1}`);
console.log(`token_0_vault : ${v0}`);
console.log(`token_1_vault : ${v1}`);

for (const [label, addr] of [['vault0', v0], ['vault1', v1]]) {
  const a = await rpc('getAccountInfo', [addr, { encoding: 'jsonParsed' }]);
  const v = a.value;
  const tb = v?.data?.parsed?.info?.tokenAmount;
  console.log(
    `  ${label} ${addr}  owner=${v?.owner}  mint=${v?.data?.parsed?.info?.mint}  amount=${tb?.amount}  ui=${tb?.uiAmount}  decimals=${tb?.decimals}`,
  );
}

// ── 2. every token account owned by the pool ────────────────────────────────
const owned = await rpc('getTokenAccountsByOwner', [
  POOL,
  { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' },
  { encoding: 'jsonParsed' },
]);
console.log(`\ntoken accounts owned by the pool: ${owned.value.length}`);
for (const t of owned.value) {
  const i = t.account.data.parsed.info;
  console.log(
    `   ${t.pubkey}  mint=${i.mint}  amount=${i.tokenAmount.amount}  ui=${i.tokenAmount.uiAmount}`,
  );
}

// ── 3. DexScreener's independent claim ─────────────────────────────────────
console.log('\nDexScreener:');
const ds = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}`);
const dj = await ds.json();
const pr = dj?.pair ?? dj?.pairs?.[0];
if (pr) {
  console.log(`   dexId=${pr.dexId}  base=${pr.baseToken.symbol}  quote=${pr.quoteToken.symbol}`);
  console.log(`   liquidity.usd = ${pr.liquidity?.usd}`);
  console.log(`   volume.h24    = ${pr.volume?.h24}`);
  console.log(`   priceUsd      = ${pr.priceUsd}`);
  console.log(`   pairCreatedAt = ${pr.pairCreatedAt ? new Date(pr.pairCreatedAt).toISOString() : '?'}`);
} else {
  console.log('   NO PAIR RETURNED');
}

// ── 4. recent history: did USDC ever actually move through this pool? ──────
console.log('\nrecent signatures (checking pre/post token balances):');
const sigs = await rpc('getSignaturesForAddress', [POOL, { limit: 12 }]);
for (const s of sigs.slice(0, 12)) {
  const tx = await rpc('getTransaction', [
    s.signature,
    { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
  ]);
  if (!tx) {
    console.log(`   ${s.signature.slice(0, 16)}…  (tx unavailable)`);
    continue;
  }
  const meta = tx.meta;
  const pre = meta?.preTokenBalances ?? [];
  const post = meta?.postTokenBalances ?? [];
  const involved = [...pre, ...post].filter(
    (b) => b.mint === m0 || b.mint === m1 || b.owner === POOL,
  );
  const rows = involved.map((b) => {
    const after = post.find((p) => p.accountIndex === b.accountIndex);
    const before = pre.find((p) => p.accountIndex === b.accountIndex);
    return {
      mint: b.mint,
      owner: b.owner === POOL ? 'POOL' : b.owner?.slice(0, 8),
      acct: b.accountIndex,
      before: before?.uiTokenAmount?.uiAmountString ?? '?',
      after: after?.uiTokenAmount?.uiAmountString ?? '?',
    };
  });
  const failed = meta?.err ? ` ERR(${JSON.stringify(meta.err)})` : '';
  console.log(
    `   ${s.signature.slice(0, 18)}… ${new Date(s.blockTime * 1000).toISOString()}${failed}  ${rows.length} rows`,
  );
  for (const r of rows) {
    console.log(
      `        ${r.mint.slice(0, 8)} owner=${r.owner} acct=${r.acct}  ${r.before} -> ${r.after}`,
    );
  }
}
