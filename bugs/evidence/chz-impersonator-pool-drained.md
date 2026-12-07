# Evidence — Token presented as "CHZ / Chiliz" advertises $49,597,316 but the quote vault holds 9.62 USDC

Generated 2026-12-04T20:14:47.862Z by `liqproof receipt 9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy --txs=120`.
Regenerate with: `node scripts/bundle-evidence.mjs`

## Subject

| field | value |
|---|---|
| token | `9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy` (CHZ) |
| pool | `3ZbtieoKXDvbHsYC9KKjqRAFtW4TSnq5cWc2WmEQBsB7` (raydium) |
| decimals | 6 |
| supply | 999999986998219 |
| mint authority | none (renounced) |
| freeze authority | GHtJKoSpeBp2P6dBouHCSN1ESJXDMniSkPViE5XNHH1T |

## What the aggregators claim

| source | endpoint | claim |
|---|---|---|
| DexScreener | `https://api.dexscreener.com/tokens/v1/solana/9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy` | **$48,925,026** (24h vol $1) |
| GeckoTerminal | `https://api.geckoterminal.com/api/v2/networks/solana/tokens/9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy/pools` | **$49,597,316** (24h vol $0) |

## What the chain says

| field | value |
|---|---|
| verdict | **DRAINED** |
| claimed (in receipt) | $49,597,316 |
| **deposited (quote vault)** | **$9.62** |
| deposit coverage | **0.0000194%** |
| self-denominated | 100.00% |
| overstatement | **5,157,722×** |
| peak ever deposited | $18008.68 |
| drain | 2026-08-02T19:57:21.000Z |
| drain tx | `52iqEhWv5FUB9BGfPg8ABBcJX1M6nnWXbPcT8qVjZRPFhhs156aARWijXeLbzu9TH1NHjp5X6jJcpq84zbZNCP4u` |
| drain delta | $-12453.75 |

### Vaults (read directly with `getMultipleAccounts`)

| base | `5rh18kj2bjNwTptXZDGvDsLKxUY7dr2Gxk2pHwYApuGp` | 994498163.200302 token | undefined |
| quote | `CBpKPNHyC4vmvyVRgcabSJeX4tpiNF7jbM3H3QLrYb9L` | 9.616128 USDC | undefined |

## Execution oracle (Jupiter, live route)

| direction | out | priceImpactPct | route |
|---|---|---|---|
| buy 1 USDC | 20324953 | 1 | Raydium CLMM |
| sell 1 token | 49190 | 1 | Raydium CLMM |

`priceImpactPct` is the ratio Jupiter returns for the quote. `1` is the value
it returns for this route. The depth figures in this sheet are read directly
from the chain, not from that field.
