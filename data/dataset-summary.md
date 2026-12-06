# LIQPROOF dataset summary

<!-- LIQPROOF:BACKFILL:BEGIN -->
Generated 2026-12-05T21:36:51.089Z · run 621.6s · feed `all`

## Run

- **mints seen**: 4005
- **mints audited**: 60
- **errors**: 0
- **universe sources**: seeds:191, coingecko:7007, boosts_top:24, boosts_latest:24, profiles_latest:26, new_pools:40, trending_pools:20
- **free HTTP requests (DexScreener)**: 242
- **Solana RPC calls**: 371 · 429s 0

### RPC calls by method

| method | calls | free-tier limit |
| --- | ---: | --- |
| `getAccountInfo` | 183 | 50 / 10 s |
| `getMultipleAccounts` | 66 | 50 / 10 s (100 addresses each) |
| `getTransaction` | 61 | 10 / 10 s |
| `getSignaturesForAddress` | 60 | 10 / 10 s |

## Verdicts

| verdict | count |
| --- | ---: |
| CONSISTENT | 30 |
| FAKE_LIQUIDITY | 20 |
| THIN | 7 |
| UNBACKED_LIQUIDITY | 3 |

## Advertised vs deposited

- **total advertised**: $46.82B
- **total deposited**: $26.65M
- **overall coverage**: 0.06%
- **overstatement**: 1,757×

## False-positive guard

- **canonical index entries**: 7007
- **canonical mints protected**: 40
- **verdicts downgraded to UNBACKED_LIQUIDITY**: 0
- **accusations issued against a canonical mint**: 0 — the guard downgrades every one of them before the receipt is stored.

## Top findings

| mint | symbol | verdict | claimed_usd | deposited_usd | coverage | self_denominated_pct | price_impact | canonical | canonical_proof | pool | suspicion | first_seen_iso | last_seen_iso |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | --- | --- |
| TaoJ9yZUozEjBYfhGNwQGspVeXP4JqoPhu4K4gLGj1C | TAO | FAKE_LIQUIDITY | 6161661922.2594 | 4.574945 | 0.00000000074248555953 | 99.99999992463773 | 1 | impersonator (The Anthropic Order) | https://www.coingecko.com/en/coins/the-anthropic-order | GEvdu9fn9y2MUPCKNYRegBDx2SsKo7HW6Ueos8bUqyWA | 6074041.80745 | 2026-12-05T21:27:58.655Z | 2026-12-05T21:27:58.655Z |
| TaoFYsbq8b45Qxig2pkMHFCKq62hvxQrU8aXZwHb1XY | TAO | FAKE_LIQUIDITY | 5526530195.65 | 10.167529 | 0.00000000183976720294 | 99.9999998160194 | 1 | impersonator (The Anthropic Order) | https://www.coingecko.com/en/coins/the-anthropic-order | B8cYmeLmVYAdPoqrWURH3Eb97wFPzNouH7bVWRGzYSuc | 5526530.195649999 | 2026-12-05T21:28:04.464Z | 2026-12-05T21:28:04.464Z |
| 7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w | USDT   | FAKE_LIQUIDITY | 5036142472.6724 | 14.624372163967307 | 0.00000000290388372516 | 99.99999974498263 | 1 | impersonator (Tether) | https://www.coingecko.com/en/coins/tether | 286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF | 5713819.514957599 | 2026-12-05T21:28:00.135Z | 2026-12-05T21:28:00.135Z |
| 9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5 | PYUSD | FAKE_LIQUIDITY | 2831625178.9541 | 1.898326 | 0.00000000067040158214 | 99.99999993188634 | 1 | impersonator (PayPal USD) | https://www.coingecko.com/en/coins/paypal-usd | 4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf | 2790829.65668 | 2026-12-05T21:28:07.887Z | 2026-12-05T21:28:07.887Z |
| DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h | AAVE | FAKE_LIQUIDITY | 2698244383.9409 | 8.350488 | 0.00000000309478565014 | 99.99999968741272 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM | 2668263.6059499998 | 2026-12-05T21:28:12.046Z | 2026-12-05T21:28:12.046Z |
| PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5 | PAXG | FAKE_LIQUIDITY | 2572917451.9175 | 16.951092 | 0.00000000658827666133 | 99.99999930128321 | 1 | impersonator (PAX Gold) | https://www.coingecko.com/en/coins/pax-gold | 9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1 | 2503955.35665 | 2026-12-05T21:28:15.860Z | 2026-12-05T21:28:15.860Z |
| 8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn | AAVE | FAKE_LIQUIDITY | 2233370235.42 | 5.049132 | 0.00000000226076801774 | 99.99999977391336 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | 4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP | 2233370.2354200003 | 2026-12-05T21:28:29.126Z | 2026-12-05T21:28:29.126Z |
| F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5 | AAVE | FAKE_LIQUIDITY | 2147118331.3236 | 5.817415 | 0.00000000270940586512 | 99.99999972144884 | 1 | impersonator (Aave) | https://www.coingecko.com/en/coins/aave | 6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi | 2100161.29644 | 2026-12-05T21:28:37.872Z | 2026-12-05T21:28:37.872Z |
| FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC | RAY | FAKE_LIQUIDITY | 2069709604.03 | 12.177909 | 0.00000000588387326236 | 99.99999941160385 | 1 | impersonator (Raydium) | https://www.coingecko.com/en/coins/raydium | EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt | 2069709.60403 | 2026-12-05T21:28:50.814Z | 2026-12-05T21:28:50.814Z |
| ETHQHETwbDf7nyXtpK8xCXQAYvTviB29Y7VEsFEBihi1 | ETH | FAKE_LIQUIDITY | 1802854568.02 | 8.309982 | 0.00000000460934683663 | 99.99999953906482 | 1 | impersonator (The Ticker Is ETH) | https://www.coingecko.com/en/coins/the-ticker-is-eth | F5g1bCpsUt9CknMpH9tnZqnGH653HXMen9p3QBoCmqPW | 1802854.56802 | 2026-12-05T21:29:01.141Z | 2026-12-05T21:29:01.141Z |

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
### 2026-12-06

- **findings**: 13 (previous snapshot: 13)
- **new findings**: 0
- **resolved findings**: 0
- **newly audited mints**: 0
- **coverage changes**: 0
- **pools polled**: 16
- **liquidity events**: 0 (0 sudden)
- **findings surviving >1 snapshot**: 13
- **longest survival run**: 2 snapshot(s) — the claim has been false for that long, on-chain
<!-- LIQPROOF:REFRESH:END -->
