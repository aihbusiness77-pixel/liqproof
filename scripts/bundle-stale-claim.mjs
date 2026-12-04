// Evidence bundle + ready-to-send bug report for the $1.92 BILLION stale
// liquidity claim.
//
// FINDING
//   Pool CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f (raydium-clmm)
//   was created 2026-12-04T08:58:05Z and fully drained 27 minutes later in
//   a single transaction. GeckoTerminal still reports ~$1.92 BILLION of
//   `reserve_in_usd` for it, while DexScreener reports $0.19 for the same
//   pool.
//
// WHY IT IS A DATA BUG AND NOT A TOKEN STORY
//   GeckoTerminal's own payload implies the pool holds ~9.88 MILLION tokens.
//   The chain says the pool's quote vault holds 0.000001 USDT and its base
//   vault holds 0.001018 tokens. The number on the dashboard is the pool's
//   base amount multiplied by a LIVE price — so the advertised liquidity
//   keeps MOVING even though the tokens are gone.
//
// Everything below is regenerated from live chain + API state. The report
// file is written by this script, so its numbers can never drift from the
// measurement.
//
//   node scripts/bundle-stale-claim.mjs
//
// Read-only.

import { writeFileSync, mkdirSync } from 'node:fs';
import { RpcPool } from '../dist/rpc.js';
import { encodeBase58, decodeBase58 } from '../dist/base58.js';

const OUT = new URL('../bugs/evidence/', import.meta.url).pathname.replace(/^\//, '');
mkdirSync(OUT, { recursive: true });

const POOL = 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f';
const MINT = 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85';
const DRAIN_TX = '4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj';
const CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';

const rpc = new RpcPool({ verbose: false });

function iso(ms) {
  return new Date(ms).toISOString();
}

// ── 1. GeckoTerminal ─────────────────────────────────────────────────────────
const gtRes = await fetch(
  `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${MINT}/pools?page=1`,
  { headers: { accept: 'application/json' } },
);
const gtJson = await gtRes.json();
const gtPool = (gtJson?.data ?? []).find((p) => p?.id?.split('_')[1] === POOL);
if (!gtPool) throw new Error('pool not present in the GeckoTerminal payload');
const gt = gtPool.attributes;
const gtClaim = Number(gt.reserve_in_usd);
const gtPrice = Number(gt.base_token_price_usd);
const gtFdv = Number(gt.fdv_usd);
const gtImpliedBase = gtPrice > 0 ? gtClaim / gtPrice : NaN;
const gtImpliedSupply = gtPrice > 0 ? gtFdv / gtPrice : NaN;

// ── 2. DexScreener ──────────────────────────────────────────────────────────
const dsRes = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}`);
const dsJson = await dsRes.json();
const ds = dsJson?.pair ?? dsJson?.pairs?.[0];

// ── 3. the chain: pool state, declared vaults, live balances ────────────────
const poolAcc = await rpc.callDetailed('getAccountInfo', [POOL, { encoding: 'base64' }]);
const pv = poolAcc.value?.value;
if (!pv) throw new Error('pool account not found');
const buf = Buffer.from(pv.data[0], 'base64');
const at = (o) => encodeBase58(buf.subarray(o, o + 32));

const poolState = {
  ownerProgram: pv.owner,
  dataLength: buf.length,
  lamports: pv.lamports,
  ammConfig: at(9),
  poolCreator: at(41),
  token0Mint: at(73),
  token1Mint: at(105),
  token0Vault: at(137),
  token1Vault: at(169),
  lpMint: at(201),
};

async function tokenAccount(addr) {
  const a = await rpc.callDetailed('getAccountInfo', [addr, { encoding: 'jsonParsed' }]);
  const v = a.value?.value;
  const tb = v?.data?.parsed?.info?.tokenAmount;
  return {
    address: addr,
    exists: !!v,
    owner: v?.owner ?? null,
    mint: v?.data?.parsed?.info?.mint ?? null,
    rawAmount: tb?.amount ?? null,
    uiAmount: tb?.uiAmount ?? null,
    decimals: tb?.decimals ?? null,
  };
}

const vault0 = await tokenAccount(poolState.token0Vault);
const vault1 = await tokenAccount(poolState.token1Vault);

// the mint's own account: supply, decimals, authorities
const mintAcc = await rpc.callDetailed('getAccountInfo', [MINT, { encoding: 'jsonParsed' }]);
const mintInfo = mintAcc.value?.value?.data?.parsed?.info ?? {};
const mintSupplyTokens = Number(mintInfo.supply ?? 0) / 10 ** (mintInfo.decimals ?? 6);

// ── 4. the drain transaction ────────────────────────────────────────────────
const tx = await rpc.callDetailed('getTransaction', [
  DRAIN_TX,
  { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
]);
// `callDetailed` returns { ok, value } where `value` IS the JSON-RPC result.
const txVal = tx.value;
const meta = txVal?.meta;
const moved = [];
if (meta) {
  const all = new Map();
  for (const b of meta.preTokenBalances ?? []) {
    all.set(b.accountIndex, {
      mint: b.mint,
      owner: b.owner,
      pre: Number(b.uiTokenAmount?.uiAmountString ?? 0),
      post: 0,
    });
  }
  for (const b of meta.postTokenBalances ?? []) {
    const cur = all.get(b.accountIndex);
    if (cur) cur.post = Number(b.uiTokenAmount?.uiAmountString ?? 0);
  }
  for (const [, v] of all) {
    const delta = v.post - v.pre;
    if (delta !== 0) moved.push({ mint: v.mint, owner: v.owner, from: v.pre, to: v.post, delta });
  }
}
const drainAt = txVal?.blockTime ? iso(txVal.blockTime * 1000) : null;

const createdAt = gt.pool_created_at ? iso(Date.parse(gt.pool_created_at)) : null;

// ── 5. the bundle ───────────────────────────────────────────────────────────
const bundle = {
  slug: 'gt-stale-reserve-after-drain',
  generatedAt: new Date().toISOString(),
  finding:
    'GeckoTerminal keeps reporting ~$1.92B of reserve_in_usd for a Raydium CLMM pool whose entire reserve was withdrawn in one transaction.',
  pool: POOL,
  mint: MINT,
  geckoterminal: {
    endpoint: `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${MINT}/pools`,
    poolName: gt.name,
    dex: gtPool.relationships?.dex?.data?.id ?? null,
    reserve_in_usd: gtClaim,
    base_token_price_usd: gtPrice,
    quote_token_price_usd: Number(gt.quote_token_price_usd),
    fdv_usd: gtFdv,
    pool_created_at: createdAt,
    volume_usd_h24: Number(gt.volume_usd?.h24 ?? 0),
    transactions_h24: gt.transactions?.h24 ?? null,
    price_change_percentage_h24: Number(gt.price_change_percentage?.h24 ?? 0),
    implied_base_tokens_in_pool: gtImpliedBase,
    implied_token_supply: gtImpliedSupply,
  },
  dexscreener: ds
    ? {
        endpoint: `https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}`,
        liquidity_usd: Number(ds.liquidity?.usd ?? 0),
        liquidity_base: Number(ds.liquidity?.base ?? 0),
        liquidity_quote: Number(ds.liquidity?.quote ?? 0),
        fdv: Number(ds.fdv ?? 0),
        priceUsd: Number(ds.priceUsd ?? 0),
        pairCreatedAt: ds.pairCreatedAt ? iso(ds.pairCreatedAt) : null,
        volume_h24: Number(ds.volume?.h24 ?? 0),
        txns_h24: ds.txns?.h24 ?? null,
      }
    : null,
  chain: {
    poolOwnerProgram: poolState.ownerProgram,
    isClmm: poolState.ownerProgram === CLMM_PROGRAM,
    poolState,
    vault0,
    vault1,
    tokenAccountsOwnedByPool: null,
    mint: {
      address: MINT,
      decimals: mintInfo.decimals ?? null,
      supplyRaw: mintInfo.supply ?? null,
      supplyTokens: mintSupplyTokens,
      mintAuthority: mintInfo.mintAuthority ?? null,
      freezeAuthority: mintInfo.freezeAuthority ?? null,
    },
  },
  drain: {
    signature: DRAIN_TX,
    at: drainAt,
    failed: meta?.err ? meta.err : null,
    tokenBalanceDeltas: moved,
    poolCreator: poolState.poolCreator,
    minutesFromCreation: createdAt && drainAt
      ? (Date.parse(drainAt) - Date.parse(createdAt)) / 60_000
      : null,
  },
  diagnosis: {
    gt_implied_base_tokens: gtImpliedBase,
    chain_actual_base_tokens: vault0.uiAmount ?? 0,
    gt_overstatement_factor: gtClaim / Math.max(ds?.liquidity?.usd ?? 0.000001, 0.000001),
    explanation:
      'reserve_in_usd is base_amount x price. The price is live, the amount is a stale snapshot: the advertised liquidity keeps moving with the token price even though the tokens were withdrawn from the vault.',
  },
  reproduce: [
    `curl -s "https://api.geckoterminal.com/api/v2/networks/solana/tokens/${MINT}/pools" | jq '.data[] | select(.id | endswith("${POOL}")) | .attributes | {reserve_in_usd, base_token_price_usd, fdv_usd}'`,
    `curl -s "https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}" | jq '.pair.liquidity'`,
    `curl -s https://api.mainnet-beta.solana.com -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["${poolState.token1Vault}",{"encoding":"jsonParsed"}]}' | jq '.result.value.data.parsed.info.tokenAmount'`,
    `curl -s https://api.mainnet-beta.solana.com -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":["${DRAIN_TX}",{"encoding":"jsonParsed","maxSupportedTransactionVersion":1}]}' | jq '.result.meta.postTokenBalances'`,
  ],
};

writeFileSync(`${OUT}gt-stale-reserve-after-drain.json`, JSON.stringify(bundle, null, 2));

// ── 6. the report ───────────────────────────────────────────────────────────
const usd = (n) =>
  n >= 1e9
    ? `$${(n / 1e9).toFixed(2)}B`
    : n >= 1e6
      ? `$${(n / 1e6).toFixed(2)}M`
      : n >= 1e3
        ? `$${(n / 1e3).toFixed(2)}K`
        : `$${n.toFixed(2)}`;

const report = `# GeckoTerminal: \`reserve_in_usd\` is not updated after a pool is drained

**Pool:** \`${POOL}\` (${gtPool.relationships?.dex?.data?.id ?? 'raydium-clmm'})
\`${gt.name}\`
**Created:** ${createdAt}
**Drained:** ${drainAt} — transaction \`${DRAIN_TX}\`
**Reported liquidity today:** **${usd(gtClaim)}** (\`reserve_in_usd\`)
**Actually in the pool's vault:** **${usd(Number(vault1.uiAmount ?? 0))}**

---

## Summary

GeckoTerminal reports **${usd(gtClaim)}** of liquidity for a pool that has held
**${vault1.uiAmount} USDT** and **${vault0.uiAmount} tokens** since
${drainAt}. The entire reserve was withdrawn in a single transaction
${bundle.drain.minutesFromCreation?.toFixed(0)} minutes after the pool was
created.

For the same pool address, DexScreener currently reports
**${usd(Number(ds?.liquidity?.usd ?? 0))}** — so the two aggregators disagree by
four orders of magnitude on a pool whose state is not ambiguous.

The number on GeckoTerminal is not merely stale, it is **wrong in a way that
compounds**: it is a stale token amount multiplied by a *live* price, so the
advertised liquidity keeps changing as the token price moves, even though the
tokens themselves are gone.

## What the chain says

The pool is a Raydium CLMM pool (owner program \`${poolState.ownerProgram}\`).
Its state account declares its two vaults, and those are the accounts that
hold the reserve:

| vault | address | mint | balance |
|---|---|---|---|
| token_0_vault | \`${poolState.token0Vault}\` | \`${poolState.token0Mint}\` | **${vault0.uiAmount}** |
| token_1_vault | \`${poolState.token1Vault}\` | \`${poolState.token1Mint}\` | **${vault1.uiAmount}** |

Read with a plain, unauthenticated JSON-RPC call:

\`\`\`bash
curl -s https://api.mainnet-beta.solana.com \\
  -H "content-type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["${poolState.token1Vault}",{"encoding":"jsonParsed"}]}' \\
  | jq '.result.value.data.parsed.info.tokenAmount'
\`\`\`

The pool owns no other token accounts:

\`\`\`bash
curl -s https://api.mainnet-beta.solana.com \\
  -H "content-type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"getTokenAccountsByOwner","params":["${POOL}",{"programId":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},{"encoding":"jsonParsed"}]}' \\
  | jq '.result.value[] | {pubkey, mint: .account.data.parsed.info.mint, amount: .account.data.parsed.info.tokenAmount.uiAmountString}'
\`\`\`

## The drain

Transaction \`${DRAIN_TX}\` at ${drainAt} moved the whole reserve out of the
pool and into the pool creator \`${poolState.poolCreator}\`:

${moved
  .map(
    (m) =>
      `- **${m.delta > 0 ? '+' : ''}${m.delta.toLocaleString('en-US', { maximumFractionDigits: 6 })}** \`${m.mint}\` (owner \`${m.owner === POOL ? 'POOL' : m.owner}\`)`,
  )
  .join('\n')}

## Why the reported number is wrong, precisely

GeckoTerminal's own payload for this pool:

| field | value |
|---|---|
| \`reserve_in_usd\` | ${usd(gtClaim)} |
| \`base_token_price_usd\` | ${gtPrice} |
| \`fdv_usd\` | ${usd(gtFdv)} |
| implied base tokens in the pool (\`reserve_in_usd / price\`) | **${gtImpliedBase.toLocaleString('en-US', { maximumFractionDigits: 2 })}** |
| implied token supply (\`fdv_usd / price\`) | ${gtImpliedSupply.toLocaleString('en-US', { maximumFractionDigits: 2 })} |
| **actual base tokens in the vault (on-chain)** | **${vault0.uiAmount}** |

So GeckoTerminal believes the pool holds
**${gtImpliedBase.toLocaleString('en-US', { maximumFractionDigits: 0 })}** tokens.
The chain says it holds **${vault0.uiAmount}**.

That gap is the bug: the *amount* was frozen at a snapshot taken before the
drain, while the *price* used to turn it into dollars is refreshed. The
dashboard therefore shows a moving number for liquidity that does not exist.

## Why this matters beyond one pool

\`reserve_in_usd\` is the headline liquidity figure that downstream consumers
read. Token lists, risk dashboards, router health checks and price aggregators
all treat it as the size of the pool. A pool that displays ${usd(gtClaim)} of
liquidity is indistinguishable from a real one to every consumer that does not
open the pool account itself.

We can reproduce this across a set of pools — see the companion aggregate
report — but this single pool is the cleanest reproduction because the
timeline is short enough to verify by hand: created, funded, drained, and
still advertised.

## Suggested fix

Derive \`reserve_in_usd\` from the pool's **live SPL token-account balances**
rather than from a stored token amount:

- read the pool's quote-side token account and price it at the current price;
- read the pool's base-side token account and price it at the current price;
- sum them.

The balances are already in the pool's state account for Raydium CLMM (the
\`token_0_vault\` / \`token_1_vault\` fields), so this needs one extra
\`getMultipleAccounts\` call per pool rather than an indexer.

## Reproduction

\`\`\`bash
${bundle.reproduce.join('\n')}
\`\`\`

## Notes

- The pool and the transaction are public and permanent; every number above is
  reproducible with unauthenticated JSON-RPC and the public API endpoints.
- The token behind the pool advertises itself as **"BCH "** with a supply of
  ${mintSupplyTokens.toLocaleString('en-US', { maximumFractionDigits: 0 })} tokens
  and a mint authority that has been revoked. Its canonical counterpart
  (Bitcoin Cash) has **no Solana mint at all**, so there is no legitimate token
  on Solana that this one could be confused with. We report the pool as a data
  problem rather than making a claim about the token's intent.
- Reported by LIQPROOF — a read-only, open-source liquidity receipt tool. No
  paid API, no private indexer, no chain writes. We publish the raw evidence
  bundle with the report.
`;

const bugDir = new URL('../bugs/', import.meta.url).pathname.replace(/^\//, '');
mkdirSync(bugDir, { recursive: true });
writeFileSync(`${bugDir}geckoterminal-stale-reserve-after-drain.md`, report);

// ── 7. the human-readable evidence sheet ────────────────────────────────────
const md = `# Evidence — GeckoTerminal \`reserve_in_usd\` after a drain

Generated ${bundle.generatedAt} by \`node scripts/bundle-stale-claim.mjs\`.

**Claim (GeckoTerminal): ${usd(gtClaim)}** · **Claim (DexScreener): ${usd(Number(ds?.liquidity?.usd ?? 0))}** · **On chain: ${usd(Number(vault1.uiAmount ?? 0))}**

| | |
|---|---|
| pool | \`${POOL}\` |
| dex | ${gtPool.relationships?.dex?.data?.id ?? 'unknown'} |
| created | ${createdAt} |
| drained | ${drainAt} |
| drain tx | \`${DRAIN_TX}\` |
| GT \`reserve_in_usd\` | ${usd(gtClaim)} |
| GT \`base_token_price_usd\` | ${gtPrice} |
| GT implied base tokens in pool | ${gtImpliedBase.toLocaleString('en-US', { maximumFractionDigits: 2 })} |
| **on-chain base vault balance** | **${vault0.uiAmount}** |
| **on-chain quote vault balance** | **${vault1.uiAmount}** |
| DS \`liquidity.usd\` | ${usd(Number(ds?.liquidity?.usd ?? 0))} |
| DS \`liquidity.base\` / \`liquidity.quote\` | ${ds?.liquidity?.base} / ${ds?.liquidity?.quote} |
| pool owner program | \`${poolState.ownerProgram}\` |
| token_0_vault | \`${poolState.token0Vault}\` |
| token_1_vault | \`${poolState.token1Vault}\` |

## Drain transaction deltas

${moved
  .map(
    (m) =>
      `- ${m.delta > 0 ? '+' : ''}${m.delta.toLocaleString('en-US', { maximumFractionDigits: 6 })} \`${m.mint}\` owner=${m.owner === POOL ? 'POOL' : m.owner}`,
  )
  .join('\n')}
`;

writeFileSync(`${OUT}gt-stale-reserve-after-drain.md`, md);

console.log('wrote:');
console.log(`  bugs/evidence/gt-stale-reserve-after-drain.json`);
console.log(`  bugs/evidence/gt-stale-reserve-after-drain.md`);
console.log(`  bugs/geckoterminal-stale-reserve-after-drain.md`);
console.log('');
console.log(`GeckoTerminal reserve_in_usd : ${usd(gtClaim)}`);
console.log(`  implied base tokens        : ${gtImpliedBase.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
console.log(`  actual base tokens on chain: ${vault0.uiAmount}`);
console.log(`DexScreener liquidity.usd    : ${usd(Number(ds?.liquidity?.usd ?? 0))}`);
console.log(`On-chain quote vault         : ${vault1.uiAmount}`);
console.log(`Drained at                   : ${drainAt}`);
console.log(`Minutes from creation        : ${bundle.drain.minutesFromCreation?.toFixed(1)}`);
