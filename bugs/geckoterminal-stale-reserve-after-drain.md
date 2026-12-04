# GeckoTerminal: `reserve_in_usd` is not updated after a pool is drained

**Pool:** `CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f` (raydium-clmm)
`BCH / USDT`
**Created:** 2026-12-04T08:58:05.000Z
**Drained:** 2026-12-04T09:25:29.000Z — transaction `4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj`
**Reported liquidity today:** **$1.91B** (`reserve_in_usd`)
**Actually in the pool's vault:** **$0.00**

---

## Summary

GeckoTerminal reports **$1.91B** of liquidity for a pool that has held
**0.000001 USDT** and **0.001018 tokens** since
2026-12-04T09:25:29.000Z. The entire reserve was withdrawn in a single transaction
27 minutes after the pool was
created.

For the same pool address, DexScreener currently reports
**$0.19** — so the two aggregators disagree by
four orders of magnitude on a pool whose state is not ambiguous.

The number on GeckoTerminal is not merely stale, it is **wrong in a way that
compounds**: it is a stale token amount multiplied by a *live* price, so the
advertised liquidity keeps changing as the token price moves, even though the
tokens themselves are gone.

## What the chain says

The pool is a Raydium CLMM pool (owner program `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK`).
Its state account declares its two vaults, and those are the accounts that
hold the reserve:

| vault | address | mint | balance |
|---|---|---|---|
| token_0_vault | `HVNbASctQaKzjxKMpFY87YAQp4gJL4Fy4kuYiUJkVVVs` | `ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85` | **0.001018** |
| token_1_vault | `8u9C39jfCjGog7Px2qRHBfaMu1hjk3KAz97CveNpy87c` | `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` | **0.000001** |

Read with a plain, unauthenticated JSON-RPC call:

```bash
curl -s https://api.mainnet-beta.solana.com \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["8u9C39jfCjGog7Px2qRHBfaMu1hjk3KAz97CveNpy87c",{"encoding":"jsonParsed"}]}' \
  | jq '.result.value.data.parsed.info.tokenAmount'
```

The pool owns no other token accounts:

```bash
curl -s https://api.mainnet-beta.solana.com \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getTokenAccountsByOwner","params":["CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f",{"programId":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},{"encoding":"jsonParsed"}]}' \
  | jq '.result.value[] | {pubkey, mint: .account.data.parsed.info.mint, amount: .account.data.parsed.info.tokenAmount.uiAmountString}'
```

## The drain

Transaction `4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj` at 2026-12-04T09:25:29.000Z moved the whole reserve out of the
pool and into the pool creator `FtuzFKtDHkmHM8bcguv9M1XQF48uGsMqe2VEWxfyaMgM`:

- **+12,459.137633** `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (owner `FtuzFKtDHkmHM8bcguv9M1XQF48uGsMqe2VEWxfyaMgM`)
- **+9,999,936.465096** `ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85` (owner `FtuzFKtDHkmHM8bcguv9M1XQF48uGsMqe2VEWxfyaMgM`)
- **-12,459.137633** `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (owner `POOL`)
- **-1** `3nYHQTCooo5eBsE9wwpfKoFrCciHHuZ5hTxsLKLGQpGw` (owner `FtuzFKtDHkmHM8bcguv9M1XQF48uGsMqe2VEWxfyaMgM`)
- **-9,999,936.465096** `ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85` (owner `POOL`)

## Why the reported number is wrong, precisely

GeckoTerminal's own payload for this pool:

| field | value |
|---|---|
| `reserve_in_usd` | $1.91B |
| `base_token_price_usd` | 194.8205617424 |
| `fdv_usd` | $1.95B |
| implied base tokens in the pool (`reserve_in_usd / price`) | **9,824,300.6** |
| implied token supply (`fdv_usd / price`) | 10,000,000 |
| **actual base tokens in the vault (on-chain)** | **0.001018** |

So GeckoTerminal believes the pool holds
**9,824,301** tokens.
The chain says it holds **0.001018**.

That gap is the bug: the *amount* was frozen at a snapshot taken before the
drain, while the *price* used to turn it into dollars is refreshed. The
dashboard therefore shows a moving number for liquidity that does not exist.

## Why this matters beyond one pool

`reserve_in_usd` is the headline liquidity figure that downstream consumers
read. Token lists, risk dashboards, router health checks and price aggregators
all treat it as the size of the pool. A pool that displays $1.91B of
liquidity is indistinguishable from a real one to every consumer that does not
open the pool account itself.

We can reproduce this across a set of pools — see the companion aggregate
report — but this single pool is the cleanest reproduction because the
timeline is short enough to verify by hand: created, funded, drained, and
still advertised.

## Suggested fix

Derive `reserve_in_usd` from the pool's **live SPL token-account balances**
rather than from a stored token amount:

- read the pool's quote-side token account and price it at the current price;
- read the pool's base-side token account and price it at the current price;
- sum them.

The balances are already in the pool's state account for Raydium CLMM (the
`token_0_vault` / `token_1_vault` fields), so this needs one extra
`getMultipleAccounts` call per pool rather than an indexer.

## Reproduction

```bash
curl -s "https://api.geckoterminal.com/api/v2/networks/solana/tokens/ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85/pools" | jq '.data[] | select(.id | endswith("CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f")) | .attributes | {reserve_in_usd, base_token_price_usd, fdv_usd}'
curl -s "https://api.dexscreener.com/latest/dex/pairs/solana/CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f" | jq '.pair.liquidity'
curl -s https://api.mainnet-beta.solana.com -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["8u9C39jfCjGog7Px2qRHBfaMu1hjk3KAz97CveNpy87c",{"encoding":"jsonParsed"}]}' | jq '.result.value.data.parsed.info.tokenAmount'
curl -s https://api.mainnet-beta.solana.com -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":["4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj",{"encoding":"jsonParsed","maxSupportedTransactionVersion":1}]}' | jq '.result.meta.postTokenBalances'
```

## Notes

- The pool and the transaction are public and permanent; every number above is
  reproducible with unauthenticated JSON-RPC and the public API endpoints.
- The token behind the pool advertises itself as **"BCH "** with a supply of
  10,000,000 tokens
  and a mint authority that has been revoked. Its canonical counterpart
  (Bitcoin Cash) has **no Solana mint at all**, so there is no legitimate token
  on Solana that this one could be confused with. We report the pool as a data
  problem rather than making a claim about the token's intent.
- Reported by LIQPROOF — a read-only, open-source liquidity receipt tool. No
  paid API, no private indexer, no chain writes. We publish the raw evidence
  bundle with the report.
