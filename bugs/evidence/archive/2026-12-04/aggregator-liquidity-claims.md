# Evidence — DexScreener / GeckoTerminal liquidity claims vs on-chain vault balances

Generated 2026-12-04T19:55:04.396Z by `node bugs/collect-evidence.mjs`.

> **These are the values read at the timestamp above.** The pools keep
> trading, so the aggregator columns move between reads; the on-chain
> column and the drain transactions do not. Regenerate with
> `node bugs/collect-evidence.mjs`.

Claim = aggregator endpoint (GET). Truth = `getTokenAccountsByOwner` on Solana mainnet (read-only).

<!-- liqproof:constants: the captured column carries the timestamp of each aggregate; the amounts are what they read then -->
| case | pool | DexScreener liquidity.usd | GeckoTerminal reserve_in_usd | real quote in vault | overstatement |
|---|---|---:|---:|---:|---:|
| tether-impostor-pool-286pz | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` | NO PAIRS | $5,594,402,299 | 14.68188 quote | 381,041,277× |
| aave-impostor-pool-bxsws | `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` | $3,317,523,013 | $3,280,263,246 | 20.252256 USDC | 163,810,047× |
| paypal-usd-impostor-pool-4ctjd | `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` | $2,790,829,657 | $2,714,591,392 | 1.895549 USDC | 1,472,306,786× |
| bat-impostor-pool-9nbcu | `9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD` | $136,104,320 | $134,858,478 | 27.637767 USDC | 4,924,577× |
| ousd-healthy-pool-bqcfm | `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu` | $18,721,730 | $18,671,812 | 12,688,782.366916 USDC | 1× |
| chiliz-official-meteora-pool-2qmi9 | `2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc` | $38,909 | $36,674 | 128.645749 USDC | 302× |

## Raydium CLMM pool 286pz… — aggregators claim $5,594,402,299, the vault holds 14.68188

- mint: `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`
- pool: `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w
  - pairs returned for this mint: **0**
  - claim for this pool: **$0**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$5,594,402,299**
- on-chain token accounts owned by the pool:
  - `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` — 14.68188 of `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (raw 14681880, 6 decimals)
  - `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` — 5,757,208,139.780421 of `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` (raw 5757208139780421, 6 decimals)
- real quote-side value in the vault: **$15** (14.68188 tokens)

## Raydium pool BXsWs… — aggregators claim $3,317,523,013, the vault holds 20.252256

- mint: `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`
- pool: `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh
  - pairs returned for this mint: **1**
  - claim for this pool: **$3,317,523,013**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$3,280,263,246**
- on-chain token accounts owned by the pool:
  - `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` — 20,997,992.12589 of `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` (raw 20997992125890, 6 decimals)
  - `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` — 20.252256 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 20252256, 6 decimals)
- real quote-side value in the vault: **$20** (20.252256 tokens)

## Raydium pool 4cTJd… — aggregators claim $2,790,829,657, the vault holds 1.895549

- mint: `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`
- pool: `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5
  - pairs returned for this mint: **1**
  - claim for this pool: **$2,790,829,657**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$2,714,591,392**
- on-chain token accounts owned by the pool:
  - `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` — 2,791,666,987.299322 of `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` (raw 2791666987299322, 6 decimals)
  - `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` — 1.895549 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 1895549, 6 decimals)
- real quote-side value in the vault: **$2** (1.895549 tokens)

## Raydium CLMM pool 9NBCu… — aggregators claim $136,104,320, the vault holds 27.637767

- mint: `BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp`
- pool: `9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp
  - pairs returned for this mint: **1**
  - claim for this pool: **$136,104,320**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$134,858,478**
- on-chain token accounts owned by the pool:
  - `4uQTB9gJxomvXezA7NAD33UoX4hgWCzs23Y3Aqc6fjnf` — 27.637767 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 27637767, 6 decimals)
  - `7nGe6YMd99oMN1ZsYHTpF88zqd6M91QQyik5iGf9pMkS` — 997,769,049.977664 of `BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp` (raw 997769049977664, 6 decimals)
- real quote-side value in the vault: **$28** (27.637767 tokens)

## Orca Whirlpool OUSD/USDC pool BqCfm… — HEALTHY control — aggregators claim $18,721,730, the vault holds 12,688,782.366916

- mint: `ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB`
- pool: `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB
  - pairs returned for this mint: **1**
  - claim for this pool: **$18,721,730**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$18,671,812**
- on-chain token accounts owned by the pool:
  - `2robQfGv4UswLPLiuv6muwxYvsa77tFq46bGptxDKqR1` — 12,688,782.366916 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 12688782366916, 6 decimals)
- real quote-side value in the vault: **$12,688,782** (12,688,782.366916 tokens)

## OFFICIAL Chiliz mint, Meteora pool 2QMi9… — the POOL claim is unbacked, the TOKEN is genuine — aggregators claim $38,909, the vault holds 128.645749

- mint: `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw`
- pool: `2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw
  - pairs returned for this mint: **1**
  - claim for this pool: **$38,909**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw/pools
  - pools returned for this mint: **5**
  - claim for this pool: **$36,674**
- on-chain token accounts owned by the pool:
  - `73ciZugsrVvdp6DS46exZPLWpsAoXeVSEy7wZyix45JF` — 3,542,077.126688 of `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw` (raw 354207712668778, 8 decimals)
  - `EzKjxMxCYgHHTJYMpe1yn6cSsacfsAfiQhGZvYRVjthQ` — 128.645749 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 128645749, 6 decimals)
- real quote-side value in the vault: **$129** (128.645749 tokens)
