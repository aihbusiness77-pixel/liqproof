# GeckoTerminal: `reserve_in_usd` reports billions of dollars for pools whose vaults hold a few dollars

**Report type:** Data-integrity / misleading-aggregate
**Target:** GeckoTerminal public API (`api.geckoterminal.com`), field `attributes.reserve_in_usd`
**Severity:** High
**Chain:** Solana mainnet
**Date collected (first capture, archived):** 2026-12-04, 19:50Z - 19:56Z
**Date collected (live tables below):** 2026-12-10T00:46:02.307Z (GeckoTerminal) and 2026-12-10T00:55:46.537Z (DexScreener)

---

## Summary

`reserve_in_usd` is GeckoTerminal's headline per-pool liquidity figure, and it is computed the same way DexScreener computes `liquidity.usd`:

```
reserve_in_usd  =  (base-token balance x token price)  +  (quote-side balance)
```

The quote side is real cash and corresponds to the SPL balance we read over Solana JSON-RPC. The base side is the pool owner's own printed tokens, valued at a price that the pool (and the price feed behind it) influences. In the **2026-12-10T00:46:02.307Z** GeckoTerminal aggregate below, the base side is **more than 99.99999%** of the published number for every affected pool.

The single largest pool in the archived **2026-12-04** GeckoTerminal aggregate:

| | value | captured |
|---|---:|---|
| pool | `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF` (Raydium CLMM) | |
| base mint | `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`, on-chain name **"Tether"** | |
| `reserve_in_usd` | **$5,612,529,176.70** | 2026-12-04T19:50:38.814Z |
| quote vault `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` | **14.681880 canonical USDT** (`14681880`) | 2026-12-04 aggregate |
| USDC in the pool | **0** | 2026-12-04 aggregate |
| base vault `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` | 5,757,208,139.780421 impostor tokens (`5757208139780421`) | 2026-12-04 aggregate |
| **overstatement** | **382,275,919x** | 2026-12-04T19:55:43.600Z aggregate |

Across the 16 mints LIQPROOF has independently verified on chain, the history-aware receipt-engine aggregate from [`data/verified-impersonators.json`](../data/verified-impersonators.json), generated **2026-12-09T01:38:47.730Z**, is:

> **16 tokens - $35,151,053,033 advertised - $246.447009 deposited - 142,631,283x overstatement - 11 `FAKE_LIQUIDITY` + 5 `DRAINED` = 16/16 accusatory**

The same measurement taken purely against GeckoTerminal's own `reserve_in_usd`, captured at **2026-12-10T00:46:02.307Z** in [`bugs/evidence/verified-gt-reserve-in-usd.json`](./evidence/verified-gt-reserve-in-usd.json):

<!-- agg-table:gt-summary:start -->
| | value | captured |
|---|---:|---|
| Total GeckoTerminal `reserve_in_usd` | **$35,155,918,395** | 2026-12-10T00:46:02.307Z |
| Total DexScreener `liquidity.usd` | **$23,247,656,656** | 2026-12-10T00:55:46.537Z |
| Total USDC/USDT actually in those 16 pools' quote vaults | **$146.236230** | 2026-12-10T00:55:46.537Z |
| Overstatement, GeckoTerminal | **240,404,983×** | |
| Overstatement, DexScreener | **158,973,304×** | |
| Mints with a GeckoTerminal pool | 16 of 16 | |
| Mints with a DexScreener pair | 12 of 16 | |
<!-- agg-table:gt-summary:end -->

**These are the figures, and they are a dated measurement.** The table above is
rendered from the committed evidence bundle, so a reviewer can never find the
report and the data disagreeing. The dollar amounts move, because
`reserve_in_usd` is the pool owner's token count multiplied by a moving price
and because real money keeps leaving these pools. The **coverage magnitudes**
- how many times the published number exceeds what the vault actually holds -
remain in the same order-of-magnitude band in the **2026-12-04** and
**2026-12-10** captures, and that separation is the finding.

**Attribution.** [GeckoTerminal](https://www.geckoterminal.com) is the source of the published `reserve_in_usd` figures quoted in this report, and [DexScreener](https://dexscreener.com) is the source of the published `liquidity.usd` figures in its comparison tables. The on-chain measurements come from Solana mainnet JSON-RPC. API attribution: [CoinGecko API](https://www.coingecko.com/en/api/).

**What moved since the first capture.** The archived first capture was
**2026-12-04T19:55:43.600Z** and is kept at
[`bugs/evidence/archive/2026-12-04/`](./evidence/archive/2026-12-04/), so the
drift is a computable fact rather than a recollection. GeckoTerminal still
lists all sixteen pools. The archived and current bundles show the Aave quote
balance lower - **$20.252256** in the archived **2026-12-04T19:55:43.600Z**
aggregate and **$9.671043** in the current **2026-12-10T00:46:02.307Z**
aggregate. Its published reserve moved from **$3,289,486,355.0507** to
**$3,303,142,530.2256** in those two aggregates, while the deposited balance
fell, so that pool's overstatement increased.

### The invariant, which is the finding

<!-- agg-table:invariant:start -->
| check | value |
|---|---:|
| GeckoTerminal pools publishing at least 1000x their vault | 16 of 16 |
| DexScreener pairs publishing at least 1000x their vault | 12 of 16 listed (4 without a pair at this capture) |
| Smallest GeckoTerminal ratio observed | 59,976,954× |
| Smallest DexScreener ratio observed | 60,426,415× |
| Largest GeckoTerminal ratio observed | 1,463,192,597× |
| Largest DexScreener ratio observed | 1,460,836,186× |

Read at 2026-12-10T00:46:02.307Z (GeckoTerminal) and 2026-12-10T00:55:46.537Z (DexScreener).
<!-- agg-table:invariant:end -->

The threshold is deliberately low. The smallest ratio observed is around
sixty million, so a threshold of a thousand is not a close call, and a
threshold that was tight would turn this into a snapshot check in disguise.

> **What `DRAINED` adds.** `FAKE_LIQUIDITY` says the pool advertises liquidity it does not have. `DRAINED` says the pool *had* the money, it is gone, and the receipt names the transaction that took it, together with the peak deposit it reached before the drain. Five of the sixteen are `DRAINED`. That verdict is only reachable by reading the pool's transaction history, so it is also the strongest evidence in this package.

---

## Affected

**Endpoint and field**

| endpoint | field |
|---|---|
| `GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/{mint}/pools` | `data[].attributes.reserve_in_usd` |
| `GET https://api.geckoterminal.com/api/v2/networks/solana/pools/{pool}` | `data.attributes.reserve_in_usd` |

**Scope - what this report is about.** This report is about **one field**: `reserve_in_usd`, the aggregate liquidity figure GeckoTerminal publishes for a pool. It is **not** about CoinGecko's platform map, about coin listings, about price feeds, or about anything else in the CoinGecko product surface. We list the affected pools; we make no claim about how CoinGecko maps platforms to mints.

**Mints** - 16, each of which advertises a registered project's name on-chain. All 16 came back with an accusatory verdict from LIQPROOF's receipt engine - 11 `FAKE_LIQUIDITY` and 5 `DRAINED` - which reads the vaults directly and is independent of `reserve_in_usd`. The earlier [`data/verified-impersonators-2026-12-08.json`](../data/verified-impersonators-2026-12-08.json) snapshot, generated **2026-12-04T18:24:57.927Z**, did not read transaction history and therefore could not see the drains; the history-aware run generated **2026-12-09T01:38:47.730Z** produced the 11 + 5 split:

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

**Why High and not Critical.** No credentials, keys or user data are exposed and nothing on GeckoTerminal's side is corrupted or mutable by an attacker - the aggregation is read-only, and the on-chain data it depends on is already correct and public. The wrong number is a *published aggregate*, and the truth is recoverable with one JSON-RPC call.

**Why it is not Low or Medium.**

- **Scale.** The archived **2026-12-04T19:55:43.600Z** GeckoTerminal aggregate published **$35,119,224,543.44** against **$165.831881** deposited across the sixteen pools - **211,776,073x**. The separate history-aware receipt-engine aggregate, from the verification run generated **2026-12-09T01:38:47.730Z**, was **$35,151,053,033** against **$246.447009**. The table in **Summary** carries the **2026-12-10T00:46:02.307Z** live GeckoTerminal aggregate.
- **It is the trust signal.** `reserve_in_usd` is the number integrators, wallets and analytics dashboards use to decide whether a token has real depth. It is wrong by roughly eight to nine orders of magnitude here.
- **It lands on exactly the searches where people check trust.** The affected mints advertise the names *Tether*, *Aave*, *PayPal USD*, *Render*, *PancakeSwap* - projects whose users are the most likely to open a "liquidity" check before swapping.
- **Even a real deposit does not fix it.** In the **2026-12-10T00:46:02.307Z** aggregate, the deepest pool in the set, Backpack, held **$20.682869** of USDC and published **$1,240,495,489** - a **59,976,954x** overstatement - because the base leg is valued at a price, not at money. Putting real cash into the pool does not make the headline number true.
- **It is not a rounding artefact or a stale-cache artefact.** The committed **2026-12-04T19:55:43.600Z** and **2026-12-10T00:46:02.307Z** aggregates show the same order of magnitude, and the vaults were read in each capture window.
- **It gets worse when money leaves.** The Aave quote balance fell from **$20.252256** in the archived **2026-12-04T19:55:43.600Z** aggregate to **$9.671043** in the current **2026-12-10T00:46:02.307Z** aggregate. Its published reserve moved from **$3,289,486,355.0507** to **$3,303,142,530.2256** in those two aggregates, while the deposited balance fell, so its overstatement ratio increased.

---

## Reproduction

Everything below is read-only. No account, no key, no signature, no paid API, no chain mutation.

**1 - the claim (GeckoTerminal):**

```bash
curl -s "https://api.geckoterminal.com/api/v2/networks/solana/pools/286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF" \
  -H "accept: application/json" \
  | python -c "import json,sys; a=json.load(sys.stdin)['data']['attributes']; print(a['name'], a['reserve_in_usd'], a['base_token_price_usd'])"
```

The committed side-by-side capture fetched that response at **2026-12-10T02:00:05.323Z** and records `USDT / USDT 5036142472.6724 0.9960830352` (the dollar figure moves; the magnitude does not).

**2 - the truth (Solana JSON-RPC, no key needed):**

```bash
curl -s https://api.mainnet-beta.solana.com \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getTokenAccountsByOwner","params":["286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF",{"programId":"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"},{"encoding":"jsonParsed"}]}' \
  | python -c "
import json,sys
for t in json.load(sys.stdin)['result']['value']:
    i=t['account']['data']['parsed']['info']
    print(t['pubkey'], i['mint'], i['tokenAmount']['uiAmount'])
"
```

The committed raw-RPC transcript, generated **2026-12-10T01:07:47.688Z**, records exactly two accounts:

```
6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB  14.68188
92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U  7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w  5757208139.780421
```

Fourteen dollars and sixty-eight cents of real USDT, and no USDC at all, in a pool published as a $5 billion market.

**3 - the whole set, one command each:**

```bash
node bugs\collect-gt-aggregate.mjs     # GeckoTerminal reserve_in_usd  vs. vault balances, all 16 mints
node bugs\collect-raw-rpc.mjs          # verbatim JSON-RPC transcripts for the three headline pools
```

---

## Evidence

All bundles are in `bugs/evidence/` and are regenerated by the scripts in `bugs/README.md`.

| bundle | what it holds |
|---|---|
| `verified-gt-reserve-in-usd.json` / `.md` | GeckoTerminal `reserve_in_usd` vs. the real quote balance, all 16 mints, with the full pool objects |
| `aggregator-liquidity-claims.json` / `.md` | GeckoTerminal vs. DexScreener vs. on-chain, six pools including two controls |
| `raw-rpc-transcript.json` / `.md` | unmodified JSON-RPC responses for the three headline pools |
| `verified-aggregate.json` / `.md` | the receipt-engine aggregate: advertised vs. deposited, 11 `FAKE_LIQUIDITY` + 5 `DRAINED` |

<!-- agg-case:gt1:start -->
### Case 1 — the Tether pool: $5,036,142,473 published, $14.681880 deposited

Pool `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`, base mint `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`, on-chain name **"Tether"**, on-chain symbol **"USDT"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | *no pair* | 2026-12-10T02:00:04.435Z |
| GeckoTerminal | `reserve_in_usd` | **$5,036,142,473** | 2026-12-10T02:00:05.323Z |
| JSON-RPC | quote vault `6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc` | **$14.681880 USDT** (`14681880`) | capture ending 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U` | 5,757,208,139.78 impostor tokens (`5757208139780421`) | capture ending 2026-12-10T02:00:03.747Z |

The quote leg is real cash: it is the SPL balance held by the pool's own
quote vault, read over JSON-RPC (the column shows the raw amount, so the
figure does not depend on the API's display rounding). Everything else is
the pool owner's own printed tokens, valued at a price the pool influences.
Overstatement: **343,017,548×**.

> The capture ended at 2026-12-10T02:00:03.747Z; every read inside it happened
> minutes earlier, and a vault balance is a live number.

GeckoTerminal's own `base_token_price_usd` for this pool is 0.9960830352, and its implied token count (5,055,946,437) does not even match the vault balance we read on chain (5,757,208,139.78). The published dollar figure still exceeds $5 billion.
<!-- agg-case:gt1:end -->

<!-- agg-case:gt2:start -->
### Case 2 — the Aave pool: $3,317,522,991 published, $9.671694 deposited

Pool `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`, base mint `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`, on-chain name **"Aave"**, on-chain symbol **"AAVE"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | **$3,317,522,991** | 2026-12-10T02:00:08.049Z |
| GeckoTerminal | `reserve_in_usd` | **$3,277,837,640** | 2026-12-10T02:00:08.758Z |
| JSON-RPC | quote vault `EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8` | **$9.671694 USDC** (`9671694`) | capture ending 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE` | 20,997,992.05 impostor tokens (`20997992049726`) | capture ending 2026-12-10T02:00:03.747Z |

The quote leg is real cash: it is the SPL balance held by the pool's own
quote vault, read over JSON-RPC (the column shows the raw amount, so the
figure does not depend on the API's display rounding). Everything else is
the pool owner's own printed tokens, valued at a price the pool influences.
Overstatement: **343,013,643×**.

> The capture ended at 2026-12-10T02:00:03.747Z; every read inside it happened
> minutes earlier, and a vault balance is a live number.

GeckoTerminal's own `base_token_price_usd` for this pool is 158.5266322549, and its implied token count (20,676,889) does not even match the vault balance we read on chain (20,997,992.05). The published dollar figure still exceeds $3 billion.
<!-- agg-case:gt2:end -->

The impostor mint has 6 decimals, supply `20999999967324`, mint authority revoked. The canonical AAVE mint `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` has 8 decimals, supply `426425626834`, and an **active** mint authority.

<!-- agg-case:gt3:start -->
### Case 3 — the PayPal USD pool: $2,790,829,657 published, $1.910433 deposited

Pool `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`, base mint `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`, on-chain name **"PayPal USD"**, on-chain symbol **"PYUSD"**.

| source | field | value | read at |
|---|---|---:|---|
| DexScreener | `liquidity.usd` | **$2,790,829,657** | 2026-12-10T02:00:11.136Z |
| GeckoTerminal | `reserve_in_usd` | **$2,759,784,788** | 2026-12-10T02:00:11.842Z |
| JSON-RPC | quote vault `DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k` | **$1.910433 USDC** (`1910433`) | capture ending 2026-12-10T02:00:03.747Z |
| JSON-RPC | base vault `WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw` | 2,791,666,987.314 impostor tokens (`2791666987313643`) | capture ending 2026-12-10T02:00:03.747Z |

The quote leg is real cash: it is the SPL balance held by the pool's own
quote vault, read over JSON-RPC (the column shows the raw amount, so the
figure does not depend on the API's display rounding). Everything else is
the pool owner's own printed tokens, valued at a price the pool influences.
Overstatement: **1,460,836,186×**.

> The capture ended at 2026-12-10T02:00:03.747Z; every read inside it happened
> minutes earlier, and a vault balance is a live number.

GeckoTerminal's own `base_token_price_usd` for this pool is 1.0014449194, and its implied token count (2,755,802,875) does not even match the vault balance we read on chain (2,791,666,987.314). The published dollar figure still exceeds $2 billion.
<!-- agg-case:gt3:end -->

The impostor mint has 6 decimals, supply `2792067780952118`, mint authority revoked. The canonical PYUSD mint `2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo` has 6 decimals, supply `700105768630384`, and an **active** mint authority.

### The full set

GeckoTerminal `reserve_in_usd` against the real quote-side balance, all 16 mints. This table is **rendered from the committed bundle** (`bugs/evidence/verified-gt-reserve-in-usd.json`), so it cannot disagree with the data:

<!-- agg-table:gt-full:start -->
| mint | claims to be | `reserve_in_usd` | real quote in vault | overstatement |
|---|---|---:|---:|---:|
| `7ZBz…tA8w` | Tether | $5,036,142,473 | $14.681880 USDT | 343,017,548× |
| `83kw…yyVh` | Aave | $3,303,142,530 | $9.671043 USDC | 341,549,772× |
| `9Suo…uxF5` | PayPal USD | $2,795,331,422 | $1.910433 USDC | 1,463,192,597× |
| `DQEV…p96h` | Aave | $2,648,467,259 | $8.463130 USDC | 312,941,815× |
| `2Syi…xRZK` | PancakeSwap | $2,549,429,001 | $14.917753 USDC | 170,898,995× |
| `PAXp…Zab5` | PAX Gold | $2,537,104,101 | $16.994070 USDC | 149,293,495× |
| `8CWS…Mrfn` | Aave | $2,240,764,473 | $5.050829 USDC | 443,642,910× |
| `F6ed…nmR5` | Aave | $2,180,286,328 | $5.819305 USDC | 374,664,385× |
| `FJkT…AZNC` | Raydium | $2,056,225,277 | $12.190016 USDC | 168,681,097× |
| `7wcT…Qf9r` | Render | $1,709,169,219 | $14.443315 USDC | 118,336,353× |
| `HT21…KKwH` | DASH | $1,453,778,483 | $2.000757 USDC | 726,614,218× |
| `29ez…Xp1i` | DASH | $1,452,523,361 | $2.555033 USDC | 568,494,951× |
| `D5ED…4vsZ` | DASH | $1,408,227,787 | $4.189278 USDC | 336,150,474× |
| `2Rc5…YhGU` | DASH | $1,319,429,415 | $9.343981 USDC | 141,206,346× |
| `GMWr…8BiN` | Backpack | $1,240,495,489 | $20.682869 USDC | 59,976,954× |
| `8UyA…sSpN` | DASH | $1,225,401,778 | $3.322538 USDC | 368,814,978× |
| **total** | | **$35,155,918,395** | **$146.236230** | **240,404,983×** |

Read at 2026-12-10T00:46:02.307Z.
<!-- agg-table:gt-full:end -->

### Four pools absent from DexScreener's current capture

DexScreener's listing count fell from **15** to **12** of the **16** mints
between the **2026-12-04T19:54:51.453Z** archived aggregate and the
**2026-12-10T00:55:46.537Z** current one, so it removed **3** pairs. The
current capture omits **4** mints: the Tether pool was already absent in the
archived capture, while the other **3** were removed. GeckoTerminal still
publishes every one of them, and their quote vaults still hold only a few
dollars:

<!-- agg-table:delisted:start -->
| mint | claims to be | DexScreener | GeckoTerminal still publishes | vault still holds |
|---|---|---:|---:|---:|
| `7ZBz…tA8w` | Tether | *no pair* | $5,036,142,473 | $14.681880 USDT |
| `PAXp…Zab5` | PAX Gold | *no pair* | $2,537,104,101 | $16.994070 USDC |
| `8CWS…Mrfn` | Aave | *no pair* | $2,240,764,473 | $5.050829 USDC |
| `F6ed…nmR5` | Aave | *no pair* | $2,180,286,328 | $5.819305 USDC |

Read at 2026-12-10T00:46:02.307Z (GeckoTerminal) and 2026-12-10T00:55:46.537Z (DexScreener).
<!-- agg-table:delisted:end -->

The three newly missing DexScreener listings are a mitigation, and we say so.
They are also partial: the figure that integrators read - `reserve_in_usd` - is
still published for all sixteen, and the quote vaults still hold only a few
dollars.

The deepest pool in the set, Backpack, held **$20.682869** of USDC and published **$1,240,495,489** in the **2026-12-10T00:46:02.307Z** capture - a **59,976,954x** overstatement. The headline number is set by the base leg's price, so it does not move when real money arrives.

### Control - a healthy pool, measured the same way

Pool `BqCfmajD8Z67KrVE8i4XN43vyPS9hppFAt5dPZFFaMfu` (Orca Whirlpool OUSD/USDC), the genuine `ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB`:

<!-- agg-case:gt-control:start -->
| field | value |
|---|---:|
| DexScreener `liquidity.usd` | $15,752,484 |
| GeckoTerminal `reserve_in_usd` | $15,552,706 |
| quote vault `2robQfGv4UswLPLiuv6muwxYvsa77tFq46bGptxDKqR1` | $9,104,390.997684 null (`9104390997684`) |
| published ÷ deposited | **2×** |
<!-- agg-case:gt-control:end -->

A legitimate pool measures at roughly **1.7x**, because a constant-product AMM is normally one-sided and only the quote leg is spendable cash. In the **2026-12-10T00:46:02.307Z** GeckoTerminal aggregate, the affected pools measure from **59,976,954x** to **1,463,192,597x**. The method separates them cleanly, with no threshold tuning.

This control is read on every run, and it is worth reading. In the archived **2026-12-04T19:55:04.396Z** side-by-side capture, its quote vault held **$12,688,782.366916** and GeckoTerminal published **$18,671,812.2332**. In the **2026-12-10T02:00:03.747Z** side-by-side capture, the vault held **$9,104,390.997684**, while GeckoTerminal published **$15,552,706** and DexScreener published **$15,752,484**. The published-to-deposited ratio was between **1.47x and 1.73x** across those two captures. A real pool's published number and its real money move together; a fraudulent pool's published number does not.

---

## Impact

1. **Users are told a pool has billions and it has tens of dollars.** The three headline pools carry the names *Tether*, *Aave* and *PayPal USD*. A retail user who checks "liquidity" before swapping - the single most common safety check in crypto wallets - is told the market is among the deepest on Solana.
2. **Downstream automation inherits the number.** `reserve_in_usd` is scraped by portfolio trackers, swap UIs, analytics mirrors and automated market-making heuristics. Many use a minimum-liquidity floor as a safety threshold. In the **2026-12-10T00:46:02.307Z** aggregate, these pools clear such a floor by roughly eight to nine orders of magnitude.
3. **The trade still goes through.** The pools are routable: routers quote them live. The committed [`bat-native-pool-drained.json`](./evidence/bat-native-pool-drained.json), generated **2026-12-04T20:13:09.774Z**, shows a pool with **$27.64 USDC** that still answers a **$1** buy. The Aave quote vault held **$20.252256** in the archived **2026-12-04T19:55:43.600Z** aggregate, **$9.671043** in the **2026-12-10T00:46:02.307Z** GeckoTerminal aggregate, and **$9.671694** in the raw-RPC transcript generated **2026-12-10T01:07:47.688Z**. The committed **$1** buy therefore reaches a real pool, while the Aave pool in the same evidence set holds only a few dollars of quote-side cash. The base leg is huge and the AMM will happily sell it at a self-set price.
4. **The advertised number is self-referential.** Because `reserve_in_usd` is dominated by the pool owner's own token balance valued at a price the pool influences, the number is not a property of the market at all - it is a number the pool owner writes by minting tokens. Any mitigation that relies on the *size* of the advertised liquidity is therefore structurally unavailable, and no deposit can fix it.

---

## Suggested fix

The data needed to fix this is already on-chain and already partly in the response. In rough order of value:

1. **Publish the quote-side balance as a first-class field.** GeckoTerminal already exposes `reserve_in_usd` and the pool's `base_token_price_usd`; adding `reserve_in_usd_quote_side` (or `quote_token_balance`) would make the honest number one field away.
2. **Add a deposit-coverage / self-denominated ratio.** `quote_side / reserve_in_usd` is the fraction of the advertised depth that is spendable cash. The **2026-12-10T02:00:03.747Z** side-by-side capture measures **58.54%** for GeckoTerminal and **57.80%** for DexScreener on the healthy OUSD pool. In the **2026-12-10T00:46:02.307Z** GeckoTerminal aggregate, the affected pools measure between roughly **0.00000007% and 0.00000167%**. Publishing that ratio turns an opaque number into a risk signal with no new data plumbing.
3. **Cap or annotate base-dominated pools.** When the base leg accounts for most of `reserve_in_usd`, mark the pool as *self-denominated* - the liquidity is the pool owner's own tokens, not third-party capital.
4. **Do not use the pool's own implied price to value the pool.** The circularity is the root cause: `base_token_price_usd` and `reserve_in_usd` are both derived from the same two balances. Where the quote leg is negligible, the price is not a price - it is a free parameter for whoever owns the tokens.
5. **Consider a "depth" figure based on executable quotes.** A pool that can absorb a meaningful amount of USDC at a sane price is deep. Jupiter/other router quote APIs already answer this.

---

## What this report does **not** claim

- **It does not claim anything about CoinGecko's platform map or coin listings.** We are reporting one aggregation field, `reserve_in_usd`. To be explicit, because we checked: **CoinGecko's mapping of `chiliz` -> `6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw` is correct** - that is the official Chiliz mint. The committed side-by-side bundle [`aggregator-liquidity-claims.json`](./evidence/aggregator-liquidity-claims.json), generated **2026-12-10T02:00:03.747Z**, records 8 decimals, supply `1587474873833002`, and an **active** mint and freeze authority `ER5dRbG8FAW7kPTbDCd15XZ2YTR24HvqaGkiDUr1tJZu`. An earlier draft of our work mislabelled that mint as a copycat; we found the error, withdrew it, and are not repeating it.
- **It does not accuse Chiliz, or anyone else.** The one official-mint pool in our evidence set is Meteora pool `2QMi9jiqxuQABCLXS5AzpuG3Cp46xG8shUDr5JDGSpRc`. In the **2026-12-10T02:00:03.747Z** bundle, DexScreener lists no pair, GeckoTerminal publishes **$42,227**, and the quote vault holds **$125.910552 USDC**. That is a **pool-level** liquidity observation about a thin pool, not a claim against the token or the project.
- **It does not accuse GeckoTerminal's developers of wrongdoing.** This is a modelling/aggregation issue in a public data field, and the on-chain data it depends on is accurate. We are reporting the aggregate because it is misleading, and we would like it labelled or made self-describing.
- **It does not accuse the creators of the impostor tokens.** We are reporting what the aggregator publishes about those pools, not accusing anyone of a crime. The token creators are the wrong party to send this to; the aggregate is the defect.
- **It excludes ticker-only collisions.** A separate, weaker category of **72 ticker-only observations** in [`data/impersonators.json`](../data/impersonators.json), generated **2026-12-04T18:22:01.402Z**, is reported as an observation and is **not** part of this finding. Only mints whose on-chain **name** matches a registered project name appear here, and only after the history-aware receipts returned an accusatory verdict for all 16: 11 `FAKE_LIQUIDITY` and 5 `DRAINED`.
- **It is a snapshot, and the snapshot is dated and archived.** The first capture was taken between **19:50Z and 19:56Z on 2026-12-04** and is archived at [`bugs/evidence/archive/2026-12-04/`](./evidence/archive/2026-12-04/). The live tables carry their own **2026-12-10T00:46:02.307Z** GeckoTerminal and **2026-12-10T00:55:46.537Z** DexScreener timestamps, while the case sections carry the **2026-12-10T02:00:03.747Z** side-by-side capture. The live `reserve_in_usd` value for the Tether pool moved from **$5,612,529,176.70** at **2026-12-04T19:50:38.814Z** to **$5,594,402,298.74** at **2026-12-04T19:55:07.676Z**, and to **$5,036,142,472.67** at **2026-12-10T02:00:05.323Z**. The committed captures record the quote vault at **$14.681880** throughout, and the coverage remained above **343,000,000x**. The tables in this report are **rendered from the committed bundles**, and a CI test fails if a report and its data ever disagree.

---

## Disclosure

This report was produced by **LIQPROOF**, an independent read-only on-chain liquidity forensics tool. All findings were obtained with public, unauthenticated APIs (GeckoTerminal, DexScreener, Jupiter, Solana mainnet JSON-RPC). We created no account, made no purchase, sent no transaction, signed nothing, and did not access any user data. No token position was taken and no financial benefit was sought. The evidence bundles are published in full with this report and can be regenerated by anyone with `node` and a network connection. We are happy to work with you on a fix and to re-verify the numbers once a change ships.
