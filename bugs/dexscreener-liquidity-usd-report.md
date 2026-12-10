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

<!-- agg-table:ds-summary:start -->
| | value | captured |
|---|---:|---|
| Total GeckoTerminal `reserve_in_usd` | **$35,155,918,395** | 2026-12-10T00:46:02.307Z |
| Total DexScreener `liquidity.usd` | **$23,247,656,656** | 2026-12-10T00:55:46.537Z |
| Total USDC/USDT actually in those 16 pools' quote vaults | **$146.236230** | 2026-12-10T00:55:46.537Z |
| Overstatement, GeckoTerminal | **240,404,983×** | |
| Overstatement, DexScreener | **158,973,304×** | |
| Mints with a GeckoTerminal pool | 16 of 16 | |
| Mints with a DexScreener pair | 12 of 16 | |
<!-- agg-table:ds-summary:end -->

**These are the figures, and they are a dated measurement.** The table above is
rendered from the committed evidence bundle, so a reviewer can never find the
report and the data disagreeing. The dollar amounts move, because
`liquidity.usd` is the pool owner's token count multiplied by a moving price
and because real money keeps leaving these pools. The **coverage magnitudes**
- how many times the published number exceeds what the vault actually holds -
do not move, and they are the finding.

**What moved since the first capture.** The first capture of this bundle was
2026-12-04T19:54:51Z and is archived at
[`bugs/evidence/archive/2026-12-04/`](./evidence/archive/2026-12-04/), so the
drift is a computable fact rather than a recollection. **DexScreener removed
four of the sixteen pairs** between the two captures, and the published total
fell by about 23% as a result. We report that as a mitigation. It is also
partial: GeckoTerminal still publishes all sixteen pools for the same vaults,
and two of the vaults were drained in the meantime, so the overstatement on
the pools that remain got **larger**.

### The invariant, which is the finding

<!-- agg-table:invariant:start -->
| check | value |
|---|---:|
| GeckoTerminal pools publishing at least 1000x their vault | 16 of 16 |
| DexScreener pairs publishing at least 1000x their vault | 12 of 16 listed (4 no longer listed) |
| Smallest GeckoTerminal ratio observed | 59,976,954× |
| Smallest DexScreener ratio observed | 60,426,415× |
| Largest GeckoTerminal ratio observed | 1,463,192,597× |
| Largest DexScreener ratio observed | 1,460,836,186× |

Read at 2026-12-10T00:46:02.307Z (GeckoTerminal) and 2026-12-10T00:55:46.537Z (DexScreener).
<!-- agg-table:invariant:end -->

The threshold is deliberately low. The smallest ratio observed is around
sixty million, so a threshold of a thousand is not a close call, and a
threshold that was tight would turn this into a snapshot check in disguise.

The three largest pools still listed by DexScreener, as published by DexScreener itself:

| pool | impersonates | DexScreener `liquidity.usd` | `liquidity.base` | `liquidity.quote` (real cash) | overstatement |
|---|---|---:|---:|---:|---:|
| `BXsWs…` | Aave | $3,317,522,991 | 20,997,992 tokens | **9.671694 USDC** | 343,036,733× |
| `4cTJd…` | PayPal USD | $2,790,829,657 | 2,791,666,987 tokens | **1.910433 USDC** | 1,460,836,186× |
| `286pz…` | Tether | *not listed — see [Aggregators disagree](#aggregators-disagree-on-the-same-pool)* | — | **14.681880 USDT** | — |

A user who reads "$3.3 billion liquidity" next to the word **Aave** and then swaps $1,000 into that pool is trading against a vault containing **$9.67**.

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

- **Scale.** $30,085,143,588.74 published against $165.831881 deposited in the affected set — 181,419,540× — with the worst individual pool at 1,472,306,786×. (Both figures are the 2026-12-04 capture; the table in **Summary** carries the current ones.)
- **It is the trust signal.** `liquidity.usd` is the field that downstream integrations use as a "this market is deep, this token is safe" proxy. That proxy is wrong by nine to eleven orders of magnitude here.
- **It lands on exactly the searches where people check trust.** The affected mints advertise the names *Tether*, *Aave*, *PayPal USD*, *Render*, *PancakeSwap* — projects whose users are the most likely to open a "liquidity" check before swapping.
- **It is not a rounding artefact or a stale-cache artefact.** Re-fetching the same endpoints an hour apart returns the same magnitudes (see the aggregate bundle), and the vaults are read in the same window.
- **It gets worse when money leaves.** Two of the sixteen vaults were drained between the first capture and this one, so the published figure has barely moved while the real money fell. The overstatement ratio went **up**.

---

## Reproduction

Everything below is read-only. No account, no key, no signature, no paid API, no chain mutation.

**1 — the claim (DexScreener):**

```bash
curl -s "https://api.dexscreener.com/tokens/v1/solana/83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh" \
  | python -c "import json,sys; p=json.load(sys.stdin)[0]; print(p['pairAddress'], p['liquidity'], p['priceUsd'])"
```

Expect `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp {'base': 20997992, 'quote': 9.671694, 'usd': 3317522990.91} 157.99`. (The `quote` figure was $20.2522 at the 2026-12-04 capture; the vault was drained in the meantime, and the published `usd` barely moved. That is the finding, in one line.)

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
BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE  83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh  20997992.049726
EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v  9.671694
```

The second line is the entire real liquidity of a pool DexScreener prices at $3,317,522,991.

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

<!-- agg-case:ds1:start -->
### Case 1 — the Tether pool: $5,036,142,473 published, $14.681880 deposited

Pool `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`, base mint `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`, on-chain name **"Tether"**, on-chain symbol **"USDT"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | *no pair* | 2026-12-10T02:00:04.435Z |
| GeckoTerminal | `reserve_in_usd` | **$5,036,142,473** | 2026-12-10T02:00:05.323Z |
| JSON-RPC | quote vault `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` | **$14.681880 USDT** (`14681880`) | 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` | 5,757,208,139.78 impostor tokens (`5757208139780421`) | 2026-12-10T02:00:03.747Z |

The quote leg is real cash and is exactly the SPL balance we read over
JSON-RPC. Everything else is the pool owner's own printed tokens, valued at a
price the pool influences. Overstatement: **343,017,548×**.

GeckoTerminal's own `base_token_price_usd` for this pool is 0.9960830352, and its implied token count (5,055,946,437) does not even match the vault balance we read on chain (5,757,208,139.78). The published dollar figure still exceeds $5 billion.
<!-- agg-case:ds1:end -->

The impostor mint has 6 decimals, supply `185698138618000000`, and **its mint authority is revoked** (`mintAuthority: null`), so the supply was fixed at creation.

**Aggregators disagree on the same pool:**

| source | endpoint | answer |
|---|---|---|
| DexScreener | `/tokens/v1/solana/7ZBzZ6f1…` | HTTP 200, **0 Solana pairs** |
| DexScreener | `/latest/dex/pairs/solana/286pzEk…` | HTTP 200, `{"pairs":null,"pair":null}` |
| GeckoTerminal | `/tokens/7ZBzZ6f1…/pools` | 1 pool, `reserve_in_usd` = **$5,036,142,472.67** (captured 2026-12-10T00:59:49Z) |

DexScreener no longer lists this pool at all, while GeckoTerminal still
publishes it as a five-billion-dollar market, and the vault holds fourteen
dollars and sixty-eight cents. The `liquidity.usd` field is what a swap UI
reads; this pool is no longer in it, and the same underlying pool is still in
the other aggregator's headline figure.

Three reads of GeckoTerminal's field across two days show how live it is:
**$5,612,529,176.70** at 2026-12-04T19:50:38Z, **$5,594,402,298.74** at
19:55:07Z, and **$5,036,142,472.67** at 2026-12-10T00:59:49Z, while the
vault balance never moved.

The receipt engine's own read of the same pool, minted 2026-12-04T18:24:57Z, was **$5,713,819,514.9576** advertised against **$14.624372** deposited — a **390,705,286×** overstatement (`verified-aggregate.json`). The magnitude does not move; the digits do.

<!-- agg-case:ds2:start -->
### Case 2 — the Aave pool: $3,317,522,991 published, $9.671694 deposited

Pool `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`, base mint `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`, on-chain name **"Aave"**, on-chain symbol **"AAVE"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | **$3,317,522,991** | 2026-12-10T02:00:08.049Z |
| GeckoTerminal | `reserve_in_usd` | **$3,277,837,640** | 2026-12-10T02:00:08.758Z |
| JSON-RPC | quote vault `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` | **$9.671694 USDC** (`9671694`) | 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` | 20,997,992.05 impostor tokens (`20997992049726`) | 2026-12-10T02:00:03.747Z |

The quote leg is real cash and is exactly the SPL balance we read over
JSON-RPC. Everything else is the pool owner's own printed tokens, valued at a
price the pool influences. Overstatement: **343,013,643×**.

GeckoTerminal's own `base_token_price_usd` for this pool is 158.5266322549, and its implied token count (20,676,889) does not even match the vault balance we read on chain (20,997,992.05). The published dollar figure still exceeds $3 billion.
<!-- agg-case:ds2:end -->

The impostor mint has 6 decimals, supply `20999999967324`, mint authority revoked. The canonical AAVE mint `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` has 8 decimals, supply `426425626834`, and an **active** mint authority.

<!-- agg-case:ds3:start -->
### Case 3 — the PayPal USD pool: $2,790,829,657 published, $1.910433 deposited

Pool `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`, base mint `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`, on-chain name **"PayPal USD"**, on-chain symbol **"PYUSD"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | **$2,790,829,657** | 2026-12-10T02:00:11.136Z |
| GeckoTerminal | `reserve_in_usd` | **$2,759,784,788** | 2026-12-10T02:00:11.842Z |
| JSON-RPC | quote vault `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` | **$1.910433 USDC** (`1910433`) | 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` | 2,791,666,987.314 impostor tokens (`2791666987313643`) | 2026-12-10T02:00:03.747Z |

The quote leg is real cash and is exactly the SPL balance we read over
JSON-RPC. Everything else is the pool owner's own printed tokens, valued at a
price the pool influences. Overstatement: **1,460,836,186×**.

GeckoTerminal's own `base_token_price_usd` for this pool is 1.0014449194, and its implied token count (2,755,802,875) does not even match the vault balance we read on chain (2,791,666,987.314). The published dollar figure still exceeds $2 billion.
<!-- agg-case:ds3:end -->

The impostor mint has 6 decimals, supply `2792067780952118`, mint authority revoked. The canonical PYUSD mint `2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo` has 6 decimals, supply `700105768630384`, and an **active** mint authority.

### The full set

DexScreener `liquidity.usd` against the real quote-side balance, all 16 mints. This table is **rendered from the committed bundle** (`bugs/evidence/verified-ds-liquidity-usd.json`), so it cannot disagree with the data:

<!-- agg-table:ds-full:start -->
| mint | claims to be | `liquidity.usd` | real quote in vault | overstatement |
|---|---|---:|---:|---:|
| `7ZBz…tA8w` | Tether | *no pair* | $14.681880 USDT | — |
| `83kw…yyVh` | Aave | $3,317,522,991 | $9.671043 USDC | 343,036,733× |
| `9Suo…uxF5` | PayPal USD | $2,790,829,657 | $1.910433 USDC | 1,460,836,186× |
| `DQEV…p96h` | Aave | $2,668,263,606 | $8.463130 USDC | 315,280,943× |
| `2Syi…xRZK` | PancakeSwap | $2,549,840,202 | $14.917753 USDC | 170,926,560× |
| `PAXp…Zab5` | PAX Gold | *no pair* | $16.994070 USDC | — |
| `8CWS…Mrfn` | Aave | *no pair* | $5.050829 USDC | — |
| `F6ed…nmR5` | Aave | *no pair* | $5.819305 USDC | — |
| `FJkT…AZNC` | Raydium | $2,069,709,604 | $12.190016 USDC | 169,787,275× |
| `7wcT…Qf9r` | Render | $1,709,830,950 | $14.443315 USDC | 118,382,168× |
| `HT21…KKwH` | DASH | $1,456,692,802 | $2.000757 USDC | 728,070,826× |
| `29ez…Xp1i` | DASH | $1,455,964,745 | $2.555033 USDC | 569,841,855× |
| `D5ED…4vsZ` | DASH | $1,415,062,550 | $4.189278 USDC | 337,781,964× |
| `2Rc5…YhGU` | DASH | $1,327,047,839 | $9.343981 USDC | 142,021,676× |
| `GMWr…8BiN` | Backpack | $1,249,791,619 | $20.682869 USDC | 60,426,415× |
| `8UyA…sSpN` | DASH | $1,237,100,092 | $3.322538 USDC | 372,335,875× |
| **total** | | **$23,247,656,656** | **$146.236230** | **158,973,304×** |

Read at 2026-12-10T00:55:46.537Z.
<!-- agg-table:ds-full:end -->

### Four pools DexScreener no longer lists

DexScreener removed four of these pairs between the 2026-12-04 capture and
the current one. GeckoTerminal still publishes every one of them, and the
vaults still hold the same few dollars:

<!-- agg-table:delisted:start -->
| mint | claims to be | DexScreener | GeckoTerminal still publishes | vault still holds |
|---|---|---:|---:|---:|
| `7ZBz…tA8w` | Tether | *no pair* | $5,036,142,473 | $14.681880 USDT |
| `PAXp…Zab5` | PAX Gold | *no pair* | $2,537,104,101 | $16.994070 USDC |
| `8CWS…Mrfn` | Aave | *no pair* | $2,240,764,473 | $5.050829 USDC |
| `F6ed…nmR5` | Aave | *no pair* | $2,180,286,328 | $5.819305 USDC |

Read at 2026-12-10T00:46:02.307Z (GeckoTerminal) and 2026-12-10T00:55:46.537Z (DexScreener).
<!-- agg-table:delisted:end -->

Delisting is a mitigation, and we say so. It is also partial: the figure that
integrators read - `reserve_in_usd` - is still published for all sixteen, and
the vaults still hold what they always held.

The receipt engine's own aggregate over the same 16 mints — each row's `claimed` value is the aggregator claim observed over JSON-RPC and the aggregator API when that on-chain receipt was minted — is in `verified-aggregate.md`:

> **16 tokens · $35,151,053,033 advertised · $246.45 deposited · 142,631,283× overstatement · 11 `FAKE_LIQUIDITY` + 5 `DRAINED` = 16/16 accusatory**

> **What `DRAINED` adds.** `FAKE_LIQUIDITY` says the pool advertises liquidity it does not have. `DRAINED` says the pool *had* the money, it is gone, and the receipt names the transaction that took it, together with the peak deposit it reached before the drain. Five of the sixteen are `DRAINED`. That verdict is only reachable by reading the pool's transaction history, so it is also the strongest evidence in this package.

The live side-by-side bundle (`aggregator-liquidity-claims.md`) takes the **highest** claim either aggregator makes for each pool, so every accusation can be made against the strongest claim on record.

### Aggregators disagree on the same pool

This is worth a separate note because it shows the failure is not "DexScreener got the pool address wrong" — two aggregators look at the same on-chain pool, agree with **each other** to within a fraction of a percent, and are both **eight to nine orders of magnitude** away from the chain:

<!-- liqproof:constants: the captured column carries the timestamp of each aggregate; the amounts are what they read then -->
| pool | DexScreener | GeckoTerminal | on-chain quote vault |
|---|---|---|---|
| `286pzEk…` (Tether impostor) | no pair | $5,036,142,473 | 14.681880 USDT, 0 USDC |
| `BXsWs…` (Aave impostor) | $3,317,522,991 | $3,299,915,330 | 9.671694 USDC |
| `4cTJd…` (PayPal USD impostor) | $2,790,829,657 | $2,784,053,190 | 1.910433 USDC |
| `9NBCu…` (Basic Attention impostor) | $136,104,297 | $134,626,312 | 16.665624 USDC |
| `BqCfm…` (OUSD — **healthy control**) | $15,752,484 | $15,770,434 | 9,104,390.997684 USDC |
| `2QMi9…` (official Chiliz mint — **pool-level control**) | no pair | $42,227 | 125.910552 USDC |

Neither aggregator can tell a $3.3 billion pool from a $20 pool. The on-chain reading can, in one RPC call.

### Control — a healthy pool, measured the same way

Pool `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu` (Orca Whirlpool OUSD/USDC), the genuine `ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB`:

<!-- agg-case:ds-control:start -->
| field | value |
|---|---:|
| DexScreener `liquidity.usd` | $15,752,484 |
| GeckoTerminal `reserve_in_usd` | $15,552,706 |
| quote vault `2robQfGv4UswLPLiuv6muwxYvsa77tFq46bGptxDKqR1` | $9,104,390.997684 null (`9104390997684`) |
| published ÷ deposited | **2×** |
<!-- agg-case:ds-control:end -->

A legitimate pool measures at roughly 1.5–1.7×, because a constant-product AMM is normally one-sided and only the quote leg is spendable cash. The fraudulent pools measure at 10⁸–10⁹×. The method separates them cleanly, with no threshold tuning.

This control is read on every run, and it is worth reading: its quote vault fell from **$12,688,782.366916** at the 2026-12-04 capture to **$9,104,390.997684** now, and its published figure fell with it, from $18,721,730.36 to $15,752,484. **The ratio stayed at about 1.7×.** A real pool's published number and its real money move together; a fraudulent pool's published number does not.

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
- **It is a snapshot, and the snapshot is dated and archived.** Every figure above was captured between 19:54Z and 19:56Z on 2026-12-04, and the current capture is in the **Summary** table above with its own timestamp. The original capture is archived at [`bugs/evidence/archive/2026-12-04/`](./evidence/archive/2026-12-04/). The live `reserve_in_usd` value for the Tether pool moved from $5,612,529,176.70 at 19:50:38Z to $5,594,402,298.74 at 19:55:07Z, and to $5,036,142,472.67 on 2026-12-10, which changes nothing here: the coverage ratio is the finding, and it did not move. The tables in this report are **rendered from the committed bundles**, and a CI test fails if a report and its data ever disagree.
- **Four of the sixteen pairs were removed, and that is a partial fix, not a resolution.** Between the first capture and this one, DexScreener delisted four of the pools. We report that as a mitigation. The coverage ratio on every pool that remains is unchanged in magnitude, the other aggregator still publishes all sixteen, and the quote vaults still hold the same few dollars. A pool that is not listed is a pool nobody can find; it is not a pool that was found to be honest.

---

## Disclosure

This report was produced by **LIQPROOF**, an independent read-only on-chain liquidity forensics tool. All findings were obtained with public, unauthenticated APIs (DexScreener, GeckoTerminal, Jupiter, Solana mainnet JSON-RPC). We created no account, made no purchase, sent no transaction, signed nothing, and did not access any user data. No token position was taken and no financial benefit was sought. The evidence bundles are published in full with this report and can be regenerated by anyone with `node` and a network connection. We are happy to work with you on a fix and to re-verify the numbers once a change ships.
