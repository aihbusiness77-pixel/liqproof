# Evidence — how the published set was produced

Generated 2026-12-04T19:56:40.730Z by `node bugs/collect-sweep-context.mjs`.

Source: `data/impersonators.json` (2026-12-04T18:22:01.402Z) and `data/verified-impersonators.json` (2026-12-04T18:24:57.927Z).

## The sweep

| stage | count |
|---|---:|
| mints scanned | 4,950 |
| name clusters | 99 |
| proven impersonators (name + ticker) | 191 |
| **confirmed name collisions — the published candidate set** | **119** |
| ticker-only collisions — reported separately, never published as fraud | 72 |

Advertised liquidity across the 119 confirmed name collisions: **$59,587,274,432** (unverified mining output).

Advertised liquidity across the 72 ticker-only collisions: **$44,148,379,515** (excluded weaker category).

## The on-chain verification

| field | value |
|---|---:|
| tokens verified against the chain | **16** |
| verdicts | FAKE_LIQUIDITY: 16 |
| advertised | **$35,798,963,104** |
| deposited | **$166** |
| overstatement | **215,950,297×** |
| deposit coverage | 4.631e-9 |

## Policy

- **Published:** Mints whose on-chain NAME is the registered name of a different canonical mint, AND whose pool was verified on chain with a receipt. Only these are published as findings.
- **Excluded (ticker-only):** A mint that merely spells another project's TICKER is a weaker category. It is reported as an observation and never published as fraud. No ticker-only mint is named as an impostor.
- **Withdrawn:** An earlier draft mislabelled the official Chiliz mint as a copycat. It is the canonical mint (CoinGecko maps chiliz -> 6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw, and the mint's own on-chain metadata agrees). That false positive was withdrawn; the official mint now appears only as a POOL-level control in the evidence bundles.

| mint | claims to be | pool | advertised | deposited | verdict |
|---|---|---|---:|---:|---|
| `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` | Tether   | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` | $5,713,819,515 | $15 | FAKE_LIQUIDITY |
| `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` | Aave | `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` | $3,317,523,013 | $20 | FAKE_LIQUIDITY |
| `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` | PayPal USD | `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` | $2,790,829,657 | $2 | FAKE_LIQUIDITY |
| `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h` | Aave | `JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM` | $2,668,263,606 | $8 | FAKE_LIQUIDITY |
| `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK` | PancakeSwap | `3Wt1bEBuWVLDpmMh46KFdBMC7SwnHerNi5XuY3nqH5qy` | $2,549,840,210 | $18 | FAKE_LIQUIDITY |
| `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5` | PAX Gold | `9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1` | $2,503,955,357 | $17 | FAKE_LIQUIDITY |
| `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn` | Aave | `4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP` | $2,233,370,235 | $5 | FAKE_LIQUIDITY |
| `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5` | Aave | `6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi` | $2,100,161,296 | $6 | FAKE_LIQUIDITY |
| `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC` | Raydium | `EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt` | $2,069,709,604 | $12 | FAKE_LIQUIDITY |
| `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r` | Render | `8QxgksYE3fjVtTSaDQwYKPjBR7noxwEfDwpt7sSePQ2i` | $1,709,830,958 | $18 | FAKE_LIQUIDITY |
| `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH` | Dash | `2hE6qhUqencNL1KU5t88yxcaBm5TdMRLepAndR2YxpCv` | $1,456,692,802 | $2 | FAKE_LIQUIDITY |
| `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i` | Dash | `FwZ8dEjJJQz857VkpjkDcAQStd2XgziA5tuJ73JJJdrb` | $1,455,964,745 | $3 | FAKE_LIQUIDITY |
| `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ` | Dash | `BENuRSEviJuvZAiq4HsBtyjCsyc14gaSJRrKhKCiWLK6` | $1,415,062,550 | $4 | FAKE_LIQUIDITY |
| `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU` | Dash | `8jFTMuf1MKeiH1BU1WQVbjzuSDf13W5WwdDpZoYP58pv` | $1,327,047,839 | $9 | FAKE_LIQUIDITY |
| `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN` | Backpack | `RPJKwqJFq1Xqe5aXrnN6TEQChqFvUjy4t138Ebjqk2d` | $1,249,791,625 | $23 | FAKE_LIQUIDITY |
| `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN` | Dash | `4PXFZYZzKsHwoTHNbXSWD1hWBSu4vBM8SPss4snFw5n6` | $1,237,100,092 | $3 | FAKE_LIQUIDITY |
