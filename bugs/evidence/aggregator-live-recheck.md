# Evidence - live re-verification of the published aggregator claims

Generated 2026-12-11T21:21:51.860Z by `node bugs/verify-aggregator-live.mjs`.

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
| `83kw8RbT…` | Aave | $3,300,056,036 | $3,317,523,018 | $24 | 139,704,982x | 140,444,431x | yes | yes |
| `9SuoKpsh…` | PayPal USD | $2,755,619,922 | $2,790,829,657 | $2 | 1,437,507,491x | 1,455,875,139x | yes | yes |
| `DQEV6m1m…` | Aave | $2,647,998,746 | $2,668,263,606 | $8 | 312,645,962x | 315,038,609x | yes | yes |
| `2Syibr4E…` | PancakeSwap | $2,530,772,747 | $2,549,840,229 | $29 | 87,666,102x | 88,326,601x | yes | yes |
| `PAXpQGbD…` | PAX Gold | $2,537,104,101 | $2,503,955,357 | $17 | 149,023,274x | 147,076,198x | yes | yes |
| `8CWSgbfB…` | Aave | $2,240,764,473 | $2,233,370,235 | $5 | 443,558,603x | 442,094,916x | yes | yes |
| `F6edeQG8…` | Aave | $2,180,286,328 | $2,100,161,296 | $6 | 374,591,389x | 360,825,240x | yes | yes |
| `FJkTpy5r…` | Raydium | $2,046,206,541 | $2,069,709,604 | $12 | 167,769,621x | 169,696,650x | yes | yes |
| `7wcT8pY4…` | Render | $1,695,827,661 | $1,709,830,959 | $19 | 87,742,365x | 88,466,898x | yes | yes |
| `HT21wEtw…` | Dash | $1,439,117,996 | $1,456,692,802 | $2 | 716,953,946x | 725,709,536x | yes | yes |
| `29ezTKKQ…` | Dash | $1,439,969,909 | $1,455,964,745 | $3 | 562,149,419x | 568,393,638x | yes | yes |
| `D5EDAYy1…` | Dash | $1,400,576,667 | $1,415,062,550 | $4 | 333,805,394x | 337,257,876x | yes | yes |
| `2Rc5zjfA…` | Dash | $1,316,708,772 | $1,327,047,839 | $9 | 140,817,073x | 141,922,797x | yes | yes |
| `GMWrcQ18…` | Backpack | $1,240,276,326 | $1,249,791,627 | $25 | 50,454,285x | 50,841,367x | yes | yes |
| `8UyAe2kk…` | Dash | $1,221,584,277 | $1,237,100,092 | $3 | 366,947,030x | 371,607,767x | yes | yes |

**GeckoTerminal: 16 rows hold it, 0 failed it, 0 could not be read, 0 are not listed.**
**DexScreener: 15 rows hold it, 0 failed it, 0 could not be read, 1 are not listed.**
