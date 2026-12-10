# Evidence - live re-verification of the published aggregator claims

Generated 2026-12-10T02:15:18.751Z by `node bugs/verify-aggregator-live.mjs`.

This does NOT replace the published bundles. It re-reads both aggregators and the chain
and checks the invariant that the finding rests on, while recording how far the dated
figures have moved.

> **These are the values read at the timestamp above, and they are a snapshot.**
> The dollar amounts move between reads - the pools keep trading, and some of
> them get drained. The **coverage ratio** does not move, and it is the finding.
> Re-run `node bugs/verify-aggregator-live.mjs` to read them again.

**The invariant:** every pool in the cohort publishes at least 1000x what its own
quote vault holds. The smallest ratio observed in this run is in the table below.

**How to read the last column.** A pool that is **not read** is one the API did
not answer for (rate limited, network error) - this run makes no claim about it.
A pool that is **not listed** publishes no figure at all, so there is no figure to
be wrong about. Only a pool whose figure WAS read and was below the threshold is a
failure.

| mint | token | GeckoTerminal now | DexScreener now | vault now | GT ratio | DS ratio | GT holds? | DS holds? |
|---|---|---:|---:|---:|---:|---:|:---:|:---:|
| `7ZBzZ6f1…` | Tether   | $5,036,142,473 | not listed | $15 | 343,017,548x | - | yes | not listed |
| `83kw8RbT…` | Aave | $3,286,829,317 | $3,317,522,991 | $10 | 339,840,086x | 343,013,643x | yes | yes |
| `9SuoKpsh…` | PayPal USD | $2,750,399,344 | $2,790,829,657 | $2 | 1,439,673,281x | 1,460,836,186x | yes | yes |
| `DQEV6m1m…` | Aave | $2,606,077,397 | $2,668,263,606 | $8 | 307,933,046x | 315,280,943x | yes | yes |
| `2Syibr4E…` | PancakeSwap | $2,518,155,758 | $2,549,840,202 | $15 | 168,795,252x | 170,919,101x | yes | yes |
| `PAXpQGbD…` | PAX Gold | $2,537,104,101 | not listed | $17 | 149,293,495x | - | yes | not listed |
| `8CWSgbfB…` | Aave | $2,240,764,473 | not listed | $5 | 443,642,910x | - | yes | not listed |
| `F6edeQG8…` | Aave | $2,180,286,328 | not listed | $6 | 374,652,217x | - | yes | not listed |
| `FJkTpy5r…` | Raydium | $2,025,293,234 | $2,069,709,604 | $12 | 166,143,608x | 169,787,275x | yes | yes |
| `7wcT8pY4…` | Render | $1,690,059,834 | $1,709,830,950 | $14 | 117,008,018x | 118,376,833x | yes | yes |
| `HT21wEtw…` | Dash | $1,431,909,120 | $1,456,692,802 | $2 | 715,683,674x | 728,070,826x | yes | yes |
| `29ezTKKQ…` | Dash | $1,430,672,878 | $1,455,964,745 | $3 | 559,943,014x | 569,841,855x | yes | yes |
| `D5EDAYy1…` | Dash | $1,387,043,648 | $1,415,062,550 | $4 | 331,093,723x | 337,781,964x | yes | yes |
| `2Rc5zjfA…` | Dash | $1,299,581,080 | $1,327,047,839 | $9 | 139,082,162x | 142,021,676x | yes | yes |
| `GMWrcQ18…` | Backpack | $1,219,250,999 | $1,249,791,619 | $21 | 58,949,800x | 60,426,415x | yes | yes |
| `8UyAe2kk…` | Dash | $1,206,967,912 | $1,237,100,092 | $3 | 363,266,850x | 372,335,875x | yes | yes |

**GeckoTerminal: 16 rows hold it, 0 failed it, 0 could not be read, 0 are not listed.**
**DexScreener: 12 rows hold it, 0 failed it, 0 could not be read, 4 are not listed.**
