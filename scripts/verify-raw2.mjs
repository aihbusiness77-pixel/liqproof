// Verify the cases where DexScreener and GeckoTerminal disagree, plus the
// largest single claim. Same discipline as verify-raw.mjs: raw RPC only.
import { RpcPool } from '../dist/rpc.js';

const rpc = new RpcPool({ verbose: false });
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

const CASES = [
  {
    label: '"Tether" impostor (DexScreener shows NO pairs)',
    mint: '7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w',
    canonical: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    canonicalName: 'USDT',
  },
  {
    label: '"Gram" impostor — largest claim ($9.99B)',
    mint: '6RACWnu4SpfQeMKQU5288T5UFQFd3EdDPe5KDJooHwze',
    canonical: 'JA5mHRoGXNvjfBQPYzhnoENLiVhZPhkKg2nxzx2xvaQT',
    canonicalName: 'Blockgram (the registered GRAM mint)',
  },
  {
    label: '"Solana"/SOL impostor — the most-repeated pattern',
    mint: 'EPPiSnGoWRcAV8XhPEokxCw4y6CH2LV6nzSo1YsGSEnj',
    canonical: 'HDa3zJc12ahykSsBRvgiWzr6WLEByf36yzKKbVvy4gnF',
    canonicalName: 'CoinGecko maps ticker SOL to this memecoin; the real SOL is So111…1112',
  },
];

for (const c of CASES) {
  console.log(`\n${'═'.repeat(94)}\n${c.label}`);
  console.log(`  impostor mint : ${c.mint}`);

  // ── the claim, from GeckoTerminal ───────────────────────────────────────
  const gt = await (
    await fetch(
      `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${c.mint}/pools?page=1`,
      { headers: { accept: 'application/json' } },
    )
  ).json();
  const pools = (gt?.data ?? []).map((p) => ({
    id: p?.id?.split('_')[1] ?? '',
    liq: Number(p?.attributes?.reserve_in_usd ?? 0),
    vol: Number(p?.attributes?.volume_usd?.h24 ?? 0),
    base: p?.relationships?.base_token?.data?.id?.split('_')[1] ?? '',
    quote: p?.relationships?.quote_token?.data?.id?.split('_')[1] ?? '',
    dex: p?.relationships?.dex?.data?.id ?? '',
  }));
  pools.sort((a, b) => b.liq - a.liq);
  console.log(`  GeckoTerminal pools: ${pools.length}`);
  for (const p of pools.slice(0, 4)) {
    console.log(
      `      ${p.id}  ${p.dex.padEnd(14)} reserve_in_usd=$${p.liq.toLocaleString('en-US', { maximumFractionDigits: 0 })}  vol24=$${p.vol.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
    );
  }
  const top = pools[0];
  if (!top) {
    console.log('  no pools');
    continue;
  }

  // ── and DexScreener's view, for the comparison ──────────────────────────
  const ds = await (await fetch(`https://api.dexscreener.com/tokens/v1/solana/${c.mint}`)).json();
  const dsPairs = (Array.isArray(ds) ? ds : []).filter((p) => p.chainId === 'solana');
  const dsTop = dsPairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  console.log(
    `  DexScreener: ${dsTop ? `${dsTop.pairAddress} liq=$${Number(dsTop.liquidity?.usd ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : 'NO PAIRS RETURNED'}`,
  );

  // ── the chain ───────────────────────────────────────────────────────────
  const tas = await rpc.callDetailed('getTokenAccountsByOwner', [
    top.id,
    { programId: TOKEN_PROGRAM },
    { encoding: 'jsonParsed' },
  ]);
  const list = tas.value?.value ?? [];
  let usdc = 0;
  let baseAmt = 0;
  for (const t of list) {
    const i = t.account?.data?.parsed?.info ?? {};
    const amt = Number(i.tokenAmount?.uiAmount ?? 0);
    if (i.mint === USDC) usdc += amt;
    if (i.mint === c.mint) baseAmt += amt;
  }
  console.log(`  token accounts in pool: ${list.length}   USDC=$${usdc.toFixed(6)}   base=${baseAmt.toLocaleString('en-US', { maximumFractionDigits: 6 })}`);
  console.log(
    `  >> RATIO: advertised $${top.liq.toLocaleString('en-US', { maximumFractionDigits: 0 })} / deposited $${usdc.toFixed(2)}  =  ${(top.liq / Math.max(usdc, 0.000001)).toLocaleString('en-US', { maximumFractionDigits: 0 })}x overstated`,
  );

  // ── the mint's own fingerprint ──────────────────────────────────────────
  const mAcc = await rpc.callDetailed('getAccountInfo', [c.mint, { encoding: 'jsonParsed' }]);
  const mi = mAcc.value?.value?.data?.parsed?.info ?? {};
  const supply = mi.supply ? Number(mi.supply) / 10 ** (mi.decimals ?? 0) : NaN;
  console.log(
    `  mint: decimals=${mi.decimals} supply=${supply.toLocaleString('en-US', { maximumFractionDigits: 6 })} mintAuth=${mi.mintAuthority ?? 'REVOKED'} freezeAuth=${mi.freezeAuthority ?? 'none'}`,
  );

  await new Promise((x) => setTimeout(x, 900));
}
