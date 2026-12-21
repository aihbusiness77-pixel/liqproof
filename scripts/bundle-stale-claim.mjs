// Evidence bundle + ready-to-send bug report for the $1.91 BILLION stale
// liquidity claim.
//
// FINDING
//   Pool CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f (raydium-clmm)
//   was created 2026-12-04T08:58:05Z and fully drained 27 minutes later in
//   a single transaction. GeckoTerminal reported $1,913,975,762.2617 of
//   `reserve_in_usd` for it in the 2026-12-04T17:36:02.454Z capture, while
//   DexScreener reported $0.19 for the same pool.
//
// WHY IT IS A DATA BUG AND NOT A TOKEN STORY
//   GeckoTerminal's own payload implies the pool holds about 9.82 MILLION
//   tokens. The chain says the pool's quote vault holds 0.000001 USDT and its
//   base vault holds 0.001018 tokens. The number on the dashboard is the pool's
//   base amount multiplied by a LIVE price - so the advertised liquidity keeps
//   MOVING even though the tokens are gone.
//
// The default command is offline. It renders the report from the committed
// evidence capture, so the committed report is reproducible without changing
// the capture or making a network request:
//
//   node scripts/bundle-stale-claim.mjs
//
// A new live capture is an explicit operation:
//
//   node scripts/bundle-stale-claim.mjs --collect
//
// The live mode refreshes the evidence JSON, evidence sheet and report.
// Read-only.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_DIR = join(ROOT, 'bugs', 'evidence');
const EVIDENCE_JSON = join(EVIDENCE_DIR, 'gt-stale-reserve-after-drain.json');
const EVIDENCE_MD = join(EVIDENCE_DIR, 'gt-stale-reserve-after-drain.md');
const REPORT = join(ROOT, 'bugs', 'geckoterminal-stale-reserve-after-drain.md');

const POOL = 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f';
const MINT = 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85';
const DRAIN_TX = '4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj';
const CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
const COMMITTED_COLLECTION_DATE = '2026-12-04T17:36:02.454Z';

function renderFinding(bundle) {
  return `GeckoTerminal reported ${exactMoney(bundle.geckoterminal.reserve_in_usd, 4)} of reserve_in_usd in the ${bundle.generatedAt} capture for a Raydium CLMM pool whose entire reserve was withdrawn in one transaction.`;
}

const ATTRIBUTION =
  '**Attribution:** [GeckoTerminal](https://www.geckoterminal.com) is the source of the published `reserve_in_usd` value quoted in this report. CoinGecko attribution: [CoinGecko API](https://www.coingecko.com/en/api/).';

function iso(ms) {
  return new Date(ms).toISOString();
}

function grouped(n, maximumFractionDigits = 6) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits });
}

function money(n) {
  const value = Number(n);
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(2)}K`;
  return `$${value.toFixed(2)}`;
}

function exactMoney(n, fractionDigits = 6) {
  return `$${Number(n).toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}`;
}

function factor(n) {
  return `${Math.round(Number(n)).toLocaleString('en-US')}x`;
}

function renderReport(bundle) {
  const collectionAt = bundle.generatedAt;
  const gt = bundle.geckoterminal;
  const ds = bundle.dexscreener;
  const poolState = bundle.chain.poolState;
  const vault0 = bundle.chain.vault0;
  const vault1 = bundle.chain.vault1;
  const moved = bundle.drain.tokenBalanceDeltas ?? [];
  const gtClaim = Number(gt.reserve_in_usd);
  const gtPrice = Number(gt.base_token_price_usd);
  const gtFdv = Number(gt.fdv_usd);
  const gtImpliedBase = Number(gt.implied_base_tokens_in_pool);
  const gtImpliedSupply = Number(gt.implied_token_supply);
  const dsClaim = Number(ds?.liquidity_usd ?? 0);
  const overstatementFactor = Number(bundle.diagnosis.gt_overstatement_factor);
  const minutes = Number(bundle.drain.minutesFromCreation);
  const mintSupplyTokens = Number(bundle.chain.mint.supplyTokens);
  const drainQuoteDelta = moved
    .filter((m) => m.mint === poolState.token1Mint && Number(m.delta) > 0)
    .reduce((sum, m) => sum + Number(m.delta), 0);

  return `# GeckoTerminal: \`reserve_in_usd\` is not updated after a pool is drained

**Pool:** \`${bundle.pool}\` (${gt.dex})
\`${gt.poolName}\`
**Created:** ${gt.pool_created_at}
**Drained:** ${bundle.drain.at} - transaction \`${bundle.drain.signature}\`
**Collection time:** ${collectionAt}
**Source:** [\`bugs/evidence/gt-stale-reserve-after-drain.json\`](./evidence/gt-stale-reserve-after-drain.json)
**Finding:** ${bundle.finding}
**Published \`reserve_in_usd\` at that capture:** **${exactMoney(gtClaim, 4)}**
**Actually in the quote vault at that capture:** **${exactMoney(vault1.uiAmount, 6)} USDT**

${ATTRIBUTION}

---

## Summary

At the **${collectionAt}** capture, GeckoTerminal reported **${exactMoney(gtClaim, 4)}** of
liquidity for a pool whose quote vault held **${exactMoney(vault1.uiAmount, 6)} USDT** and
whose base vault held **${vault0.uiAmount} tokens** after the drain at
${bundle.drain.at}. The entire reserve was withdrawn in a single transaction
**${minutes.toFixed(1)} minutes** after the pool was created. That transaction moved
**${exactMoney(drainQuoteDelta, 6)} USDT** out of the pool.

For the same pool address, DexScreener reported **${exactMoney(dsClaim, 2)}** in the
same capture. The two published figures therefore differed by
**${factor(overstatementFactor)}** - roughly **ten orders of magnitude** - on a
pool whose on-chain state is not ambiguous.

The number on GeckoTerminal is not merely stale, it is **wrong in a way that
compounds**: it is a stale token amount multiplied by a *live* price, so the
advertised liquidity keeps changing as the token price moves, even though the
tokens themselves are gone.

## What the chain says

The pool is a Raydium CLMM pool (owner program \`${poolState.ownerProgram}\`).
Its state account declares its two vaults, and those are the accounts that
hold the reserve.

Captured at **${collectionAt}**:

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

To list every token account owned by the pool:

\`\`\`bash
curl -s https://api.mainnet-beta.solana.com \\
  -H "content-type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"getTokenAccountsByOwner","params":["${POOL}",{"programId":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},{"encoding":"jsonParsed"}]}' \\
  | jq '.result.value[] | {pubkey, mint: .account.data.parsed.info.mint, amount: .account.data.parsed.info.tokenAmount.uiAmountString}'
\`\`\`

## The drain

Transaction \`${bundle.drain.signature}\` at ${bundle.drain.at} moved the whole
reserve out of the pool and into the pool creator \`${poolState.poolCreator}\`:

${moved
  .map(
    (m) =>
      `- **${m.delta > 0 ? '+' : ''}${grouped(m.delta, 6)}** \`${m.mint}\` (owner \`${m.owner === POOL ? 'POOL' : m.owner}\`)`,
  )
  .join('\n')}

## Why the reported number is wrong, precisely

GeckoTerminal's own payload for this pool, captured at **${collectionAt}**:

| field | value |
|---|---|
| \`reserve_in_usd\` | ${exactMoney(gtClaim, 4)} |
| \`base_token_price_usd\` | ${gtPrice} |
| \`fdv_usd\` | ${exactMoney(gtFdv, 3)} |
| implied base tokens in the pool (\`reserve_in_usd / price\`) | **${grouped(gtImpliedBase, 2)}** |
| implied token supply (\`fdv_usd / price\`) | ${grouped(gtImpliedSupply, 2)} |
| **actual base tokens in the vault (on-chain)** | **${vault0.uiAmount}** |

So GeckoTerminal believes the pool holds
**${grouped(gtImpliedBase, 0)} tokens**. The chain says it holds **${vault0.uiAmount}**.

That gap is the bug: the *amount* was frozen at a snapshot taken before the
drain, while the *price* used to turn it into dollars is refreshed. The
dashboard therefore shows a moving number for liquidity that does not exist.

## Why this matters beyond one pool

\`reserve_in_usd\` is the headline liquidity figure that downstream consumers
read. Token lists, risk dashboards, router health checks and price aggregators
all treat it as the size of the pool. At the **${collectionAt}** capture, a pool
that displayed ${money(gtClaim)} of liquidity was indistinguishable from a real
one to every consumer that did not open the pool account itself.

We can reproduce this across a set of pools - see the companion aggregate
report - but this single pool is the cleanest reproduction because the
timeline is short enough to verify by hand: created, drained, and still
advertised.

## Suggested fix

Derive \`reserve_in_usd\` from the pool's **live SPL token-account balances**
rather than from a stored token amount:

- read the pool's quote-side token account and price it at the current price;
- read the pool's base-side token account and price it at the current price;
- sum them.

The pool's state account already identifies the \`token_0_vault\` and
\`token_1_vault\` token accounts for Raydium CLMM, so reading their live
balances needs one extra \`getMultipleAccounts\` call per pool rather than an
indexer.

## Reproduction

\`\`\`bash
${(bundle.reproduce ?? []).join('\n')}
\`\`\`

## Update - resolved

**2026-12-16:** CoinGecko resynced this pool and confirmed that
\`reserve_in_usd\` now reflects the remaining on-chain balance.

**2026-12-21:** re-read independently by us -
\`reserve_in_usd\` = **0.1643401207**. It was 1,913,975,762.2617 when this
report was written. That is the outcome the report asked for, and it is
recorded here rather than deleted, because a bug report that is fixed is the
best evidence that it was real.

## Notes

- The pool and the transaction are public and permanent; every number above is
  reproducible with unauthenticated JSON-RPC and the public API endpoints.
- The token behind the pool advertises itself as **"BCH "**. Its captured mint
  account has a supply of ${grouped(mintSupplyTokens, 0)} tokens and a revoked
  mint authority. We report the pool as a data problem rather than making a
  claim about the token's intent.
- Reported by LIQPROOF - a read-only, open-source liquidity receipt tool. No
  paid API, no private indexer, no chain writes. We publish the raw evidence
  bundle with the report.
`;
}

function renderEvidenceSheet(bundle) {
  const gt = bundle.geckoterminal;
  const ds = bundle.dexscreener;
  const vault0 = bundle.chain.vault0;
  const vault1 = bundle.chain.vault1;
  const poolState = bundle.chain.poolState;
  const moved = bundle.drain.tokenBalanceDeltas ?? [];

  return `# Evidence - GeckoTerminal \`reserve_in_usd\` after a drain

Generated ${bundle.generatedAt} by \`node scripts/bundle-stale-claim.mjs --collect\`.

**Claim (GeckoTerminal): ${money(gt.reserve_in_usd)}** | **Claim (DexScreener): ${money(ds?.liquidity_usd ?? 0)}** | **On chain: ${money(vault1.uiAmount)}**

| | |
|---|---|
| pool | \`${bundle.pool}\` |
| dex | ${gt.dex} |
| created | ${gt.pool_created_at} |
| drained | ${bundle.drain.at} |
| drain tx | \`${bundle.drain.signature}\` |
| GT \`reserve_in_usd\` | ${money(gt.reserve_in_usd)} |
| GT \`base_token_price_usd\` | ${gt.base_token_price_usd} |
| GT implied base tokens in pool | ${grouped(gt.implied_base_tokens_in_pool, 2)} |
| **on-chain base vault balance** | **${vault0.uiAmount}** |
| **on-chain quote vault balance** | **${vault1.uiAmount}** |
| DS \`liquidity.usd\` | ${money(ds?.liquidity_usd ?? 0)} |
| DS \`liquidity.base\` / \`liquidity.quote\` | ${ds?.liquidity_base} / ${ds?.liquidity_quote} |
| pool owner program | \`${poolState.ownerProgram}\` |
| token_0_vault | \`${poolState.token0Vault}\` |
| token_1_vault | \`${poolState.token1Vault}\` |

## Drain transaction deltas

${moved
  .map(
    (m) =>
      `- ${m.delta > 0 ? '+' : ''}${grouped(m.delta, 6)} \`${m.mint}\` owner=${m.owner === POOL ? 'POOL' : m.owner}`,
  )
  .join('\n')}
`;
}

async function collectBundle() {
  const { RpcPool } = await import('../dist/rpc.js');
  const { encodeBase58 } = await import('../dist/base58.js');
  const rpc = new RpcPool({ verbose: false });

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

  const dsRes = await fetch(`https://api.dexscreener.com/latest/dex/pairs/solana/${POOL}`);
  const dsJson = await dsRes.json();
  const ds = dsJson?.pair ?? dsJson?.pairs?.[0];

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

  const mintAcc = await rpc.callDetailed('getAccountInfo', [MINT, { encoding: 'jsonParsed' }]);
  const mintInfo = mintAcc.value?.value?.data?.parsed?.info ?? {};
  const mintSupplyTokens = Number(mintInfo.supply ?? 0) / 10 ** (mintInfo.decimals ?? 6);

  const tx = await rpc.callDetailed('getTransaction', [
    DRAIN_TX,
    { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
  ]);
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

  const bundle = {
    slug: 'gt-stale-reserve-after-drain',
    generatedAt: new Date().toISOString(),
    finding: null,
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
      minutesFromCreation:
        createdAt && drainAt ? (Date.parse(drainAt) - Date.parse(createdAt)) / 60_000 : null,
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

  bundle.finding = renderFinding(bundle);
  return bundle;
}

mkdirSync(EVIDENCE_DIR, { recursive: true });

if (process.argv.includes('--collect')) {
  const bundle = await collectBundle();
  writeFileSync(EVIDENCE_JSON, JSON.stringify(bundle, null, 2));
  writeFileSync(EVIDENCE_MD, renderEvidenceSheet(bundle));
  writeFileSync(REPORT, renderReport(bundle));
  console.log('wrote:');
  console.log('  bugs/evidence/gt-stale-reserve-after-drain.json');
  console.log('  bugs/evidence/gt-stale-reserve-after-drain.md');
  console.log('  bugs/geckoterminal-stale-reserve-after-drain.md');
  console.log(`collection time: ${bundle.generatedAt}`);
} else {
  const committed = JSON.parse(readFileSync(EVIDENCE_JSON, 'utf8'));
  if (committed.generatedAt !== COMMITTED_COLLECTION_DATE) {
    throw new Error(
      `unexpected committed collection time ${committed.generatedAt}; expected ${COMMITTED_COLLECTION_DATE}`,
    );
  }
  const bundle = { ...committed, finding: renderFinding(committed) };
  writeFileSync(REPORT, renderReport(bundle));
  console.log('wrote:');
  console.log('  bugs/geckoterminal-stale-reserve-after-drain.md');
  console.log(`source: bugs/evidence/gt-stale-reserve-after-drain.json (${bundle.generatedAt})`);
}
