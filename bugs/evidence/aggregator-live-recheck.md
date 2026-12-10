# Evidence - live re-verification of the published aggregator claims

Generated 2026-12-10T07:41:23.836Z by `node bugs/verify-aggregator-live.mjs`.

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
| `83kw8RbT…` | Aave | $3,312,821,514 | $3,317,522,996 | $12 | 275,647,064x | 276,038,256x | yes | yes |
| `9SuoKpsh…` | PayPal USD | $2,779,786,713 | $2,790,829,657 | $2 | 1,454,560,193x | 1,460,338,560x | yes | yes |
| `DQEV6m1m…` | Aave | $2,660,571,721 | $2,668,263,606 | $8 | 314,347,893x | 315,256,693x | yes | yes |
| `2Syibr4E…` | PancakeSwap | $2,545,239,562 | $2,549,840,206 | $17 | 147,421,457x | 147,687,928x | yes | yes |
| `PAXpQGbD…` | PAX Gold | $2,537,104,101 | not listed | $17 | 149,239,372x | - | yes | not listed |
| `8CWSgbfB…` | Aave | $2,240,764,473 | $2,233,370,235 | $5 | 443,626,046x | 442,162,136x | yes | yes |
| `F6edeQG8…` | Aave | $2,180,286,328 | not listed | $6 | 374,652,217x | - | yes | not listed |
| `FJkTpy5r…` | Raydium | $2,067,638,417 | $2,069,709,604 | $12 | 169,608,309x | 169,778,209x | yes | yes |
| `7wcT8pY4…` | Render | $1,708,133,259 | $1,709,830,954 | $17 | 101,731,417x | 101,832,527x | yes | yes |
| `HT21wEtw…` | Dash | $1,449,664,559 | $1,456,692,802 | $2 | 724,322,356x | 727,834,006x | yes | yes |
| `29ezTKKQ…` | Dash | $1,448,906,111 | $1,455,964,745 | $3 | 566,934,766x | 569,696,701x | yes | yes |
| `D5EDAYy1…` | Dash | $1,407,344,543 | $1,415,062,550 | $4 | 335,887,444x | 337,729,482x | yes | yes |
| `2Rc5zjfA…` | Dash | $1,321,166,817 | $1,327,047,839 | $9 | 141,382,434x | 142,011,782x | yes | yes |
| `GMWrcQ18…` | Backpack | $1,252,229,857 | $1,249,791,624 | $23 | 54,373,450x | 54,267,579x | yes | yes |
| `8UyAe2kk…` | Dash | $1,237,893,602 | $1,237,100,092 | $3 | 372,501,715x | 372,262,935x | yes | yes |

**GeckoTerminal: 16 rows hold it, 0 failed it, 0 could not be read, 0 are not listed.**
**DexScreener: 13 rows hold it, 0 failed it, 0 could not be read, 3 are not listed.**
