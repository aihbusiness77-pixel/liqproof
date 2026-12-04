# LIQPROOF dataset summary

<!-- LIQPROOF:BACKFILL:BEGIN -->
Generated 2026-12-04T16:52:50.607Z · run 61.9s · feed `all`

## Run

- **mints seen**: 3569
- **mints audited**: 4
- **errors**: 0
- **universe sources**: seeds:191, coingecko:7019, boosts_top:22, boosts_latest:23, profiles_latest:24, new_pools:20, trending_pools:20
- **free HTTP requests (DexScreener)**: 8
- **Solana RPC calls**: 24 · 429s 0

### RPC calls by method

| method | calls | free-tier limit |
| --- | ---: | --- |
| `getAccountInfo` | 12 | 50 / 10 s |
| `getSignaturesForAddress` | 4 | 10 / 10 s |
| `getTransaction` | 4 | 10 / 10 s |
| `getMultipleAccounts` | 4 | 50 / 10 s (100 addresses each) |

## Verdicts

| verdict | count |
| --- | ---: |
| FAKE_LIQUIDITY | 1 |
| THIN | 1 |
| NO_ROUTE | 1 |
| UNBACKED_LIQUIDITY | 1 |

## Advertised vs deposited

- **total advertised**: $6.63B
- **total deposited**: $6.09M
- **overall coverage**: 0.09%
- **overstatement**: 1,088×

## False-positive guard

- **canonical index entries**: 7019
- **canonical mints protected**: 3
- **verdicts downgraded to UNBACKED_LIQUIDITY**: 1
- **accusations issued against a canonical mint**: 0 — the guard downgrades every one of them before the receipt is stored.

## Top findings

| mint | symbol | verdict | claimed_usd | deposited_usd | coverage | self_denominated_pct | price_impact | canonical | canonical_proof | pool | suspicion | first_seen_iso | last_seen_iso |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | --- | --- |
| TaoJ9yZUozEjBYfhGNwQGspVeXP4JqoPhu4K4gLGj1C | TAO | FAKE_LIQUIDITY | 6074041807.45 | 4.573943 | 0.00000000075303120146 | 99.99999992469498 | 1 | impersonator (The Anthropic Order) | https://www.coingecko.com/en/coins/the-anthropic-order | GEvdu9fn9y2MUPCKNYRegBDx2SsKo7HW6Ueos8bUqyWA | 6074041.80745 | 2026-12-04T16:52:13.141Z | 2026-12-04T16:52:13.141Z |
| 9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD | USDB | UNBACKED_LIQUIDITY | 500000294.79 | 5430.837446 | 0.000010861668488177494 | 99.99891383314086 | 1 | canonical |  | 4SoRLSBDRcjRF6kXrVTe3JdhHqDmiS9nnJwxD37b3crj | 19925.2919467995 | 2026-12-04T16:52:50.599Z | 2026-12-04T16:52:50.599Z |
| DrZ26cKJDksVRWib3DVVsjo9eeXccc7hKhDJviiYEEZY | YZY | THIN | 38057890.2422 | 1535560.049574 | 0.04034800772722062 | 95.88463486889582 | 0.01988431519152594 | canonical |  | DQ9weJhfiU4iL5LUoeshDrm5KxDHCMiSbnnKJz7buMcf | 27481.615555375272 | 2026-12-04T16:52:15.334Z | 2026-12-04T16:52:15.334Z |
| Bo9jh3wsmcC2AjakLWzNmKJ3SgtZmXEcSaW7L2FAvUsU | LIBRA | NO_ROUTE | 20900470.78 | 4553877.610313 | 0.2178839729615411 | 78.2116027108074 | 1 | canonical |  | BzzMNvfm7T6zSGFeLXzERmRxfKaNLdo4fSzvsisxcSzz | 20900.47078 | 2026-12-04T16:52:33.442Z | 2026-12-04T16:52:33.442Z |

---

Read-only on-chain measurements. No gas, no paid APIs, no chain mutation. LIQPROOF reports measurements, not investment advice.

<!-- LIQPROOF:BACKFILL:END -->

<!-- LIQPROOF:REFRESH:BEGIN -->
### 2026-12-04

- **findings**: 13 (previous snapshot: 0)
- **new findings**: 13
- **resolved findings**: 0
- **newly audited mints**: 65
- **coverage changes**: 0
- **pools polled**: 8
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 0

| verdict | symbol | mint | claimed_usd | deposited_usd | coverage |
| --- | --- | --- | ---: | ---: | ---: |
| UNBACKED_LIQUIDITY | USDB | 9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD | 500000294.79 | 5430.837446 | 0.000010861668488177494 |
| FAKE_LIQUIDITY | TAO | TaoJ9yZUozEjBYfhGNwQGspVeXP4JqoPhu4K4gLGj1C | 6074041807.45 | 4.573943 | 0.00000000075303120146 |
| DRAINED | BCH  | ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85 | 1915858592.7095 | 0.00000099346429943865 | 0.00000000000000051855 |
| FAKE_LIQUIDITY | USDT   | 7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w | 5937835648.2426 | 14.62437216443117 | 0.00000000246291292497 |
| FAKE_LIQUIDITY | TAO | TaoFYsbq8b45Qxig2pkMHFCKq62hvxQrU8aXZwHb1XY | 5526530195.64 | 10.166674 | 0.00000000183961249466 |
| DRAINED | BAT | BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp | 136304574.8123 | 25.596909 | 0.00000018779200210447 |
| FAKE_LIQUIDITY | ELON | EJFaWZHaySFmDiA5uR8eribX65aTXYUoidW6FucsMmp1 | 13983084.3596 | 0.00130866543 | 0.00000000009358918221 |
| UNBACKED_LIQUIDITY | SOL | So11111111111111111111111111111111111111112 | 2115269058.2025 | 175.61526881994 | 0.00000008302266236011 |
| UNBACKED_LIQUIDITY | USDT | Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB | 1973305873.3289 | 0.00000099346429943865 | 0.00000000000000050345 |
| UNBACKED_LIQUIDITY | WBTC | 3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh | 52605242.8234 | 5.790901667072758 | 0.0000001100822153129 |
<!-- LIQPROOF:REFRESH:END -->
