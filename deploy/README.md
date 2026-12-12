# Deploying LIQPROOF for $0

The whole service runs on free tiers. No paid plan, no paid API, no
database, no domain, no gas.

| | |
|---|---|
| **Compute** | Cloudflare Workers — free tier, 100,000 requests/day |
| **Cache / counters** | Cloudflare KV — free tier, 100,000 reads/day, 1,000 writes/day |
| **Public site** | GitHub Pages — free |
| **Package** | npm — free |
| **Facilitator** | [dexter.cash](https://dexter.cash/facilitator) — free, no account, no key |
| **Chain data** | `api.mainnet-beta.solana.com` (CLI) + Tatum / publicnode (Worker) — free |
| **Aggregators** | GeckoTerminal, DexScreener, CoinGecko public, Jupiter lite-api — free |
| **Total** | **$0.00** |

---

## 0. Prerequisites

- Node **>= 20** (the CLI itself); **22.5+** if you want the local SQLite cache
- A free Cloudflare account
- `npm install` (this project has **zero runtime dependencies** — only
  `typescript` and `@types/node` as dev dependencies)

```bash
npm install
npm run build
```

---

## 1. Create the Worker

```bash
npx wrangler login
npx wrangler whoami
```

`wrangler` is not a dependency of this project and does not need to be one —
run it with `npx` so it is downloaded to a temporary cache and never added
to `package.json`. (If you would rather pin it, `npm i -g wrangler` works
too; it is a dev tool, not a runtime dependency.)

---

## 2. Set the payment recipient

The Worker asks for USDC on Solana. It needs the address that receives it.

```bash
npx wrangler secret put PAY_TO --config deploy/wrangler.toml
```

Paste a Solana address (32–44 base58 characters). Without it:

- the free tier still works (100 receipts/day per client);
- paid access answers `503 payment_recipient_not_configured`, because the
  server will not ask for money it cannot receive.

> The server never holds a key and never signs. `PAY_TO` is a public
> address, not a secret — but it is stored as a secret anyway so that it
> does not end up in a public repository by accident.

---

## 3. Create the KV namespaces (optional but recommended)

```bash
npx wrangler kv namespace create LIQPROOF_USAGE --config deploy/wrangler.toml
npx wrangler kv namespace create LIQPROOF_RECEIPTS --config deploy/wrangler.toml
```

Paste the two returned ids into the commented-out `[[kv_namespaces]]` blocks
in `deploy/wrangler.toml`.

| Binding | Why |
|---|---|
| `LIQPROOF_USAGE` | The daily free-tier counters, **and the spent-payment records**. Without it the counters live in isolate memory, so a long-lived isolate can hand out a few extra free receipts - and PAID REQUESTS ARE REFUSED (see below). |
| `LIQPROOF_RECEIPTS` | Built receipts, for five minutes. This is the important one: a repeat request becomes a KV read instead of a rebuild, which is what keeps the Worker inside the free plan's 10 ms CPU limit. |

### The payment record is not the usage counter

A verified payment is a bearer instrument: whoever holds it can present it
again. The facilitator's `/verify` is stateless, so the record that a payment
was spent has to be kept HERE — and it is kept in a store that fails
**closed**: a payment that cannot be recorded is refused (HTTP 503,
`payment_not_recorded`) rather than served, because a payment that was not
recorded is a payment that was not spent.

That is the opposite of the free tier's counter, which fails **open** on
purpose: an inexact daily count is a small problem, an inexact payment
record is an unlimited replay.

So a hosted deployment with no `LIQPROOF_USAGE` binding serves the free tier
and refuses every paid request. The local `liqproof serve` keeps its own
record on disk, so a payment spent before a restart is still spent after it.

STATED LIMIT: KV has no compare-and-swap and is eventually consistent, so
two requests carrying the same payment within that window can both pass. It
is a pilot payment path, not a billing system, and the window is stated
rather than hidden.

### What the usage counter costs

One key per client per UTC day, carrying both the count and the list of
receipts it covers. **One write per distinct receipt served**, and one read
per request.

That is the shape the free tier's own limits push towards. Cloudflare's KV
free plan grants 100,000 reads a day, **1,000 writes a day**, and **one
write per second to the same key**. So:

- a reader who asks for the same mint repeatedly costs **reads only** — no
  writes, and no allowance either;
- a reader who asks for a hundred different mints costs a hundred writes
  (their own) and one built receipt (shared);
- when the daily write quota is exhausted, the write fails, and the counter
  **fails open**: the receipt is still served and the allowance is allowed
  to drift by one. The same happens when a read fails.

A server that answers "500" because its own bookkeeping hit a quota would be
a much worse failure than an inexact counter. `scripts/test-freetier.mjs`
pins both properties, and CI runs it.

---

## 4. Deploy

```bash
npx wrangler deploy --config deploy/wrangler.toml
```

Wrangler prints the URL:

```
https://liqproof.<your-subdomain>.workers.dev
```

That URL works immediately. No DNS, no custom domain, no paid plan.

---

## 5. Check it

```bash
# liveness
curl -s https://liqproof.example.workers.dev/health
# {"ok":true,"version":"0.1.0","uptime":3}

# the API description
curl -s https://liqproof.example.workers.dev/openapi.json | head -20

# a receipt (free tier)
curl -s https://liqproof.example.workers.dev/receipt/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp | head -20

# markdown
curl -s 'https://liqproof.example.workers.dev/receipt/BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp?format=md' | head -20

# the landing page, with one live example receipt
curl -s https://liqproof.example.workers.dev/ | head -40
```

After 100 **distinct** receipts the endpoint starts answering `402`. Asking
for the same mint again does not count: it returns the same receipt from the
cache and does not consume another unit of the allowance.

```bash
curl -i https://liqproof.example.workers.dev/receipt/<mint>
# HTTP/2 402
# payment-required: eyJ4NDAyVmVyc2lvbiI6MiwiZXJyb3IiOi...
#
# {
#   "x402Version": 2,
#   "error": "PAYMENT-SIGNATURE header is required",
#   "resource": { ... },
#   "accepts": [ { "scheme": "exact", "network": "solana", "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "amount": "250000", "payTo": "<your address>", ... } ]
# }
```

---

## 6. Custom domain (optional, still $0)

Cloudflare Registrar sells domains at cost, but you do not need one. If you
already own a zone on Cloudflare, uncomment the `routes` block in
`deploy/wrangler.toml`:

```toml
routes = [
  { pattern = "liqproof.example.com", custom_domain = true }
]
```

DNS is included on any Cloudflare zone. There is no charge for the Workers
route itself.

---

## Environment variables and secrets

| Name | Kind | Default | Meaning |
|---|---|---|---|
| `PAY_TO` | secret | *(none)* | Solana address that receives USDC. Required for paid access. |
| `COINGECKO_API_KEY` | secret | *(none)* | CoinGecko key used to read the pool data. **Required for the Worker**, optional for the CLI. See below. |
| `X402_FACILITATOR` | var | `https://dexter.cash/facilitator` | Facilitator base URL, tried first. Free, keyless. |
| `X402_PRICE_USD` | var | `0.25` | Price of one receipt, in US dollars. |
| `X402_FREE_TIER` | var | `100` | Free receipts per client per UTC day. The unit is a **receipt**, not a request: asking for the same mint again does not consume another unit. |
| `X402_NETWORK` | var | `solana` | `solana` or `solana-devnet`. |
| `X402_API_KEY` | secret | *(none)* | Optional facilitator API key (Coinbase CDP). Free tier, but needs an account. |
| `X402_MAX_TX` | var | `120` | How many transactions the liquidity curve may scan. |
| `LIQPROOF_USAGE` | KV binding | *(none)* | Daily free-tier counters **and** the spent-payment records. Without it, paid requests are refused. |
| `LIQPROOF_RECEIPTS` | KV binding | *(none)* | Built receipts, five-minute TTL. |
| `ALLOWED_ORIGINS` | var | *(none)* | Comma-separated `Origin` allow-list for the MCP endpoint. |
| `LIQPROOF_DATASET_URL` | var | *(none)* | Overrides the URL of the published dataset CSV. |

```bash
npx wrangler secret put X402_API_KEY --config deploy/wrangler.toml
```

### Why the Worker needs `COINGECKO_API_KEY`

The market claim in every receipt - "this pool advertises $1.75B" - comes from
GeckoTerminal's onchain dataset. GeckoTerminal's own free host rate-limits by
IP, and a Cloudflare Worker egresses from **shared** Cloudflare IP addresses,
so the free host answers every request from a Worker with HTTP 429.

Measured from the Worker's own edge on 2026-12-07:

| Request | Result |
|---|---|
| `api.geckoterminal.com/api/v2/networks/solana/tokens/<mint>/pools`, no key | **429** |
| the same URL **with** the CoinGecko Pro key | **429** - the key does not apply to GT's own host |
| `pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/<mint>/pools` | **200** |

CoinGecko's Pro onchain host serves the **same GeckoTerminal data with the
same payload shape** - the pool for `ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85`
came back with `reserve_in_usd` = `1755811751.2824` from both hosts - so the
receipt a judge gets from the Worker describes the same claim as the receipt
in the README and the published dataset.

So:

```bash
npx wrangler secret put COINGECKO_API_KEY --config deploy/wrangler.toml
```

The key is read from the binding through `process.env`, which the Workers
runtime populates from vars and secrets when `nodejs_compat` is enabled.
Without it the Worker still starts, but it cannot read a pool's advertised
liquidity, so every receipt comes back `UNKNOWN` - the safe verdict, but not
the finding.

The free CoinGecko plan is enough. The onchain endpoints this project uses
are available on every paid plan, and the project's own budget is $0.

---

## The free RPC tiers, honestly

This is the constraint that shapes the whole hosted design, so it is
measured rather than assumed. Measured **from the Worker's own edge** on
2026-12-07, one JSON-RPC `getAccountInfo` per call, in order:

| Endpoint | Result |
|---|---|
| `solana-mainnet.gateway.tatum.io` | **5 calls, then HTTP 429 with `retry-after: 60`**, for the whole next minute. ~50 ms per successful call. |
| `solana-rpc.publicnode.com` | ~30 ms when it works, ~50% of the time. A miss takes **3 s** to answer `-32005`. |
| `api.mainnet-beta.solana.com` | 403 — "Your IP or provider is blocked from this endpoint". Solana refuses Cloudflare's shared egress range. |
| `solana.leorpc.com` | 429. |
| `solana.api.onfinality.io/public` | 429 — needs a key. |
| `rpc.ankr.com/solana` | 403 — needs a key. |
| `solana.drpc.org` | 400 — "chain is not available on free plan". |
| `api.blockeden.xyz` | 402 — paid plan required. |
| `endpoints.omniatech.io` | 521. |
| `solana.api.zan.top` | 530. |
| `1rpc.io` | 400 — unknown network. |
| `rpc-mainnet.solanatracker.io` | 404. |
| `solana-mainnet.rpc.extrnode.com` | 530. |
| `solana.jup.ag/rpc` | 530. |
| `go.getblock.us` | 401 — needs a token. |

A receipt needs **three** RPC calls (the pool account, the token's metadata
account, and the vaults plus the mints that carry their decimals). So a cold
isolate can build about **one** receipt before the endpoint closes, and a
second request inside the same minute cannot be built from the chain at all.

Four things in the code follow from that measurement:

1. **One request per receipt, batched.** The vaults and the two mints are
   read in a single `getMultipleAccounts` call, so the decimals and the
   balances arrive together — one round trip, and no way to end up with a
   balance whose scale is unknown.
2. **The pool sticks to the endpoint that works.** Round-robin across two
   unevenly fast providers cost 43 seconds on a four-call receipt.
3. **`retry-after` is honoured.** A 429 benches that endpoint for the window
   the server named, and the pool's circuit breaker makes the rest of the
   build fail immediately instead of waiting the same minute again.
4. **The published dataset is the fallback.** When the chain cannot be read,
   the server serves the committed measurement and says so in
   `provenance.origin` and `provenance.limitations`. See `src/published.ts`.

---

## The free plan's limits, honestly

| Limit | Free plan | What it means here |
|---|---|---|
| Requests / day | 100,000 | Plenty. The 100/day free allowance per client means 100,000 requests is ~1,000 distinct clients/day. |
| CPU / invocation | **10 ms** | **This is the binding constraint.** |
| KV reads / day | 100,000 | One per receipt request. Fine. |
| KV writes / day | 1,000 | One per *newly built* receipt. Fine — that is the point of the cache. |
| KV storage | 1 GB | Receipts are ~10–50 KB. Thousands fit. |
| Cron triggers | 5 | Not used. |
| Workers Logs | 3 days, 200,000 events/day | `observability.enabled = true` in `wrangler.toml`. |
| Subrequests / invocation | 50 | One receipt uses 3 RPC calls plus the aggregator reads. Fine. |

### Why the CPU limit matters

Building a receipt from the chain is not cheap: base58-decoding account
data, hashing metadata PDAs, doing BigInt elliptic-curve arithmetic, and
reconstructing a liquidity curve over up to 120 transactions. On the free
plan that can exceed 10 ms of CPU.

Three things keep the Worker inside the limit:

1. **`LIQPROOF_RECEIPTS`** — a repeat request is a KV read, not a rebuild.
   This is the single most important setting, and with the measured RPC
   limits it is also the difference between a receipt and a 503.
2. **`X402_MAX_TX`** — the curve scan is the expensive part. Lower it to
   make cold receipts cheaper (and less thorough).
3. **The in-isolate `Map`** — 60 seconds of cache, free, no binding needed.

If a cold receipt still exceeds the limit, Cloudflare returns
`1101 CPU time limit exceeded`. The honest fix is a smaller `X402_MAX_TX`,
not a paid plan. If you ever do need Workers Paid, it is **$5/month** with
a $5 minimum — that is the one thing in this document that would break the
$0 rule, and it is listed here so nobody discovers it by accident.

---

## Deploying the CLI

The CLI is published to npm, which is free and needs no account to install:

```bash
npm publish
```

`package.json` already declares the bin entry:

```json
"bin": { "liqproof": "./dist/cli.js" }
```

Before publishing, run:

```bash
npm run build
node dist/cli.js verify
```

`verify` asserts the two project invariants: no transaction-signing path
anywhere under `src/`, and no runtime npm dependency.

---

## Static artefacts (also free)

The offline dashboard and the CSV dataset are plain files:

```bash
node dist/cli.js export --out=out
```

Publish `out/` with GitHub Pages (Settings → Pages → deploy from a branch).
The dashboard is self-contained — no CDN, no external CSS or fonts — so it
works offline, from a `file://` URL, on a phone.

---

## Rolling back

```bash
npx wrangler deployments list --config deploy/wrangler.toml
npx wrangler rollback --config deploy/wrangler.toml
```

There is no database to migrate and no state to reconcile: the Worker is
stateless apart from two KV namespaces whose contents are caches.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `503 payment_recipient_not_configured` | `PAY_TO` is unset or not a base58 address | `npx wrangler secret put PAY_TO` |
| `1101 CPU time limit exceeded` | Cold receipt on the free plan | Lower `X402_MAX_TX`; attach `LIQPROOF_RECEIPTS`; retry |
| `502 receipt_unavailable` | The free public RPC is rate limited | Retry in a few seconds; the receipt is not cached when the build fails, so nothing is lost |
| `402` on the first request | The client is over its daily allowance | Check `x-liqproof-free-tier` response header |
| Facilitator unreachable | The free facilitator is down | Wait, or set `X402_FACILITATOR` to `https://x402.dexter.cash` |
| `node:sqlite` error at deploy time | Something in the worker graph imports `src/store.ts` | `src/store.ts` loads `node:sqlite` lazily through `createRequire`, and the hosted path never asks for it. Check that nothing new imports `src/store.ts` at module scope. |
| A receipt says `origin: published-dataset` | The free RPC endpoints were closed (measured: five calls a minute) | This is the intended fallback. The receipt carries the published measurement and says so in `provenance.limitations`. For a live read, run the npm CLI. |
| `503 receipt_timed_out` | An upstream source did not answer inside the build deadline | The deadline is 12 s (4 s when a published measurement is available). Retry. |

---

## See also

- [`docs/x402-pricing.md`](../docs/x402-pricing.md) — what is charged, and why.
- [`docs/mcp-registry.md`](../docs/mcp-registry.md) — publishing to the MCP Registry.
- [`src/published.ts`](../src/published.ts) — the published measurement, and why it is the honest fallback on the hosted server.
