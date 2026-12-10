# Evidence — DexScreener / GeckoTerminal liquidity claims vs on-chain vault balances

Generated 2026-12-10T02:00:03.747Z by `node bugs/collect-evidence.mjs`.

Claim = aggregator endpoint (GET). Truth = `getTokenAccountsByOwner` on Solana mainnet (read-only).

> **These are the values read at the timestamp above, and they are a
> snapshot.** `reserve_in_usd` and `liquidity.usd` are live aggregates: the
> pool owner's own token count multiplied by a moving price, plus the real
> quote balance. The dollar amounts move between reads - the pools keep
> trading, and some of them get drained. The **coverage ratio** (the
> overstatement column) does not move, and it is the finding. Re-run
> `node bugs/collect-evidence.mjs` to read them again; the 2026-12-04
> generation is archived under `bugs/evidence/archive/2026-12-04/`, so the
> drift between two captures is a computable fact rather than a
> recollection.

| case | pool | DexScreener liquidity.usd | GeckoTerminal reserve_in_usd | real quote in vault | overstatement |
|---|---|---:|---:|---:|---:|
| tether-impostor-pool-286pz | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` | NO PAIRS | $5,036,142,473 | 14.68188 quote | 343,017,548× |
| aave-impostor-pool-bxsws | `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` | $3,317,522,991 | $3,277,837,640 | 9.671694 USDC | 343,013,643× |
| paypal-usd-impostor-pool-4ctjd | `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` | $2,790,829,657 | $2,759,784,788 | 1.910433 USDC | 1,460,836,186× |
| bat-impostor-pool-9nbcu | `9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD` | $136,104,297 | $132,034,524 | 16.666275 USDC | 8,166,450× |
| ousd-healthy-pool-bqcfm | `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu` | $15,752,484 | $15,552,706 | 9,104,390.997684 USDC | 2× |
| chiliz-official-meteora-pool-2qmi9 | `2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc` | NO PAIRS | $42,227 | 125.910552 USDC | 335× |

## Raydium CLMM pool 286pz… — aggregators claim $5,036,142,473, the vault holds 14.68188

- mint: `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`
- pool: `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w
  - pairs returned for this mint: **0**
  - claim for this pool: **$0**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$5,036,142,473**
- on-chain token accounts owned by the pool:
  - `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` — 14.68188 of `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (raw 14681880, 6 decimals)
  - `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` — 5,757,208,139.780421 of `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` (raw 5757208139780421, 6 decimals)
- real quote-side value in the vault: **$15** (14.68188 tokens)

## Raydium pool BXsWs… — aggregators claim $3,317,522,991, the vault holds 9.671694

- mint: `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`
- pool: `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh
  - pairs returned for this mint: **1**
  - claim for this pool: **$3,317,522,991**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$3,277,837,640**
- on-chain token accounts owned by the pool:
  - `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` — 20,997,992.049726 of `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` (raw 20997992049726, 6 decimals)
  - `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` — 9.671694 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 9671694, 6 decimals)
- real quote-side value in the vault: **$10** (9.671694 tokens)

## Raydium pool 4cTJd… — aggregators claim $2,790,829,657, the vault holds 1.910433

- mint: `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`
- pool: `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5
  - pairs returned for this mint: **1**
  - claim for this pool: **$2,790,829,657**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$2,759,784,788**
- on-chain token accounts owned by the pool:
  - `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` — 2,791,666,987.313643 of `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` (raw 2791666987313643, 6 decimals)
  - `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` — 1.910433 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 1910433, 6 decimals)
- real quote-side value in the vault: **$2** (1.910433 tokens)

## Raydium CLMM pool 9NBCu… — aggregators claim $136,104,297, the vault holds 16.666275

- mint: `BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp`
- pool: `9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp
  - pairs returned for this mint: **1**
  - claim for this pool: **$136,104,297**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$132,034,524**
- on-chain token accounts owned by the pool:
  - `4uQTB9gJxomvXezA7NAD33UoX4hgWCzs23Y3Aqc6fjnf` — 16.666275 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 16666275, 6 decimals)
  - `7nGe6YMd99oMN1ZsYHTpF88zqd6M91QQyik5iGf9pMkS` — 997,768,958.863096 of `BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp` (raw 997768958863096, 6 decimals)
- real quote-side value in the vault: **$17** (16.666275 tokens)

## Orca Whirlpool OUSD/USDC pool BqCfm… — HEALTHY control — aggregators claim $15,752,484, the vault holds 9,104,390.997684

- mint: `ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB`
- pool: `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB
  - pairs returned for this mint: **1**
  - claim for this pool: **$15,752,484**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB/pools
  - pools returned for this mint: **1**
  - claim for this pool: **$15,552,706**
- on-chain token accounts owned by the pool:
  - `2robQfGv4UswLPLiuv6muwxYvsa77tFq46bGptxDKqR1` — 9,104,390.997684 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 9104390997684, 6 decimals)
- real quote-side value in the vault: **$9,104,391** (9,104,390.997684 tokens)

## OFFICIAL Chiliz mint, Meteora pool 2QMi9… — the POOL claim is unbacked, the TOKEN is genuine — aggregators claim $42,227, the vault holds 125.910552

- mint: `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw`
- pool: `2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc`
- DexScreener: https://api.dexscreener.com/tokens/v1/solana/6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw
  - pairs returned for this mint: **0**
  - claim for this pool: **$0**
- GeckoTerminal: https://api.geckoterminal.com/api/v2/networks/solana/tokens/6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw/pools
  - pools returned for this mint: **5**
  - claim for this pool: **$42,227**
- on-chain token accounts owned by the pool:
  - `73ciZugsrVvdp6DS46exZPLWpsAoXeVSEy7wZyix45JF` — 3,542,329.503297 of `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw` (raw 354232950329748, 8 decimals)
  - `EzKjxMxCYgHHTJYMpe1yn6cSsacfsAfiQhGZvYRVjthQ` — 125.910552 of `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (raw 125910552, 6 decimals)
- real quote-side value in the vault: **$126** (125.910552 tokens)
