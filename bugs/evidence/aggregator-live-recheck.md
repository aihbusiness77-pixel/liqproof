# Evidence - live re-verification of the published aggregator claims

Generated 2026-12-15T01:03:06.302Z by `node bugs/verify-aggregator-live.mjs`.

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
| `83kw8RbT…` | Aave | $3,315,155,390 | $3,317,523,001 | $15 | 221,061,705x | 221,219,582x | yes | yes |
| `9SuoKpsh…` | PayPal USD | $2,791,780,717 | $2,790,829,657 | $2 | 1,450,938,229x | 1,450,443,946x | yes | yes |
| `DQEV6m1m…` | Aave | $2,690,231,460 | $2,668,263,606 | $8 | 317,362,688x | 314,771,172x | yes | yes |
| `2Syibr4E…` | PancakeSwap | $2,547,778,803 | $2,549,840,195 | $12 | 212,430,480x | 212,602,356x | yes | yes |
| `PAXpQGbD…` | PAX Gold | $2,537,104,101 | $2,503,955,357 | $17 | 148,588,546x | 146,647,150x | yes | yes |
| `8CWSgbfB…` | Aave | $2,240,764,473 | $2,233,370,235 | $5 | 443,400,177x | 441,937,013x | yes | yes |
| `F6edeQG8…` | Aave | $2,180,286,328 | $2,100,161,296 | $6 | 374,499,251x | 360,736,488x | yes | yes |
| `FJkTpy5r…` | Raydium | $2,097,278,155 | $2,069,709,604 | $12 | 171,847,068x | 169,588,152x | yes | yes |
| `7wcT8pY4…` | Render | $1,709,171,979 | $1,709,830,941 | $11 | 159,701,923x | 159,763,495x | yes | yes |
| `HT21wEtw…` | Dash | $1,452,007,387 | $1,456,692,802 | $2 | 720,797,732x | 723,123,641x | yes | yes |
| `29ezTKKQ…` | Dash | $1,454,202,350 | $1,455,964,745 | $3 | 566,119,228x | 566,805,326x | yes | yes |
| `D5EDAYy1…` | Dash | $1,418,154,217 | $1,415,062,550 | $4 | 337,417,485x | 336,681,893x | yes | yes |
| `2Rc5zjfA…` | Dash | $1,328,341,657 | $1,327,047,839 | $9 | 141,951,922x | 141,813,660x | yes | yes |
| `GMWrcQ18…` | Backpack | $1,240,710,619 | $1,249,791,598 | $11 | 116,454,167x | 117,306,516x | yes | yes |
| `8UyAe2kk…` | Dash | $1,246,602,730 | $1,237,100,092 | $4 | 352,461,195x | 349,774,444x | yes | yes |

**GeckoTerminal: 16 rows hold it, 0 failed it, 0 could not be read, 0 are not listed.**
**DexScreener: 15 rows hold it, 0 failed it, 0 could not be read, 1 are not listed.**
