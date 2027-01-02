# LIQPROOF dataset summary

<!-- LIQPROOF:BACKFILL:BEGIN -->
Generated 2026-12-06T23:52:45.489Z · run 618.7s · feed `all`

## Run

- **mints seen**: 3641
- **mints audited**: 60
- **errors**: 0
- **universe sources**: seeds:191, coingecko:6985, boosts_top:24, boosts_latest:24, profiles_latest:22, new_pools:40, trending_pools:20
- **free HTTP requests (DexScreener)**: 9
- **Solana RPC calls**: 371 · 429s 0

### RPC calls by method

| method | calls | free-tier limit |
| --- | ---: | --- |
| `getAccountInfo` | 184 | 50 / 10 s |
| `getMultipleAccounts` | 66 | 50 / 10 s (100 addresses each) |
| `getSignaturesForAddress` | 60 | 10 / 10 s |
| `getTransaction` | 60 | 10 / 10 s |

## Verdicts

| verdict | count |
| --- | ---: |
| CONSISTENT | 31 |
| FAKE_LIQUIDITY | 20 |
| THIN | 5 |
| UNBACKED_LIQUIDITY | 4 |

## Advertised vs deposited

- **total advertised**: $46.31B
- **total deposited**: $28.79M
- **overall coverage**: 0.06%
- **overstatement**: 1,608×

## False-positive guard

- **canonical index entries**: 6985
- **canonical mints protected**: 40
- **verdicts downgraded to UNBACKED_LIQUIDITY**: 0
- **accusations issued against a canonical mint**: 0 — the guard downgrades every one of them before the receipt is stored.

## Top findings

| mint | symbol | verdict | claimed_usd | deposited_usd | coverage | self_denominated_pct | price_impact | canonical | canonical_proof | pool | suspicion | first_seen_iso | last_seen_iso |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | --- | --- |
| TaoJ9yZUozEjBYfhGNwQGspVeXP4JqoPhu4K4gLGj1C | TAO | FAKE_LIQUIDITY | 6074041807.45 | 4.575613 | 0.00000000075330614195 | 99.99999992466748 | 1 | impersonator (The Anthropic Order) | https://www.coingecko.com/en/coins/the-anthropic-order | GEvdu9fn9y2MUPCKNYRegBDx2SsKo7HW6Ueos8bUqyWA | 6074041.80745 | 2026-12-06T23:42:34.089Z | 2026-12-06T23:42:34.089Z |
| TaoFYsbq8b45Qxig2pkMHFCKq62hvxQrU8aXZwHb1XY | TAO | FAKE_LIQUIDITY | 5526530195.65 | 10.168099 | 0.00000000183987034179 | 99.99999981600907 | 1 | impersonator (The Anthropic Order) | https://www.coingecko.com/en/coins/the-anthropic-order | B8cYmeLmVYAdPoqrWURH3Eb97wFPzNouH7bVWRGzYSuc | 5526530.195649999 | 2026-12-06T23:42:50.182Z | 2026-12-06T23:42:50.182Z |
| 7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w | USDT   | FAKE_LIQUIDITY | 5036142472.6724 | 14.624372163967307 | 0.00000000290388372516 | 99.99999974498263 | 1 | impersonator (Tether) | https://www.coingecko.com/en/coins/tether | 286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF | 5713819.514957599 | 2026-12-06T23:42:36.175Z | 2026-12-06T23:42:36.175Z |
| 9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5 | PYUSD | FAKE_LIQUIDITY | 2794976720.9941 | 1.901621 | 0.00000000068037096185 | 99.99999993178535 | 1 | impersonator (PayPal USD) | https://www.coingecko.com/en/coins/paypal-usd | 4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf | 2790829.65669 | 2026-12-06T23:43:03.017Z | 2026-12-06T23:43:03.017Z |
| DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h | AAVE | FAKE_LIQUIDITY | 2668263605.96 | 8.353783 | 0.00000000313079374217 | 99.9999996869194 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM | 2668263.60596 | 2026-12-06T23:43:07.242Z | 2026-12-06T23:43:07.242Z |
| PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5 | PAXG | FAKE_LIQUIDITY | 2503955356.67 | 16.965418 | 0.00000000677544747545 | 99.99999932245517 | 1 | impersonator (PAX Gold) | https://www.coingecko.com/en/coins/pax-gold | 9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1 | 2503955.35667 | 2026-12-06T23:43:21.251Z | 2026-12-06T23:43:21.251Z |
| 8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn | AAVE | FAKE_LIQUIDITY | 2233370235.42 | 5.049777 | 0.00000000226105681893 | 99.99999977388447 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | 4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP | 2233370.2354200003 | 2026-12-06T23:43:29.797Z | 2026-12-06T23:43:29.797Z |
| F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5 | AAVE | FAKE_LIQUIDITY | 2100161296.45 | 5.818225 | 0.00000000277037054717 | 99.99999972294188 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | 6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi | 2100161.2964500003 | 2026-12-06T23:43:40.848Z | 2026-12-06T23:43:40.848Z |
| FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC | RAY | FAKE_LIQUIDITY | 2069709604.04 | 12.180669 | 0.00000000588520678274 | 99.99999941147048 | 1 | impersonator (Raydium) | https://www.coingecko.com/en/coins/raydium | EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt | 2069709.60404 | 2026-12-06T23:43:52.028Z | 2026-12-06T23:43:52.028Z |
| ETHQHETwbDf7nyXtpK8xCXQAYvTviB29Y7VEsFEBihi1 | ETH | FAKE_LIQUIDITY | 1802854568.03 | 8.318254 | 0.00000000461393511574 | 99.99999953860599 | 1 | impersonator (The Ticker Is ETH) | https://www.coingecko.com/en/coins/the-ticker-is-eth | F5g1bCpsUt9CknMpH9tnZqnGH653HXMen9p3QBoCmqPW | 1802854.56803 | 2026-12-06T23:44:05.700Z | 2026-12-06T23:44:05.700Z |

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
### 2026-12-07

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 3 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-08

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 4 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-09

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 5 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-10

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 4 (3 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 6 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-11

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 7 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-12

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 8 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-13

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 2 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 9 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-14

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 10 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-15

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 3 (2 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 11 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-16

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 12 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-17

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 2 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 13 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-18

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 14 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-19

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 15 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-20

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 16 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-21

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 17 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-22

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 4 (3 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 18 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-23

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 19 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-24

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 20 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-25

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 3 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 21 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-26

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 22 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-27

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 4 (3 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 23 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-28

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 24 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-29

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 3 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 25 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-30

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 26 snapshot(s) — the claim has been false for that long, on-chain
### 2026-12-31

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 4 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 27 snapshot(s) — the claim has been false for that long, on-chain
### 2027-01-01

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 1 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 28 snapshot(s) — the claim has been false for that long, on-chain
### 2027-01-02

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 3 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 29 snapshot(s) — the claim has been false for that long, on-chain
<!-- LIQPROOF:REFRESH:END -->
