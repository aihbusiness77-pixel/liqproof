# LIQPROOF pricing

**Everything below is paid in USDC on Solana, over x402 v2.**
No accounts, no subscriptions, no card, no API keys.

> **These are prices, not measurements.** They were set on **2026-12-08** and
> they do not change when a market moves. The figures that DO move are the
> ones inside a receipt - the claim, the deposit, the coverage - and every
> receipt carries the timestamp of its own measurement.

---

## The ladder

The hosted Worker serves **two** tiers today. The rest of the ladder is a
**roadmap**: it is priced, but no route sells it yet.

### Live today

<!-- liqproof:constants: the prices are set prices, not measurements; they do not move when the market does -->
| Tier | Price | What you get |
|---|---|---|
| **Free** | **$0.00** | Up to **100 receipts per client per UTC day**. No payment header, no wallet, no friction. |
| **`receipt`** | **$0.25** | One liquidity receipt for one mint - JSON. |

Those two tiers are what the hosted Worker actually serves. It exposes
exactly three routes: `GET /receipt/{mint}` (the **$0.25** receipt), `POST
/mcp` (the MCP endpoint, same **$0.25** gate on `tools/call`) and `GET
/health` (free). There is no `/dataset.csv`, no `/dataset`, no `/timeline`
and no `/batch` route.

### Roadmap - not implemented

<!-- liqproof:constants: the planned prices are set prices, not measurements; they do not move when the market does -->
| Tier | Price | What you get | State |
|---|---|---|---|
| **`receipt+timeline`** | **$2.00** | One receipt **plus** the full reconstructed liquidity timeline (the on-chain curve, the drain event, the drain transaction). | ROADMAP - no hosted route serves it yet. |
| **`batch`** | **$5.00** | Up to **30 mints**, receipt each, in one request. | ROADMAP - no hosted route serves it yet. |
| **`dataset-snapshot`** | **$25.00** | A CSV snapshot of the whole audited dataset (one row per token: claim, deposit, coverage, self-denominated share, price impact, first/last seen). | ROADMAP - no hosted route serves it yet; tracked in `docs/ROADMAP.md` section 3. |

### Why the free tier is 100, and what a "receipt" means there

A paid tool nobody can evaluate is a dead tool. A hundred receipts a day is
enough for a prospective buyer to test the product on the tokens they care
about, and still small enough that a scraper cannot extract the whole market
for free.

The unit is a **RECEIPT**, not a request, and that distinction is the whole
design of the counter:

- A receipt is identified by its **mint**. Asking for the same mint again
  returns the same receipt from the cache — the reader gets the same
  evidence either way — so it does not consume another unit of the
  allowance. The response says so in the `x-liqproof-free-tier-repeat`
  header.
- Clients are identified by their **network address**, and a network address
  is often shared. A hackathon judging panel, a conference hall or a
  corporate NAT put every visitor behind one address. Counting *requests*
  would let one reader exhaust the allowance of everyone behind the same
  address; counting *receipts* does not.

The counter is per client, per UTC day, and it survives restarts: the local
server keeps it in the project's own on-disk cache, the Worker keeps it in a
Cloudflare KV binding.

**The counter fails open.** If the counter cannot be read, or cannot be
written — Cloudflare's free tier allows 1,000 KV writes a day and one write
per second to the same key, and either limit fails the operation — the
allowance degrades to being slightly more generous. It never fails the
reader's request. An inexact counter is a much smaller problem than a server
that answers "500" to someone who just wants a receipt.

The number is published in `server.json` (the MCP Registry manifest) and in
this document, and it is always the number the server enforces. A manifest
that promises more than the server delivers is a lie.

### Why the planned `receipt+timeline` tier would cost eight times more than `receipt`

The cost differential is real. The plain receipt is a handful of RPC calls;
the timeline is a bisect over the pool's transaction history, bounded by the
free public RPC's ten `getTransaction` calls per ten seconds. That work is
the expensive part, and it is the part a buyer cannot reproduce without
waiting minutes for a rate limiter.

That is the justification for the planned **$2.00** price. It is **not** a
description of a live product: the tier is roadmap, no hosted route serves
it yet, and nothing on the live Worker buys it today.

### What the free tier serves, and what `?fresh=1` buys

The hosted server's DEFAULT answer for a mint in the published set is the
**published** measurement: the committed receipt file when there is one, the
committed dataset row when there is not. It is dated, it says so
(`measured_at`, `provenance.origin`), and it answers in milliseconds instead
of waiting behind a rate limiter that serves about five calls a minute.

That is the right default for a free tier: a reader who asks for a receipt
gets a receipt. It is also the right default for the paid tier's honesty:
a published measurement and a live one are different things and the body
says which one you got.

**`?fresh=1` reads the chain now.** It is the upgrade path, and it is the
one to use when the question is "what does this pool look like *right now*":

```
GET https://liqproof.liqproof.workers.dev/receipt/<mint>          # published, fast
GET https://liqproof.liqproof.workers.dev/receipt/<mint>?fresh=1  # read the chain now
```

On the MCP server the same switch is the `fresh` argument on `verify_token`.
The query string travels with the x402 challenge, so a paid `?fresh=1`
request is challenged for the `?fresh=1` URL and is answered with the live
measurement.

Payment buys ACCESS, not freshness: the free allowance is 100 receipts per
client per UTC day, and beyond it a receipt costs `$0.25`. The `$2.00`
`receipt+timeline` tier is roadmap, not something the live server serves
today. The x402 accounting is unchanged by the published-first path - a
published receipt is still one receipt, and asking for the same mint again
does not consume another unit.

---

## Honest unit economics

We would rather lose a sale than pretend. Here is what one receipt actually
costs us:

| | |
|---|---|
| **Gas** | **$0.00** — we never submit anything to the chain. |
| **RPC calls** | ~2–5 free public RPC calls for a plain receipt; ~15–30 for a full timeline (rate-limited to ~10 `getTransaction` calls / 10 s). |
| **Aggregator calls** | 2–4 free-tier HTTP calls (GeckoTerminal, DexScreener, CoinGecko public). |
| **Paid APIs** | **none.** No Helius, no QuickNode, no Birdeye, no Nansen, no indexer. |
| **Hosting** | **$0.00** — Cloudflare Workers free tier, Cloudflare KV free tier, GitHub Pages, npm. |
| **Compute** | ~10 ms of CPU per cached receipt. |
| **Payment fees** | whatever the facilitator charges, currently **$0.00** on the free facilitators we use. |

**So what are we charging for?**

Not compute. We are charging for the **artifact, the evidence and the dataset**:

1. **The artifact** — a receipt is a falsifiable, citable document with a
   verdict, a methodology section, and links to every account it read. That
   is a thing you can put in a report, a post-mortem, a lawsuit, or an
   investment committee memo. It is not a number we looked up.
2. **The evidence** — the vault addresses, the token-account balances, the
   drain transaction, the slots, the timestamps. Anyone can re-derive the
   numbers; almost nobody will, and the ones who do should not have to wait
   behind our rate limiter to do it.
3. **The dataset** — the CSV snapshot is the whole market audited, with the
   coverage column that makes the traps sortable. That is a research
   artifact, and research artifacts are what people pay for.
4. **The liability** — a receipt that says `FAKE_LIQUIDITY` is an accusation.
   We publish the evidence so the accusation can be checked, and we keep the
   audit trail so it can be re-checked later.

If you think a receipt is worth less than a quarter, take the free tier.

---

## What the server does and does not do

```
client ──GET /receipt/<mint>──▶ server
                                 │
                                 ├─ this mint already served today? → 200, same receipt, no charge
                                 ├─ under the free allowance?      → 200, receipt, no payment
                                 ├─ PAYMENT-SIGNATURE present?     → facilitator /verify ─▶ 200 or 402
                                 └─ otherwise                      → 402 + x402 challenge
```

**The server never calls `/settle`.** It only calls the facilitator's
`/verify` endpoint, which the x402 specification defines as read-only: it
validates payment state and must not commit payment state or write onchain
state. The client settles its own payment; the server only reads the proof.

There is no wallet, no key material and no transaction builder anywhere in
this codebase. `liqproof verify` greps every file under `src/` for those
paths and fails the build if it finds one.

---

## What is not demonstrated yet

- **No end-to-end paid settlement has been demonstrated.** The server calls the
  facilitator's read-only `/verify` and the client settles its own payment,
  but no paid call has been run end to end in public: proving it would spend
  the owner's $0.25 of real funds. So no paid-call receipt and no transaction
  reference is published.
- **Jupiter is not a payment rail in this product.** It is the second
  canonical source (it answers "which mint is the real one") and the quote
  oracle behind the `price_impact` field. It carries no payment.
- **B2B is pipeline, not revenue.** There is no public B2B customer, contract,
  invoice or revenue figure.

---

## Configuration

| Variable | CLI flag | Default | Meaning |
|---|---|---|---|
| `PAY_TO` | `--payto` | *(none)* | Solana address that receives USDC. Without it, paid access answers `503` and the free tier still works. |
| `X402_FACILITATOR` | `--facilitator` | `https://dexter.cash/facilitator`, then `https://x402.dexter.cash`, then `https://x402.org/facilitator` | Facilitator base URL(s), tried in order. All free, all keyless. |
| `X402_PRICE_USD` | `--price` | `0.25` | Price of one receipt, in US dollars. |
| `X402_FREE_TIER` | `--free-tier` | `100` | Free receipts per client per UTC day. The unit is a **receipt**, not a request: asking for the same mint again returns the same receipt from the cache and does not consume another unit. |
| `X402_NETWORK` | `--network` | `solana` | `solana` or `solana-devnet`. |
| `X402_API_KEY` | — | *(none)* | Optional facilitator API key (Coinbase CDP). Free tier, but not free of an account. |
| `X402_MAX_TX` | `--max-tx` | `120` | How many transactions the liquidity curve may scan. |

CLI environment variables: `LIQPROOF_PAYTO`, `LIQPROOF_FACILITATOR`,
`LIQPROOF_PRICE_USD`, `LIQPROOF_FREE_TIER`, `LIQPROOF_NETWORK`,
`LIQPROOF_MAX_TX`, `LIQPROOF_PORT`, `LIQPROOF_HOST`.

`LIQPROOF_PAYTO` is the canonical name for the payment recipient.
`LIQPROOF_PAY_TO` is still read as a fallback, so a shell that already
exports it keeps working; when both are set and they differ, LIQPROOF uses
`LIQPROOF_PAYTO` and says so on stderr.

---

## Paying, by hand

The challenge the server sends is a plain JSON document (and the same JSON,
base64-encoded, in the `PAYMENT-REQUIRED` response header):

```json
{
  "x402Version": 2,
  "error": "PAYMENT-SIGNATURE header is required",
  "resource": {
    "url": "https://liqproof.example.workers.dev/receipt/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp",
    "description": "LIQPROOF liquidity receipt for BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp",
    "mimeType": "application/json"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "solana",
      "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "amount": "250000",
      "payTo": "<your address>",
      "maxTimeoutSeconds": 300,
      "description": "LIQPROOF liquidity receipt for BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp",
      "extra": {
        "name": "USDC",
        "version": "2",
        "decimals": 6,
        "networkCaip2": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
      }
    }
  ]
}
```

`amount` is in **atomic units of USDC** — 6 decimals — so `250000` is $0.25.
`asset` is the USDC mint on the network named in `network`.

Pay it, then retry the same request with the payment payload in the
`PAYMENT-SIGNATURE` header (base64-encoded JSON). The legacy `X-PAYMENT`
header is accepted too.

To see the exact challenge for a mint without starting a server:

```bash
liqproof x402 <mint> --payto=<your address>
```

stdout is the challenge JSON and nothing else, so it pipes straight into
`jq`. The base64 header value goes to stderr.

---

## See also

- [`docs/mcp-registry.md`](./mcp-registry.md) — publishing the MCP server.
- [`docs/zero-xyz.md`](./zero-xyz.md) — the tool listing.
- [`docs/llms.txt`](./llms.txt) — agent-facing discovery.
- [`deploy/README.md`](../deploy/README.md) — the $0 deployment.
