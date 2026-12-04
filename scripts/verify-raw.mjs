// Independent raw-RPC verification of the top name-collision findings.
//
// Nothing in this file uses LIQPROOF's own liquidity code. It reads the
// chain with plain getAccountInfo / getTokenAccountsByOwner and asks
// DexScreener for the claim, then prints the two side by side. If LIQPROOF
// were lying about how it measures, this file would disagree with it.
//
// These are the rows we intend to PUBLISH, so they get checked by hand.
import { RpcPool } from '../dist/rpc.js';

const rpc = new RpcPool({ verbose: false });
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL = 'So11111111111111111111111111111111111111112';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

const CASES = [
  {
    label: '"Tether" impostor',
    mint: '7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w',
    canonical: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    canonicalName: 'USDT (the real Solana USDT)',
  },
  {
    label: '"Aave" impostor',
    mint: '83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh',
    canonical: 'AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1',
    canonicalName: 'AAVE (the real Solana Aave)',
  },
  {
    label: '"PayPal USD" impostor',
    mint: '9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5',
    canonical: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    canonicalName: 'PYUSD (the real Solana PYUSD)',
  },
];

for (const c of CASES) {
  console.log(`\n${'═'.repeat(94)}\n${c.label}`);
  console.log(`  impostor mint : ${c.mint}`);
  console.log(`  canonical mint: ${c.canonical}   (${c.canonicalName})`);

  // ── the claim, straight from DexScreener ────────────────────────────────
  const arr = await (await fetch(`https://api.dexscreener.com/tokens/v1/solana/${c.mint}`)).json();
  const pairs = (Array.isArray(arr) ? arr : []).filter((p) => p.chainId === 'solana');
  pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const top = pairs[0];
  if (!top) {
    console.log('  no solana pairs');
    continue;
  }
  const claim = Number(top.liquidity?.usd ?? 0);
  console.log(`  pool          : ${top.pairAddress}  (${top.dexId})`);
  console.log(`  DEXSCREENER CLAIM: $${claim.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);
  console.log(`  base token    : ${top.baseToken?.address} "${top.baseToken?.name}"`);
  console.log(`  quote token   : ${top.quoteToken?.address} "${top.quoteToken?.symbol}"`);
  console.log(`  24h volume    : $${Number(top.volume?.h24 ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`);

  // ── the chain, straight from the RPC ────────────────────────────────────
  const pool = top.pairAddress;
  const acc = await rpc.callDetailed('getAccountInfo', [pool, { encoding: 'jsonParsed' }]);
  const pv = acc.value?.value;
  console.log(`  pool owner    : ${pv?.owner}`);

  const tas = await rpc.callDetailed('getTokenAccountsByOwner', [
    pool,
    { programId: TOKEN_PROGRAM },
    { encoding: 'jsonParsed' },
  ]);
  const list = tas.value?.value ?? [];
  let usdc = 0;
  let sol = 0;
  let baseAmt = 0;
  console.log(`  token accounts owned by the pool: ${list.length}`);
  for (const t of list) {
    const i = t.account?.data?.parsed?.info ?? {};
    const amt = Number(i.tokenAmount?.uiAmount ?? 0);
    const mint = i.mint;
    const tag =
      mint === USDC ? 'USDC' : mint === SOL ? 'SOL' : mint === c.mint ? 'BASE' : mint.slice(0, 8);
    if (mint === USDC) usdc += amt;
    if (mint === SOL) sol += amt;
    if (mint === c.mint) baseAmt += amt;
    console.log(`      ${tag.padEnd(6)} ${String(amt).padStart(24)}   ${t.pubkey}`);
  }
  console.log(`  >> USDC in pool: $${usdc.toFixed(6)}`);
  console.log(`  >> SOL  in pool: ${sol.toFixed(6)}`);
  console.log(`  >> BASE in pool: ${baseAmt.toLocaleString('en-US', { maximumFractionDigits: 6 })}`);
  console.log(
    `  >> RATIO: advertised $${claim.toLocaleString('en-US', { maximumFractionDigits: 0 })} / deposited $${usdc.toFixed(2)}  =  ${(claim / Math.max(usdc, 0.000001)).toLocaleString('en-US', { maximumFractionDigits: 0 })}x overstated`,
  );

  // ── can you actually buy it? ────────────────────────────────────────────
  const q = await (
    await fetch(
      `https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=${c.mint}&amount=1000000&slippageBps=100`,
    )
  ).json();
  console.log(
    `  >> Jupiter $1 buy: ${q.outAmount ? `${q.outAmount} base units, priceImpact=${q.priceImpactPct}` : `NO ROUTE (${q.error ?? 'no quote'})`}`,
  );

  // ── and the canonical token, for the record ─────────────────────────────
  const cAcc = await rpc.callDetailed('getAccountInfo', [c.canonical, { encoding: 'jsonParsed' }]);
  const ci = cAcc.value?.value?.data?.parsed?.info ?? {};
  console.log(
    `  canonical ${c.canonical.slice(0, 10)}… decimals=${ci.decimals} mintAuth=${ci.mintAuthority ? 'ACTIVE' : 'revoked'} supply=${ci.supply}`,
  );

  await new Promise((x) => setTimeout(x, 900));
}
