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
| **Chain data** | `api.mainnet-beta.solana.com` + Tatum anonymous — free |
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

- the free tier still works (25 receipts/day per client);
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
| `LIQPROOF_USAGE` | The daily free-tier counters. Without it they live in isolate memory, so a long-lived isolate can hand out a few extra free receipts. |
| `LIQPROOF_RECEIPTS` | Built receipts, for five minutes. This is the important one: a repeat request becomes a KV read instead of a rebuild, which is what keeps the Worker inside the free plan's 10 ms CPU limit. |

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

After 25 receipts the endpoint starts answering `402`:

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
| `X402_FACILITATOR` | var | `https://dexter.cash/facilitator` | Facilitator base URL, tried first. Free, keyless. |
| `X402_PRICE_USD` | var | `0.25` | Price of one receipt, in US dollars. |
| `X402_FREE_TIER` | var | `25` | Free receipts per client per UTC day. |
| `X402_NETWORK` | var | `solana` | `solana` or `solana-devnet`. |
| `X402_API_KEY` | secret | *(none)* | Optional facilitator API key (Coinbase CDP). Free tier, but needs an account. |
| `X402_MAX_TX` | var | `120` | How many transactions the liquidity curve may scan. |
| `LIQPROOF_USAGE` | KV binding | *(none)* | Daily free-tier counters. |
| `LIQPROOF_RECEIPTS` | KV binding | *(none)* | Built receipts, five-minute TTL. |
| `ALLOWED_ORIGINS` | var | *(none)* | Comma-separated `Origin` allow-list for the MCP endpoint (once it exists). |

```bash
npx wrangler secret put X402_API_KEY --config deploy/wrangler.toml
```

---

## The free plan's limits, honestly

| Limit | Free plan | What it means here |
|---|---|---|
| Requests / day | 100,000 | Plenty. The 25/day free tier per client means 100,000 requests is ~4,000 distinct clients/day. |
| CPU / invocation | **10 ms** | **This is the binding constraint.** |
| KV reads / day | 100,000 | One per receipt request. Fine. |
| KV writes / day | 1,000 | One per *newly built* receipt. Fine — that is the point of the cache. |
| KV storage | 1 GB | Receipts are ~10–50 KB. Thousands fit. |
| Cron triggers | 5 | Not used. |
| Workers Logs | 3 days, 200,000 events/day | `observability.enabled = true` in `wrangler.toml`. |

### Why the CPU limit matters

Building a receipt from the chain is not cheap: base58-decoding account
data, hashing metadata PDAs, doing BigInt elliptic-curve arithmetic, and
reconstructing a liquidity curve over up to 120 transactions. On the free
plan that can exceed 10 ms of CPU.

Three things keep the Worker inside the limit:

1. **`LIQPROOF_RECEIPTS`** — a repeat request is a KV read, not a rebuild.
   This is the single most important setting.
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
| `node:sqlite` error at deploy time | Something in the worker graph imports `src/store.ts` | `src/worker.ts` must not import `src/mcp.ts` until `docs/OPEN-REQUESTS.md` §1.3 is applied |

---

## See also

- [`docs/x402-pricing.md`](../docs/x402-pricing.md) — what is charged, and why.
- [`docs/mcp-registry.md`](../docs/mcp-registry.md) — publishing to the MCP Registry.
- [`docs/OPEN-REQUESTS.md`](../docs/OPEN-REQUESTS.md) — the MCP-over-HTTP transport that is still missing.
