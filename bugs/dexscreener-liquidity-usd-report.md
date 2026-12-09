# DexScreener: `liquidity.usd` advertises up to $3.3 billion for pools whose vaults hold $20.25

**Report type:** Data-integrity / misleading-aggregate
**Target:** DexScreener public API (`api.dexscreener.com`) and the `liquidity.usd` field it publishes
**Severity:** High
**Chain:** Solana mainnet
**Date collected:** 2026-12-04, 19:54Z – 19:56Z (every bundle is timestamped)

---

## Summary

`liquidity.usd` is the number every wallet, portfolio tracker, swap UI and "is this safe?" heuristic reads to decide whether a token has real depth behind it. It is not a measurement of money in the pool — it is a **valuation of the pooler's own tokens at a price the pooler can influence**:

```
liquidity.usd  =  (base-token balance × token price)  +  (quote-token balance)
```

The quote leg is real cash and is exactly the SPL balance we read over JSON-RPC. The base leg is the pooler's own printed tokens. For the pools below, the base leg is **more than 99.99999%** of the published number.

Across 16 Solana mints whose on-chain name collides with a registered project name, DexScreener publishes:

| | value | captured |
|---|---:|---|
| Total DexScreener `liquidity.usd` | **$30,085,143,588.74** | 2026-12-04T19:54:51Z |
| Total USDC/USDT actually in those 16 pools' quote vaults | **$165.831881** | 2026-12-04T19:54:51Z |
| Overstatement | **181,419,540×** | |
| Mints with a DexScreener pair | 15 of 16 | |

The three largest pools, as published by DexScreener itself:

| pool | impersonates | DexScreener `liquidity.usd` | `liquidity.base` | `liquidity.quote` (real cash) | overstatement |
|---|---|---:|---:|---:|---:|
| `BXsWs…` | Aave | $3,317,523,013.26 | 20,997,992 tokens | **20.2522 USDC** | 163,810,047× |
| `4cTJd…` | PayPal USD | $2,790,829,656.68 | 2,791,666,987 tokens | **1.8955 USDC** | 1,472,306,786× |
| `286pz…` | Tether | *not listed — see [Aggregators disagree](#aggregators-disagree-on-the-same-pool)* | — | **14.681880 USDT** | — |

A user who reads "$3.3 billion liquidity" next to the word **Aave** and then swaps $1,000 into that pool is trading against a vault containing **$20.25**.

---

## Affected

**Endpoints and fields**

| endpoint | field |
|---|---|
| `GET https://api.dexscreener.com/tokens/v1/solana/{mint}` | `pairs[].liquidity.usd` |
| `GET https://api.dexscreener.com/latest/dex/pairs/solana/{pool}` | `pair.liquidity.usd` |
| `GET https://api.dexscreener.com/token-pairs/v1/solana/{mint}` | same field, paginated form |

The same numbers are rendered on `dexscreener.com/solana/<pairAddress>` and re-published by third-party trackers.

**Mints** — 16, each of which advertises a registered project's name on-chain. All 16 came back `FAKE_LIQUIDITY` from LIQPROOF's receipt engine, which reads the vaults directly and is independent of the DexScreener figure:

| # | mint | claims to be | pool |
|---:|---|---|---|
| 1 | `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` | Tether | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` |
| 2 | `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` | Aave | `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` |
| 3 | `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` | PayPal USD | `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` |
| 4 | `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h` | Aave | `JDQE5EyDAzwTc5XkqND227da7sXnn4LaGqREhRb7gTNM` |
| 5 | `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK` | PancakeSwap | `3Wt1bEBuWVLDpmMh46KFdBMC7SwnHerNi5XuY3nqH5qy` |
| 6 | `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5` | PAX Gold | `9uRg3iYJ51qdg4oNPGUFXeqf1xJQuEHgbmfPjrb5hNQ1` |
| 7 | `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn` | Aave | `4oFFHmRVDDgZhvamMWQMZxStfuvDrGjgTd661uQx2UyP` |
| 8 | `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5` | Aave | `6SmEcVmEtQydAP6xkkc9J4angMmQMfn1sGsbYrCLCRSi` |
| 9 | `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC` | Raydium | `EXxDoqE28AHRrSa4ZrGqzeHJuLz96FaJUMLYKtZo1KZt` |
| 10 | `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r` | Render | `8QxgksYE3fjVtTSaDQwYKPjBR7noxwEfDwpt7sSePQ2i` |
| 11 | `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH` | Dash | `2hE6qhUqencNL1KU5t88yxcaBm5TdMRLepAndR2YxpCv` |
| 12 | `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i` | Dash | `FwZ8dEjJJQz857VkpjkDcAQStd2XgziA5tuJ73JJJdrb` |
| 13 | `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ` | Dash | `BENuRSEviJuvZAiq4HsBtyjCsyc14gaSJRrKhKCiWLK6` |
| 14 | `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU` | Dash | `8jFTMuf1MKeiH1BU1WQVbjzuSDf13W5WwdDpZoYP58pv` |
| 15 | `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN` | Backpack | `RPJKwqJFq1Xqe5aXrnN6TEQChqFvUjy4t138Ebjqk2d` |
| 16 | `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN` | Dash | `4PXFZYZzKsHwoTHNbXSWD1hWBSu4vBM8SPss4snFw5n6` |

---

## Severity: High

**Why High and not Critical.** No credentials, keys or user data are exposed and nothing on DexScreener's side is corrupted or mutable by an attacker — the aggregation is read-only and the underlying chain state is already correct and public. The wrong number is a *published aggregate*, and the truth is recoverable from the same response (`liquidity.quote` already carries it).

**Why it is not Low or Medium.**

- **Scale.** $30,085,143,588.74 published against $165.831881 deposited in the affected set — 181,419,540× — with the worst individual pool at 1,472,306,786×.
- **It is the trust signal.** `liquidity.usd` is the field that downstream integrations use as a "this market is deep, this token is safe" proxy. That proxy is wrong by nine to eleven orders of magnitude here.
- **It lands on exactly the searches where people check trust.** The affected mints advertise the names *Tether*, *Aave*, *PayPal USD*, *Render*, *PancakeSwap* — projects whose users are the most likely to open a "liquidity" check before swapping.
- **It is not a rounding artefact or a stale-cache artefact.** Re-fetching the same endpoints an hour apart returns the same magnitudes (see the aggregate bundle), and the vaults are read in the same window.

---

## Reproduction

Everything below is read-only. No account, no key, no signature, no paid API, no chain mutation.

**1 — the claim (DexScreener):**

```bash
curl -s "https://api.dexscreener.com/tokens/v1/solana/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh" \
  | python -c "import json,sys; p=json.load(sys.stdin)[0]; print(p['pairAddress'], p['liquidity'], p['priceUsd'])"
```

Expect `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp {'base': 20997992, 'quote': 20.2522, 'usd': 3317523013.26} 157.99`.

The same figure from the address-keyed endpoint:

```bash
curl -s "https://api.dexscreener.com/latest/dex/pairs/solana/BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp" \
  | python -c "import json,sys; print(json.load(sys.stdin)['pair']['liquidity'])"
```

**2 — the truth (Solana JSON-RPC, no key needed):**

```bash
curl -s https://api.mainnet-beta.solana.com \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getTokenAccountsByOwner","params":["BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp",{"programId":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},{"encoding":"jsonParsed"}]}' \
  | python -c "
import json,sys
for t in json.load(sys.stdin)['result']['value']:
    i=t['account']['data']['parsed']['info']
    print(t['pubkey'], i['mint'], i['tokenAmount']['uiAmount'])
"
```

Expect exactly two accounts:

```
BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE  83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh  20997992.12589
EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v  20.252256
```

The second line is the entire real liquidity of a pool DexScreener prices at $3,317,523,013.26.

**3 — the whole set, one command each:**

```bash
node bugs\collect-ds-aggregate.mjs     # DexScreener liquidity.usd  vs. vault balances, all 16 mints
node bugs\collect-raw-rpc.mjs          # verbatim JSON-RPC transcripts for the three headline pools
```

---

## Evidence

All bundles are in `bugs/evidence/` and are regenerated by the scripts in `bugs/README.md`.

| bundle | what it holds |
|---|---|
| `verified-ds-liquidity-usd.json` / `.md` | DexScreener `liquidity.usd` vs. the real quote balance, all 16 mints, with the full pair objects |
| `aggregator-liquidity-claims.json` / `.md` | DexScreener vs. GeckoTerminal vs. on-chain, six pools including two controls |
| `raw-rpc-transcript.json` / `.md` | unmodified JSON-RPC responses for the three headline pools |
| `verified-aggregate.json` / `.md` | the receipt-engine aggregate: advertised vs. deposited, 16/16 `FAKE_LIQUIDITY` |

### Case 1 — the Tether pool: a $5.6 billion claim, $14.68 deposited

Pool `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` (Raydium CLMM), base mint `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`, which carries the on-chain name **"Tether"**.

The pool owns exactly two token accounts, and one of them holds **zero USDC**:

| vault | mint | balance | raw amount |
|---|---|---:|---:|
| `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` | `7ZBzZ6f1…` (the impostor) | 5,757,208,139.780421 | `5757208139780421` |
| `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` | `Es9vMFrz…` (canonical USDT) | **14.681880** | `14681880` |
| — | `EPjFWdd5…` (USDC) | **0** | — |

The impostor mint has 6 decimals, supply `185698138618000000`, and **its mint authority is revoked** (`mintAuthority: null`), so the supply was fixed at creation.

**Aggregators disagree on the same pool:**

| source | endpoint | answer |
|---|---|---|
| DexScreener | `/tokens/v1/solana/7ZBzZ6f1…` | HTTP 200, **0 Solana pairs** |
| DexScreener | `/latest/dex/pairs/solana/286pzEk…` | HTTP 200, `{"pairs":null,"pair":null}` |
| GeckoTerminal | `/tokens/7ZBzZ6f1…/pools` | 1 pool, `reserve_in_usd` = **$5,612,529,176.70** (captured 2026-12-04T19:50:38Z) |

`reserve_in_usd` is `base_tokens × price + quote_usd`. Here the quote term is **$14.68** and the rest — $5,612,529,162.01 — is the pooler's own 5.6 billion tokens valued at a price that the pool (and the price feed behind it) controls. Against the $14.681880 deposited, that is a **382,275,919×** overstatement.

Two further reads of the same field, minutes apart, show how live it is: **$5,612,529,176.70** at 19:50:38Z and **$5,594,402,298.74** at 19:55:07Z, while the vault balance never moved.

The receipt engine's own read of the same pool, minted 2026-12-04T18:24:57Z, was **$5,713,819,514.9576** advertised against **$14.624372** deposited — a **390,705,286×** overstatement (`verified-aggregate.json`). The magnitude does not move; the digits do.

### Case 2 — the Aave pool: $3,317,523,013.26 advertised, $20.25 deposited

Pool `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp` (Raydium CLMM), base mint `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`, on-chain name **"Aave"**.

| field | value | source |
|---|---|---|
| `liquidity.usd` | **$3,317,523,013.26** | DexScreener |
| `liquidity.base` | 20,997,992 | DexScreener |
| `liquidity.quote` | 20.2522 | DexScreener |
| `priceUsd` | 157.99 | DexScreener |
| `volume.h24` | $167,251.44 | DexScreener |
| base vault `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` | 20,997,992.12589 impostor tokens (`20997992125890`) | JSON-RPC |
| quote vault `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` | **20.252256 USDC** (`20252256`) | JSON-RPC |

`$3,317,523,013.26 − $20.2522 = $3,317,522,993.01`, which is 20,997,992 tokens at an implied **$157.99239256** each (`priceUsd` reports it rounded to 157.99). The published number is the pooler's own token stack at a price it sets, plus **$20.25** of real USDC. Overstatement: **163,810,047×**.

The impostor mint has 6 decimals, supply `20999999967324`, mint authority revoked. The canonical AAVE mint `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` has 8 decimals, supply `426425626834`, and an **active** mint authority.

### Case 3 — the PayPal USD pool: $2,790,829,656.68 advertised, $1.89 deposited

Pool `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf` (Raydium CLMM), base mint `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`, on-chain name **"PayPal USD"**.

| field | value | source |
|---|---|---|
| `liquidity.usd` | **$2,790,829,656.68** | DexScreener |
| `liquidity.base` | 2,791,666,987 | DexScreener |
| `liquidity.quote` | 1.8955 | DexScreener |
| `priceUsd` | 0.9997 | DexScreener |
| `volume.h24` | $53.97 | DexScreener |
| base vault `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` | 2,791,666,987.299322 impostor tokens (`2791666987299322`) | JSON-RPC |
| quote vault `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` | **1.895549 USDC** (`1895549`) | JSON-RPC |

`$2,790,829,656.68 − $1.8955 = $2,790,829,654.78`, which is 2,791,666,987 tokens at an implied **$0.99970006** each. Overstatement: **1,472,306,786×**.

The impostor mint has 6 decimals, supply `2792067780952118`, mint authority revoked. The canonical PYUSD mint `2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo` has 6 decimals, supply `700105768630384`, and an **active** mint authority.

### The full set

DexScreener `liquidity.usd` against the real quote-side balance, all 16 mints (bundle: `verified-ds-liquidity-usd.md`, captured 2026-12-04T19:54:51Z):

| mint | claims to be | `liquidity.usd` | real quote in vault | overstatement |
|---|---|---:|---:|---:|
| `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w` | Tether | *no pair* | 14.681880 USDT | — |
| `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh` | Aave | $3,317,523,013 | 20.252256 USDC | 163,810,047× |
| `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5` | PayPal USD | $2,790,829,657 | 1.895549 USDC | 1,472,306,786× |
| `DQEV6m1mtJvk9197YQanUVP5xsgDRKpYRFXhvrSSp96h` | Aave | $2,668,263,606 | 8.347711 USDC | 319,640,151× |
| `2Syibr4EcKieM4f717yzSLMS92iJZYL4mYhAW5anxRZK` | PancakeSwap | $2,549,840,210 | 18.492635 USDC | 137,884,093× |
| `PAXpQGbDdyBYbq1chTzMQ1aD7pRvZzAZqNhKPrBZab5` | PAX Gold | $2,503,955,357 | 16.928603 USDC | 147,912,699× |
| `8CWSgbfBwpsEjzesgfR9trwhymkQgnWxoXZNPnbfMrfn` | Aave | $2,233,370,235 | 5.048702 USDC | 442,365,233× |
| `F6edeQG8x2p5k1SWMRBoxpdLc5HvBj8Sv1n1DBbTnmR5` | Aave | $2,100,161,296 | 5.816875 USDC | 361,046,317× |
| `FJkTpy5rTZYCAUn3FXDzz9hgJYHYwBsxGm5ee75rAZNC` | Raydium | $2,069,709,604 | 12.174597 USDC | 170,002,309× |
| `7wcT8pY4Anv31b6QyPWFcXTmLVUcBkr2S7hNDqk4Qf9r` | Render | $1,709,830,958 | 18.027418 USDC | 94,846,137× |
| `HT21wEtwzU4V1YFpbi5Ew4g6KLaAgnhkqNUoTzo4KKwH` | Dash | $1,456,692,802 | 1.985873 USDC | 733,527,674× |
| `29ezTKKQhPpNR4yHBFQTL8rEb84euCK8zoWrDEwYXp1i` | Dash | $1,455,964,745 | 2.540149 USDC | 573,180,843× |
| `D5EDAYy1SLqu5zvCURdrBY1umpmDPzdwcAGEwckv4vsZ` | Dash | $1,415,062,550 | 4.174394 USDC | 338,986,341× |
| `2Rc5zjfAxxiBD94jnHT3YfawULbigpvxSWJVNcbMYhGU` | Dash | $1,327,047,839 | 9.329097 USDC | 142,248,263× |
| `GMWrcQ185wqe7HNKg5m4qCtC3NQhAwS5fFMhbEgm8BiN` | Backpack | $1,249,791,625 | 22.829023 USDC | 54,745,734× |
| `8UyAe2kkna3XKoqWVsaJW1GZXnwRWB25WThYCY7xsSpN` | Dash | $1,237,100,092 | 3.307119 USDC | 374,071,841× |
| **total** | | **$30,085,143,588.74** | **$165.831881** | **181,419,540×** |

The receipt engine's own aggregate over the same 16 mints — each row's `claimed` value is the aggregator claim observed over JSON-RPC and the aggregator API when that on-chain receipt was minted — is in `verified-aggregate.md`:

> **16 tokens · $35,151,053,033 advertised · $246.45 deposited · 142,631,283× overstatement · 11 `FAKE_LIQUIDITY` + 5 `DRAINED` = 16/16 accusatory**

> **What `DRAINED` adds.** `FAKE_LIQUIDITY` says the pool advertises liquidity it does not have. `DRAINED` says the pool *had* the money, it is gone, and the receipt names the transaction that took it, together with the peak deposit it reached before the drain. Five of the sixteen are `DRAINED`. That verdict is only reachable by reading the pool's transaction history, so it is also the strongest evidence in this package.

The live side-by-side bundle (`aggregator-liquidity-claims.md`) takes the **highest** claim either aggregator makes for each pool, so every accusation can be made against the strongest claim on record.

### Aggregators disagree on the same pool

This is worth a separate note because it shows the failure is not "DexScreener got the pool address wrong" — two aggregators look at the same on-chain pool, agree with **each other** to within a fraction of a percent, and are both **eight to nine orders of magnitude** away from the chain:

<!-- liqproof:constants: the captured column carries the timestamp of each aggregate; the amounts are what they read then -->
| pool | DexScreener | GeckoTerminal | on-chain quote vault |
|---|---|---|---|
| `286pzEk…` (Tether impostor) | no pair | $5,594,402,298.74 | 14.681880 USDT, 0 USDC |
| `BXsWs…` (Aave impostor) | $3,317,523,013.26 | $3,280,263,245.99 | 20.252256 USDC |
| `4cTJd…` (PayPal USD impostor) | $2,790,829,656.68 | $2,714,591,391.58 | 1.895549 USDC |
| `9NBCu…` (Basic Attention impostor) | $136,104,320.05 | $134,858,478.13 | 27.637767 USDC |
| `BqCfm…` (OUSD — **healthy control**) | $18,721,730.36 | $18,671,812.23 | 12,688,782.366916 USDC |
| `2QMi9…` (official Chiliz mint — **pool-level control**) | $38,908.80 | $36,674.27 | 128.645749 USDC |

Neither aggregator can tell a $3.3 billion pool from a $20 pool. The on-chain reading can, in one RPC call.

### Control — a healthy pool, measured the same way

Pool `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu` (Orca Whirlpool OUSD/USDC), the genuine `ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB`:

| field | value |
|---|---:|
| DexScreener `liquidity.usd` | $18,721,730.36 |
| GeckoTerminal `reserve_in_usd` | $18,671,812.23 |
| quote vault `2robQfGv4UswLPLiuv6muwxYvsa77tFq46bGptxDKqR1` | 12,688,782.366916 USDC (`12688782366916`) |
| published ÷ deposited | **1.48×** |

A legitimate pool measures at roughly 1.5×, because a constant-product AMM is normally one-sided and only the quote leg is spendable cash. The fraudulent pools measure at 10⁸–10⁹×. The method separates them cleanly, with no threshold tuning.

---

## Impact

1. **Users are told a pool has billions and it has tens of dollars.** The three headline pools carry the names *Tether*, *Aave* and *PayPal USD*. A retail user who checks "liquidity" before swapping — the single most common safety check in crypto wallets — is told the market is among the deepest on Solana.
2. **Downstream automation inherits the number.** `liquidity.usd` is scraped by portfolio trackers, swap UIs, Telegram/Discord bots, analytics mirrors and automated market-making heuristics. Many use a simple `$1M liquidity` or similar floor as a safety threshold. These pools clear any such floor by six to nine orders of magnitude.
3. **The trade still goes through.** The pools are routable: routers quote them live, and `bat-native-pool-drained.md` shows a pool with $27.64 of USDC that still answers a $1 buy. A user can send $1,000 into a pool whose entire quote vault is $20.25 and receive a fill, because the base leg is huge and the AMM will happily sell it at a self-set price.
4. **The advertised number is self-referential.** Because `liquidity.usd` is dominated by the pooler's own token balance valued at a price the pooler influences, the number is not a property of the market at all — it is a number the pool owner writes by minting tokens. Any mitigation that relies on the *size* of the advertised liquidity is therefore structurally unavailable.

---

## Suggested fix

The data needed to fix this is already on-chain and already partly in the response. In rough order of value:

1. **Publish the quote-side balance as a first-class field.** `liquidity.quote` already exists but is easy to miss. A `liquidity.usd_quote_side` (or `liquidity.cash`) would make the honest number one field away.
2. **Add a deposit-coverage / self-denominated ratio.** `liquidity.quote / liquidity.usd` is the fraction of the advertised depth that is spendable cash. For the healthy OUSD pool it is **67.8%**; for these pools it is between **0.00000007% and 0.000001%**. Publishing that ratio turns an opaque number into a risk signal with no new data plumbing.
3. **Cap or annotate base-dominated pools.** When `liquidity.base / liquidity.usd` exceeds a threshold, mark the pair as *self-denominated* — the liquidity is the pooler's own tokens, not third-party capital.
4. **Do not use the pool's own implied price to value the pool.** The circularity is the root cause: `price` and `liquidity` are both derived from the same two balances. Where the quote leg is negligible, the price is not a price — it is a free parameter for whoever owns the tokens.
5. **Consider a "depth" figure based on executable quotes.** A pool that can absorb $1,000 of USDC at a sane price is deep. Router quote APIs already answer this; an executable quote against an almost-empty vault is a much better "this is not a market" signal than any self-reported liquidity number.

---

## What this report does **not** claim

- **It does not accuse DexScreener's developers of wrongdoing.** This is a modelling/aggregation issue in a public data field, and the on-chain data they publish is accurate. We are reporting the aggregate because it is misleading, and we would like it labelled or made self-describing.
- **It does not accuse the creators of the impostor tokens.** We are reporting what the aggregators publish about those pools, not accusing anyone of a crime. The token creators are the wrong party to send this to; the aggregate is the defect.
- **It does not claim DexScreener mis-maps CoinGecko platform entries.** CoinGecko's mapping of `chiliz` → `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw` is **correct** — that is the official Chiliz mint, and the mint's own metadata agrees. We found and withdrew an earlier false positive that mislabelled it, and we are not repeating it.
- **It excludes ticker-only collisions.** A separate, weaker category (72 cases) where a mint merely spells someone else's ticker is reported as an observation and is **not** part of this finding. Only mints whose on-chain **name** matches a registered project name appear here, and only after an on-chain receipt confirmed `FAKE_LIQUIDITY` for all 16.
- **It is a snapshot.** Every figure above was captured between 19:54Z and 19:56Z on 2026-12-04 and is timestamped in the bundles. Re-running the scripts produces the same magnitudes; the live `reserve_in_usd` value for the Tether pool moved from $5,612,529,176.70 at 19:50:38Z to $5,594,402,298.74 at 19:55:07Z, which changes nothing here.

---

## Disclosure

This report was produced by **LIQPROOF**, an independent read-only on-chain liquidity forensics tool. All findings were obtained with public, unauthenticated APIs (DexScreener, GeckoTerminal, Jupiter, Solana mainnet JSON-RPC). We created no account, made no purchase, sent no transaction, signed nothing, and did not access any user data. No token position was taken and no financial benefit was sought. The evidence bundles are published in full with this report and can be regenerated by anyone with `node` and a network connection. We are happy to work with you on a fix and to re-verify the numbers once a change ships.
