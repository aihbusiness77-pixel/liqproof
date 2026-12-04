// Validation: does the "declared vault" method read real money from a
// HEALTHY Raydium CLMM pool?
//
// If a healthy CLMM pool (JUP/USDC, BONK/USDC, ...) shows its declared
// token_0_vault / token_1_vault holding the real reserves, then the method
// is sound and an empty vault on some other CLMM pool is a genuine finding.
//
// Read-only.
import { RpcPool } from '../dist/rpc.js';
import { encodeBase58 } from '../dist/base58.js';

const rpc = new RpcPool({ verbose: false });

const MINT_NAMES = {
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP',
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'BONK',
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: 'PYTH',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85: 'ENGkoid?',
  EPeUFDgHRxs9xxEPVaL6kfGQvCon7jmAWKVUHuux1Tpz: 'BAT-bridged',
};

const TARGETS = [
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  'EPeUFDgHRxs9xxEPVaL6kfGQvCon7jmAWKVUHuux1Tpz',
  'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85',
];

async function gtPools(mint) {
  const r = await fetch(
    `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`,
    { headers: { accept: 'application/json' } },
  );
  const j = await r.json();
  return (j?.data ?? []).map((p) => ({
    id: p?.id?.split('_')[1] ?? '',
    liq: Number(p?.attributes?.reserve_in_usd ?? 0),
    vol: Number(p?.attributes?.volume_usd?.h24 ?? 0),
    dex: p?.relationships?.dex?.data?.id ?? '',
    base: p?.relationships?.base_token?.data?.id?.split('_')[1] ?? '',
    quote: p?.relationships?.quote_token?.data?.id?.split('_')[1] ?? '',
  }));
}

async function vaultInfo(addr) {
  const a = await rpc.callDetailed('getAccountInfo', [addr, { encoding: 'jsonParsed' }]);
  const v = a.value?.value;
  const tb = v?.data?.parsed?.info?.tokenAmount;
  return {
    exists: !!v,
    owner: v?.owner ?? null,
    mint: v?.data?.parsed?.info?.mint ?? null,
    ui: tb ? Number(tb.uiAmount ?? 0) : null,
    decimals: tb?.decimals ?? null,
  };
}

for (const mint of TARGETS) {
  console.log(`\n${'═'.repeat(104)}\n${MINT_NAMES[mint] ?? mint}  ${mint}`);
  const pools = (await gtPools(mint)).sort((a, b) => b.liq - a.liq);
  for (const p of pools.slice(0, 2)) {
    console.log(
      `  pool ${p.id}  ${p.dex.padEnd(16)} claim=$${p.liq.toLocaleString('en-US', { maximumFractionDigits: 0 })}  base=${MINT_NAMES[p.base] ?? p.base.slice(0, 8)} quote=${MINT_NAMES[p.quote] ?? p.quote.slice(0, 8)}`,
    );
    const a = await rpc.callDetailed('getAccountInfo', [p.id, { encoding: 'base64' }]);
    const pv = a.value?.value;
    if (pv?.owner !== 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK') {
      console.log(`      (not a CLMM pool — owner ${pv?.owner})`);
      continue;
    }
    const buf = Buffer.from(pv.data[0], 'base64');
    const at = (o) => encodeBase58(buf.subarray(o, o + 32));
    const v0 = await vaultInfo(at(137));
    const v1 = await vaultInfo(at(169));
    console.log(
      `      CLMM declared vaults: v0 ${v0.ui ?? '?'} ${(MINT_NAMES[v0.mint] ?? v0.mint ?? '').slice(0, 10)}   v1 ${v1.ui ?? '?'} ${(MINT_NAMES[v1.mint] ?? v1.mint ?? '').slice(0, 10)}`,
    );
    await new Promise((x) => setTimeout(x, 400));
  }
  await new Promise((x) => setTimeout(x, 700));
}
