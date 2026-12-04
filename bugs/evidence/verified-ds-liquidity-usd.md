# Evidence — DexScreener `liquidity.usd` vs the real quote-side balance

Generated 2026-12-04T19:54:51.453Z by `node bugs/collect-ds-aggregate.mjs`.

Claim = DexScreener `liquidity.usd`. Truth = the SPL balance of the pool's quote vault, read over JSON-RPC.

**Total DexScreener liquidity.usd across the 16 verified mints: $30,085,143,589** · **Total actually deposited: $166** · overstatement **181,419,540×**

| mint | claims to be | pool | DexScreener liquidity.usd | real quote in vault | overstatement |
|---|---|---|---:|---:|---:|
| `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` | Tether   | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` | NO PAIR | 14.68188 USDT | ∞ |
| `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` | Aave | `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` | $3,317,523,013 | 20.252256 USDC | 163,810,047× |
| `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` | PayPal USD | `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` | $2,790,829,657 | 1.895549 USDC | 1,472,306,786× |
| `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h` | Aave | `JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM` | $2,668,263,606 | 8.347711 USDC | 319,640,151× |
| `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK` | PancakeSwap | `3Wt1bEBuWVLDpmMh46KFdBMC7SwnHerNi5XuY3nqH5qy` | $2,549,840,210 | 18.492635 USDC | 137,884,093× |
| `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5` | PAX Gold | `9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1` | $2,503,955,357 | 16.928603 USDC | 147,912,699× |
| `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn` | Aave | `4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP` | $2,233,370,235 | 5.048702 USDC | 442,365,233× |
| `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5` | Aave | `6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi` | $2,100,161,296 | 5.816875 USDC | 361,046,317× |
| `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC` | Raydium | `EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt` | $2,069,709,604 | 12.174597 USDC | 170,002,309× |
| `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r` | Render | `8QxgksYE3fjVtTSaDQwYKPjBR7noxwEfDwpt7sSePQ2i` | $1,709,830,958 | 18.027418 USDC | 94,846,137× |
| `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH` | Dash | `2hE6qhUqencNL1KU5t88yxcaBm5TdMRLepAndR2YxpCv` | $1,456,692,802 | 1.985873 USDC | 733,527,674× |
| `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i` | Dash | `FwZ8dEjJJQz857VkpjkDcAQStd2XgziA5tuJ73JJJdrb` | $1,455,964,745 | 2.540149 USDC | 573,180,843× |
| `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ` | Dash | `BENuRSEviJuvZAiq4HsBtyjCsyc14gaSJRrKhKCiWLK6` | $1,415,062,550 | 4.174394 USDC | 338,986,341× |
| `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU` | Dash | `8jFTMuf1MKeiH1BU1WQVbjzuSDf13W5WwdDpZoYP58pv` | $1,327,047,839 | 9.329097 USDC | 142,248,263× |
| `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN` | Backpack | `RPJKwqJFq1Xqe5aXrnN6TEQChqFvUjy4t138Ebjqk2d` | $1,249,791,625 | 22.829023 USDC | 54,745,734× |
| `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN` | Dash | `4PXFZYZzKsHwoTHNbXSWD1hWBSu4vBM8SPss4snFw5n6` | $1,237,100,092 | 3.307119 USDC | 374,071,841× |

## Tether   — `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`

- canonical: **Tether** `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` — https://www.coingecko.com/en/coins/tether
- pool: `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w
  - HTTP 200, Solana pairs returned: **0**
  - liquidity.usd for this pool: **$0**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF
  - HTTP 200, pair returned: **no**
- token accounts owned by the pool:
  - `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` — 14.68188 of `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (raw 14681880, 6 decimals)
  - `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` — 5,757,208,139.780421 of `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` (raw 5757208139780421, 6 decimals)
- real quote-side value in the vault: **$15**

## Aave — `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`

- canonical: **Aave** `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` — https://www.coingecko.com/en/coins/aave
- pool: `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$3,317,523,013**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` — 20,997,992.12589 of `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` (raw 20997992125890, 6 decimals)
  - `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` — 20.252256 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 20252256, 6 decimals)
- real quote-side value in the vault: **$20**

## PayPal USD — `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`

- canonical: **PayPal USD** `2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo` — https://www.coingecko.com/en/coins/paypal-usd
- pool: `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,790,829,657**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` — 2,791,666,987.299322 of `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` (raw 2791666987299322, 6 decimals)
  - `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` — 1.895549 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 1895549, 6 decimals)
- real quote-side value in the vault: **$2**

## Aave — `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h`

- canonical: **Aave** `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` — https://www.coingecko.com/en/coins/aave
- pool: `JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,668,263,606**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `7MipjuLbwPRtcBRTtgDnqvdNi3C64sGTDQ6gjq7pP1G1` — 8.347711 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 8347711, 6 decimals)
  - `AGfVAk41y3R3CanqsNiZTTuiNansUiBpHTY9GMFcYycJ` — 20,997,963.053616 of `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h` (raw 20997963053616, 6 decimals)
- real quote-side value in the vault: **$8**

## PancakeSwap — `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK`

- canonical: **PancakeSwap** `4qQeZ5LwSz6HuupUu8jCtgXyW1mYQcNbFAW1sWZp89HL` — https://www.coingecko.com/en/coins/pancakeswap-token
- pool: `3Wt1bEBuWVLDpmMh46KFdBMC7SwnHerNi5XuY3nqH5qy`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,549,840,210**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/3Wt1bEBuWVLDpmMh46KFdBMC7SwnHerNi5XuY3nqH5qy
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `F7BnvNpAGH8tCuuYYZoQAoohEC9shB7YTPKTnjsAh4E4` — 999,877,501.142593 of `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK` (raw 999877501142593, 6 decimals)
  - `HCVK29CdePpfbQNy3MLc32LcWk1C54JWQzQ1mSbBbLqL` — 18.492635 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 18492635, 6 decimals)
- real quote-side value in the vault: **$18**

## PAX Gold — `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5`

- canonical: **PAX Gold** `5GgRAEmv8ZxF2PR5hY72Qs5x1bnQ6UK2RbTPoqJ3wSwW` — https://www.coingecko.com/en/coins/pax-gold
- pool: `9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,503,955,357**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `91cFpHi5ZpXD4oMwaysCkV5erwSbEJHTLjfUq1UnH1c` — 16.928603 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 16928603, 6 decimals)
  - `ofTEqMdhHpo6sUM17hqMiEbmPEsYahFqviBWuBcrcSf` — 500,000.004211 of `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5` (raw 500000004211, 6 decimals)
- real quote-side value in the vault: **$17**

## Aave — `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn`

- canonical: **Aave** `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` — https://www.coingecko.com/en/coins/aave
- pool: `4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,233,370,235**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `Ayf9U6k5i2qCj8h3Wxzqio7arAYzVdjUFzdDwQGwM7mw` — 5.048702 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 5048702, 6 decimals)
  - `GNUZbEGQM9KrwgLCvBR5hcVs9d5pyg2jV39TSHy1tT4j` — 15,998,804.025648 of `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn` (raw 15998804025648, 6 decimals)
- real quote-side value in the vault: **$5**

## Aave — `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5`

- canonical: **Aave** `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` — https://www.coingecko.com/en/coins/aave
- pool: `6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,100,161,296**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `8qQmWEtfjLdYmQFhpufewBXfmSB5Ec1sQhi64gyK84Xc` — 15,998,793.042115 of `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5` (raw 15998793042115, 6 decimals)
  - `BD82v9k6vcD4hwiL9znyft6ycnR7mjCKffuDZp29u5Vx` — 5.816875 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 5816875, 6 decimals)
- real quote-side value in the vault: **$6**

## Raydium — `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC`

- canonical: **Raydium** `4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R` — https://www.coingecko.com/en/coins/raydium
- pool: `EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$2,069,709,604**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `s1mwNvUK8JvZ1b62KELF2t5MUHDkAdvP3U3rHjBdwtW` — 999,844,693.147723 of `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC` (raw 999844693147723, 6 decimals)
  - `24a1KZbBr6QKE7cHxSRazKcAfLGvVUHo2N2XwQgmgkFp` — 12.174597 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 12174597, 6 decimals)
- real quote-side value in the vault: **$12**

## Render — `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r`

- canonical: **Render** `rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof` — https://www.coingecko.com/en/coins/render-token
- pool: `8QxgksYE3fjVtTSaDQwYKPjBR7noxwEfDwpt7sSePQ2i`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,709,830,958**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/8QxgksYE3fjVtTSaDQwYKPjBR7noxwEfDwpt7sSePQ2i
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `9x7HeGL8eNdtB9MC3WryVjjjkJ3WZjHq6g2v6KSjYPSB` — 18.027418 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 18027418, 6 decimals)
  - `BCVRs1u397wj3VqVuqHQUpnEmBceqwwBEjhcBfELhtZn` — 999,821,344.174203 of `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r` (raw 999821344174203, 6 decimals)
- real quote-side value in the vault: **$18**

## Dash — `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH`

- canonical: **DASH** `8RWFpyz9VW7Wyv626v49f8ybzREcYhYDC19vaWedpump` — https://www.coingecko.com/en/coins/dash-3
- pool: `2hE6qhUqencNL1KU5t88yxcaBm5TdMRLepAndR2YxpCv`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,456,692,802**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/2hE6qhUqencNL1KU5t88yxcaBm5TdMRLepAndR2YxpCv
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `88EKXon3c9cnzsNRLVyMw1f8kfJxDhZedjMRah72snHS` — 20,993,984.001159 of `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH` (raw 20993984001159, 6 decimals)
  - `BbMasqQhQLnti8UrWsh4xhemRfjgXd96hZwAVdPVSqUr` — 1.985873 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 1985873, 6 decimals)
- real quote-side value in the vault: **$2**

## Dash — `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i`

- canonical: **DASH** `8RWFpyz9VW7Wyv626v49f8ybzREcYhYDC19vaWedpump` — https://www.coingecko.com/en/coins/dash-3
- pool: `FwZ8dEjJJQz857VkpjkDcAQStd2XgziA5tuJ73JJJdrb`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,455,964,745**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/FwZ8dEjJJQz857VkpjkDcAQStd2XgziA5tuJ73JJJdrb
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `DZB1cDHZitNwdLe22zR6y16V9hntfXEVRstdbexJCF4` — 2.540149 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 2540149, 6 decimals)
  - `FtxtjwUBtEgshE8T4UNARdzsXwvN43q9hzfmptdg6jJM` — 20,993,985.006689 of `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i` (raw 20993985006689, 6 decimals)
- real quote-side value in the vault: **$3**

## Dash — `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ`

- canonical: **DASH** `8RWFpyz9VW7Wyv626v49f8ybzREcYhYDC19vaWedpump` — https://www.coingecko.com/en/coins/dash-3
- pool: `BENuRSEviJuvZAiq4HsBtyjCsyc14gaSJRrKhKCiWLK6`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,415,062,550**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/BENuRSEviJuvZAiq4HsBtyjCsyc14gaSJRrKhKCiWLK6
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `4JKG5Bgg8dFuC4phs8cAAoRZPVPnUpZc2t7v5t9QW6nY` — 20,994,060.0167 of `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ` (raw 20994060016700, 6 decimals)
  - `HNiAKwvszBPuo9GpEeL85Xvgyab8N6QZePTiqc2gjQub` — 4.174394 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 4174394, 6 decimals)
- real quote-side value in the vault: **$4**

## Dash — `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU`

- canonical: **DASH** `8RWFpyz9VW7Wyv626v49f8ybzREcYhYDC19vaWedpump` — https://www.coingecko.com/en/coins/dash-3
- pool: `8jFTMuf1MKeiH1BU1WQVbjzuSDf13W5WwdDpZoYP58pv`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,327,047,839**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/8jFTMuf1MKeiH1BU1WQVbjzuSDf13W5WwdDpZoYP58pv
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `3DQCKn7wuyQqyog8dvzZ3n7U7zpTgZPHqYi2wxzBe8ce` — 20,993,637.135529 of `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU` (raw 20993637135529, 6 decimals)
  - `AJcqS14LAEkUdMG2U7WWP3mUxCFpZyXMUn8f9qzACUK1` — 9.329097 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 9329097, 6 decimals)
- real quote-side value in the vault: **$9**

## Backpack — `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN`

- canonical: **Backpack** `BPxxfRCXkUVhig4HS1Lh7kZqV6SPJhzfEk4x6fVBjPCy` — https://www.coingecko.com/en/coins/backpack
- pool: `RPJKwqJFq1Xqe5aXrnN6TEQChqFvUjy4t138Ebjqk2d`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,249,791,625**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/RPJKwqJFq1Xqe5aXrnN6TEQChqFvUjy4t138Ebjqk2d
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `R6Zv4UtDvJvi4EK6ebFrTF6tbFjYwC7NsFZF7NQYDcF` — 999,787,999.526562 of `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN` (raw 999787999526562, 6 decimals)
  - `CHbWuprWcRjaiNcbfJJkmvnApcvViz1UCTVcP9wzYePf` — 22.829023 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 22829023, 6 decimals)
- real quote-side value in the vault: **$23**

## Dash — `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN`

- canonical: **DASH** `8RWFpyz9VW7Wyv626v49f8ybzREcYhYDC19vaWedpump` — https://www.coingecko.com/en/coins/dash-3
- pool: `4PXFZYZzKsHwoTHNbXSWD1hWBSu4vBM8SPss4snFw5n6`
- DexScreener token endpoint: https://api.dexscreener.com/tokens/v1/solana/8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN
  - HTTP 200, Solana pairs returned: **1**
  - liquidity.usd for this pool: **$1,237,100,092**
- DexScreener pair endpoint: https://api.dexscreener.com/latest/dex/pairs/solana/4PXFZYZzKsHwoTHNbXSWD1hWBSu4vBM8SPss4snFw5n6
  - HTTP 200, pair returned: **yes**
- token accounts owned by the pool:
  - `2hQfmr7NX7XyEWuQpP5eL9pNBtqubDTP56MXiBqy97HY` — 20,995,940.042083 of `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN` (raw 20995940042083, 6 decimals)
  - `6AMNdCpGcWiq921NkGPgXFNu5sxFUnbFbA2RmA64gj9Q` — 3.307119 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 3307119, 6 decimals)
- real quote-side value in the vault: **$3**
