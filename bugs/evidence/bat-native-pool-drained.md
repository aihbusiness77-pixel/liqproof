# Evidence — Native BAT/USDC pool advertises $136,104,320 but the quote vault holds 27.64 USDC

Generated 2026-12-04T20:13:09.774Z by `liqproof receipt BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp --txs=600`.
Regenerate with: `node scripts/bundle-evidence.mjs`

> **These are the values read at the timestamp above.** The pool keeps
> trading, so the aggregator columns move between reads; the quote vault
> balance and the drain transaction do not. The coverage magnitude and the
> `DRAINED` verdict do not either.

## Subject

| field | value |
|---|---|
| token | `BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp` (BAT) |
| pool | `9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD` (raydium) |
| decimals | 6 |
| supply | 999999947118842 |
| mint authority | none (renounced) |
| freeze authority | none |

## What the aggregators claim

| source | endpoint | claim |
|---|---|---|
| DexScreener | `https://api.dexscreener.com/tokens/v1/solana/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp` | **$136,104,320** (24h vol $167,251) |
| GeckoTerminal | `https://api.geckoterminal.com/api/v2/networks/solana/tokens/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp/pools` | **$134,858,478** (24h vol $167,228) |

## What the chain says

| field | value |
|---|---|
| verdict | **DRAINED** |
| claimed (in receipt) | $136,104,320 |
| **deposited (quote vault)** | **$27.64** |
| deposit coverage | **0.0000203%** |
| self-denominated | 100.00% |
| overstatement | **4,924,577×** |
| peak ever deposited | $28360.59 |
| drain | 2026-11-22T23:29:45.000Z |
| drain tx | `2mKVBNLx1kByLR8ia7f4G3Lms2McfPebVGdQou4FQzH2fnsUMzUMcYqCDpu79FvhiCoA22UtwqBoFarspk7Yeemc` |
| drain delta | $-22797.67 |

### Vaults (read directly with `getMultipleAccounts`)

| base | `7nGe6YMd99oMN1ZsYHTpF88zqd6M91QQyik5iGf9pMkS` | 997769049.977664 token | undefined |
| quote | `4uQTB9gJxomvXezA7NAD33UoX4hgWCzs23Y3Aqc6fjnf` | 27.637767 USDC | undefined |

## Execution oracle (Jupiter, live route)

| direction | out | priceImpactPct | route |
|---|---|---|---|
| buy 1 USDC | 7330182 | 1 | Raydium CLMM |
| sell 1 token | 136394 | 1 | Raydium CLMM |

`priceImpactPct` is the ratio Jupiter returns for the quote. `1` is the value
it returns for this route. The depth figures in this sheet are read directly
from the chain, not from that field.
