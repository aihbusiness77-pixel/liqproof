---
title: LIQPROOF
slug: liqproof
one_liner: On-chain liquidity receipts — prove fake liquidity with signed on-chain evidence.
categories:
  - crypto
  - finance
  - data
  - developer-tools
tags:
  - solana
  - liquidity
  - due-diligence
  - on-chain-data
  - x402
  - mcp
  - read-only
  - zero-cost
pricing:
  model: x402
  currency: USDC
  network: solana
  free_tier: 100 receipts/day
  tiers:
    - name: receipt
      price: 0.25
      unit: USD
      description: One liquidity receipt for one mint (JSON).
    - name: receipt+timeline
      price: 2.00
      unit: USD
      description: One receipt plus the reconstructed liquidity timeline and drain event.
    - name: batch
      price: 5.00
      unit: USD
      description: Up to 30 mints, receipt each, in one request.
    - name: dataset-snapshot
      price: 25.00
      unit: USD
      description: CSV snapshot of the whole audited dataset.
homepage: https://liqproof.example.workers.dev
repository: https://github.com/aihbusiness77-pixel/liqproof
license: MIT
pricing_url: https://github.com/aihbusiness77-pixel/liqproof/blob/main/docs/x402-pricing.md
---

# LIQPROOF

## One-liner

**On-chain liquidity receipts — prove fake liquidity with signed on-chain evidence.**

## Long description

> The figures in this listing were read on **2026-12-08**. The pools keep
> trading, so the dollar amounts move between reads - the claim, the deposit
> and the 27 minutes do not.

A pool can claim **$1,914,000,000** of liquidity. Its vault holds
**$0.000001**. The money was pulled out in one transaction, **27 minutes**
after the pool was created — and the aggregator still shows the number.

A second pool can claim **$136,104,320**. LIQPROOF reads the vault on
Solana mainnet and finds **$27.64** of real USDC. The receipt says so, links
to the transaction, and cannot be edited.

LIQPROOF is a read-only audit tool for Solana liquidity. For any token mint
it answers four questions with on-chain evidence:

1. **What did the market claim?** The aggregator-reported liquidity, in USD.
2. **What is actually there?** The pool vault's token-account balance, read
   straight from the chain — not from the same source that made the claim.
3. **When did it change?** A liquidity curve reconstructed from
   `preTokenBalances`/`postTokenBalances` in transaction metadata, with the
   drain event and the drain transaction identified.
4. **Can you really trade it?** A live Jupiter quote and its price impact.

The headline metric is **deposit coverage**:

```
coverage = deposited USD / claimed USD
```

It is falsifiable, timestampable, and impossible to fake without actually
depositing the money. It needs no account, no API key and no paid indexer.

**Cost:** $0 infrastructure. No gas, no paid APIs, no chain mutation, no
npm runtime dependencies. The server cannot move money — it only reads
public chain state and verifies other people's payments through a free
x402 facilitator.

**Verdicts:** `FAKE_LIQUIDITY`, `UNBACKED_LIQUIDITY`, `NO_DEPTH`, `DRAINED`,
`THIN`, `CONSISTENT`, `NO_ROUTE`, `UNKNOWN`.

A canonical token is never reported as fake. If LIQPROOF cannot resolve the
real token behind a name, it refuses to issue an accusation and says
`UNKNOWN` instead.

## Pricing

<!-- liqproof:constants: the prices are set prices, not measurements; they do not move when the market does -->
| Tier | Price | What you get |
|---|---|---|
| **Free** | **$0.00** | Up to 100 receipts per client per UTC day. No payment, no wallet, no account. |
| **`receipt`** | **$0.25** | One liquidity receipt for one mint — JSON. |
| **`receipt+timeline`** | **$2.00** | One receipt plus the full reconstructed liquidity timeline and drain event. |
| **`batch`** | **$5.00** | Up to 30 mints, receipt each, in one request. |
| **`dataset-snapshot`** | **$25.00** | CSV snapshot of the whole audited dataset. |

Paid in USDC on Solana over **x402 v2**. See
[the full pricing and unit economics](https://github.com/aihbusiness77-pixel/liqproof/blob/main/docs/x402-pricing.md).

## Categories

- **crypto** — Solana, SPL tokens, DEX pools
- **finance** — liquidity, market depth, tradeability
- **data** — reproducible on-chain datasets, CSV exports
- **developer-tools** — REST API, OpenAPI 3.1, MCP server, CLI

## Tags

`solana` · `liquidity` · `due-diligence` · `on-chain-data` · `x402` · `mcp` ·
`read-only` · `zero-cost` · `market-manipulation` · `rug-detection` ·
`defi` · `usdc`

---

## Tool manifest

```json
{
  "name": "liqproof",
  "version": "0.1.0",
  "license": "MIT",
  "runtime": {
    "node": ">=20.0.0",
    "install": "npm i -g liqproof"
  },
  "entrypoints": {
    "cli": "liqproof",
    "mcp_stdio": "liqproof mcp",
    "http": "liqproof serve --port=8787",
    "remote_http": "https://liqproof.example.workers.dev/receipt/{mint}"
  },
  "capabilities": [
    "receipt",
    "liquidity-timeline",
    "pool-scan",
    "survival-statistics",
    "openapi",
    "x402-payments"
  ],
  "constraints": {
    "networkAccess": ["read-only"],
    "chainMutation": false,
    "gasCost": 0,
    "paidApis": false,
    "requiresApiKey": false,
    "requiresWallet": false
  },
  "tags": ["solana", "liquidity", "due-diligence", "on-chain-data", "x402", "mcp"]
}
```

## MCP schema fragment

```json
{
  "mcpServers": {
    "liqproof": {
      "type": "http",
      "url": "https://liqproof.example.workers.dev/mcp"
    }
  }
}
```

Tools exposed by the MCP server:

| Tool | Input | Returns |
|---|---|---|
| `verify_token` | `mint`, `include_curve?` | claimed vs deposited USD, coverage, self-denominated %, price impact, on-chain identity, canonical/impostor status, verdict |
| `liquidity_timeline` | `mint`, `max_transactions?` | timestamped deposit/withdrawal events, peak deposit ever held |
| `find_fake_liquidity` | `limit?`, `min_claimed_usd?`, `include_curve?` | audited pools ranked by how badly the claim overstates the deposit |
| `survival_stats` | `days?` | fake vs consistent counts, average coverage, verdict breakdown |

The full MCP Registry `server.json` is in
[`docs/mcp-registry.md`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/docs/mcp-registry.md).

## Payment configuration

```json
{
  "protocol": "x402",
  "version": 2,
  "network": "solana",
  "asset": {
    "symbol": "USDC",
    "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "decimals": 6
  },
  "payTo": "<deployment address>",
  "scheme": "exact",
  "maxTimeoutSeconds": 300,
  "challengeHeader": "payment-required",
  "paymentHeader": "payment-signature",
  "legacyPaymentHeader": "x-payment",
  "freeTier": {
    "receiptsPerDay": 25,
    "perClient": true,
    "resetsAt": "00:00 UTC"
  },
  "facilitators": [
    "https://dexter.cash/facilitator",
    "https://x402.dexter.cash",
    "https://x402.org/facilitator"
  ],
  "settlement": {
    "serverCalls": ["/verify"],
    "serverNeverCalls": ["/settle"],
    "note": "Read-only by construction. The client settles its own payment; the server only reads the proof."
  },
  "prices": {
    "receipt": { "usd": 0.25, "atomic": "250000" },
    "receipt+timeline": { "usd": 2.00, "atomic": "2000000" },
    "batch": { "usd": 5.00, "atomic": "5000000", "maxMints": 30 },
    "dataset-snapshot": { "usd": 25.00, "atomic": "25000000" }
  }
}
```

## Try it

```bash
# One receipt, free, straight from the chain.
liqproof receipt BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp

# Over HTTP, with the x402 challenge.
curl -i https://liqproof.example.workers.dev/receipt/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp

# The exact 402 challenge, as JSON.
liqproof x402 BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp
```

## Honest limitations

- The coverage threshold is empirical. It separates every trap we have
  measured from every honest pool we have measured, but it is a threshold,
  not a proof.
- `THIN` is a fact, not an accusation: a constant-product AMM naturally
  becomes one-sided as the price moves.
- The free public RPC rate-limits hard (`getTransaction` is 10 calls / 10 s).
  A full timeline takes minutes; a plain receipt takes seconds.
- Aggregator-reported claims can be up to 15 minutes stale. The receipt
  states when it was generated.
