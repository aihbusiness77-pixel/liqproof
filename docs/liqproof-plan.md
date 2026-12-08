# LIQPROOF - Master Product Plan

> **Project:** LIQPROOF - *on-chain liquidity receipts*
> **Tagline:** "The chain doesn't lie. We keep receipts."
> **Budget:** $0.00 - hard, non-negotiable, architecturally enforced (read-only; no `sendTransaction` path exists in the codebase).
> **Date:** 2026-12-04 (revised 2026-12-06)
> **Status:** Engine complete and published. Distribution in progress.

---

## 1. The decision - why LIQPROOF and not something else

| Option | Verdict |
|---|---|
| A general-purpose rug radar | No. Public radars are free but shallow: one of them reports "Rug-checked: 0" across hundreds of thousands of tokens and keeps no history. |
| A conventional data API | No. The paid tier starts at $29/month and goes to $2,050. The market is saturated. |
| Another "this is a scam" score | No. Free and trivially available, and scores are unfalsifiable - nobody can check a score without trusting the scorer. |
| **LIQPROOF** | **Yes. The artifact (the receipt) does not exist anywhere else, and the moat is timestamped on-chain evidence.** |

**The real asset:** a signed, on-chain proof (tx signature + slot + timestamp) that the advertised liquidity was never there, and exactly **when** it left. That is not a score - it is a **receipt**.

**The hook (one line):**
```
CoinGecko says $136,094,916.  The chain says $21.45.  Here's the receipt.
```

---

## 2. Architecture - 3 source layers, zero paid dependencies

```
+-- MINE --------------------+   +-- TRUTH -------------------+   +-- PROVE ----------------+
| CoinGecko/GeckoTerminal    |   | Solana RPC (free tier)    |   | Receipt JSON             |
|   new_pools                |   |   getAccountInfo          |   |   reported vs real       |
|   token/pools              |   |   getTokenAccountBalances |   |   coverage ratio         |
|   pool OHLCV               |   |   getSignaturesForAddress |   |   timeline[]             |
|   SOL/USD price            |   |   getTransaction          |   |   drain event            |
|   -> "what they claim"     |   |   -> "what is actually   |   |   evidence[]             |
|                            |   |      there"               |   |     (tx links)          |
| DexScreener                |   |                           |   | SVG card (share)         |
|   reported liquidity       |   | Jupiter quote             |   | HTML page (GitHub Pages) |
|   pair/venue map           |   |   -> impact oracle        |   | CSV dataset              |
|                            |   |   -> routePlan ammKeys    |   |                          |
+----------------------------+   +---------------------------+   +--------------------------+
                                          |
                                  +---------+---------+
                                  |     node:sqlite   |  <- zero native deps
                                  |  tokens  pools    |
                                  |  snapshots        |
                                  |  receipts         |
                                  |  events           |
                                  +-------------------+
```

**Zero-cost guarantees (measured, not assumed):**
- Solana RPC: `api.mainnet-beta.solana.com` -> `tier=free`, `method-limit=150`/10s, `rps=250`, `endpoint-limit=unlimited`; **batch of 20 = 270ms**; **omit `commitment`** (else 413); **`getProgramAccounts` = 375MB - banned**
- Second endpoint for rotation: `solana-rpc.publicnode.com` (batch 20 = 318ms)
- CoinGecko/GeckoTerminal v2 -> **200 OK, no key needed** (`api.geckoterminal.com/api/v2/...`); `api.coingecko.com/api/v3/networks/...` = 404, the on-chain path needs a key -> use GeckoTerminal v2 (it *is* CoinGecko's on-chain data) plus the free Analyst plan from the hackathon
- DexScreener `/tokens/v1/solana/{30}` -> no key
- Jupiter `lite-api.jup.ag/swap/v1/quote` -> keyless public quote endpoint
- `node:sqlite` is built into Node 22 (no better-sqlite3 native build risk on Windows)

---

## 3. The product - what we actually ship

### 3.1 The receipt (the core artifact)
```json
{
  "version": "1.0",
  "mint": "BTNia...",
  "verdict": "FAKE_LIQUIDITY",
  "claimed": { "liquidity_usd": 136094916, "source": "geckoterminal" },
  "real":     { "deposited_usd": 21.45, "quote_side": "USDC" },
  "coverage": 0.000000197,
  "timeline": [
    { "t":"2026-10-10T02:59:46Z", "slot":455085566, "signature":"43jx...",
      "real_usd":21.45, "delta_usd":-22997.65, "withdrawer":"7nGe...",
      "kind":"LIQUIDITY_REMOVED" }
  ],
  "flags": ["STALE_CLAIM_AFTER_DRAIN", "SELF_DENOMINATED"],
  "evidence": [ { "kind":"tx", "url":"https://solscan.io/tx/..." } ]
}
```

### 3.2 The survival study (the data story -> the hackathon prize + dataset licensing)
> "Launchpad survival study: follow every token from launch, show how many still have **real** liquidity after 7 and 30 days, by launchpad."

Live dashboard + downloadable dataset. This is the Analytics track brief, answered **on-chain** instead of from claimed numbers.

### 3.3 The delivery surfaces (no server, no hosting bill)

<!-- liqproof:constants: the costs are the running costs of each surface, not measurements; they do not move -->
| Surface | Cost | Why |
|---|---|---|
| `npx liqproof receipt <mint>` - CLI | $0 | proves the product runs |
| MCP server (stdio) - tools: `verify_token`, `liquidity_timeline`, `find_fake_liquidity`, `survival_stats` | $0 | Claude Code / Cursor run it locally |
| GitHub Pages dashboard + dataset (CSV/JSON) | $0 | static, zero infra |
| x402 endpoint + Zero.xyz listing + MCP Registry | $0 | price per call in USDC, free facilitator |
| Cloudflare Workers (optional, for the public endpoint) | $0 | free tier, one command |

**No-hosted-app philosophy.** The customer runs it. That makes the cost **always** $0, not "free until it grows".

---

## 4. The build schedule

### Week 1 (4-8 December) - CORE ENGINE  [DONE]
| Day | Task | Verifiable output |
|---|---|---|
| **D0** | scaffold + `RpcPool` (batch 20, rotation, backoff, rate governor 150/10s) + base58 | `getSlot` x20 in <400ms |
| **D1** | `VaultReader`: account -> vaults -> real balances (getTokenAccountsByOwner first, scan fallback) | real USDC balance for 3 pools |
| **D2** | `sources.ts`: GeckoTerminal v2 + DexScreener + Jupiter quote + SOL price (keyless) | claimed vs real for BAT#1 |
| **D3** | `curve.ts`: signature pagination + batched getTransaction -> pre/postTokenBalances deltas -> timeline | drain event with timestamp |
| **D4** | `receipt.ts` (JSON + markdown + SVG card + HTML page) + `store.ts` (node:sqlite) + `cli.ts` | `liqproof receipt <mint>` prints in full |

**D4 gate:** must print `BAT#1 -> reported $136,094,916 / real $21.45 / drain @ timestamp`. **Passed.**

### Week 2 (9-12 December) - MINE + PROVE  [DONE]
| Day | Task | State |
|---|---|---|
| **D5** | `miner.ts`: poll `new_pools` -> receipt -> DB (batch + dedupe) | done |
| **D6** | `backfill`: token -> survival rates 7d/30d per launchpad -> CSV | done (4,950 mints scanned, 191 name collisions, 119 confirmed) |
| **D7** | **MCP server** (stdio): `verify_token` / `liquidity_timeline` / `find_fake_liquidity` / `survival_stats` | done |
| **D8** | **dashboard** (static, GitHub Pages) + dataset + README + 3-min demo script | done (66 audited tokens published, demo video rendered) |

### Week 3 (13-15 December) - SUBMIT
| Day | Task | State |
|---|---|---|
| **D9 (6 Dec)** | **Canonical-protection fix shipped**: the accusation gate now covers every accusatory verdict, the store guards every writer, and CI re-derives the canonical answer for every published row | **done** |
| **D10 (7 Dec)** | Superteam registration + claim the **free CoinGecko Analyst API plan** + submission prepared | pending (needs the account) |
| **D11 (15 Dec)** | **SUBMIT** - Analytics track (dashboard + dataset) **and** AI Agents track (MCP agent) | pending (needs the account and the form) |

### Week 4 (16-22 December) - RESULTS + MONETIZE
| Day | Task |
|---|---|
| **D12-16** | x402 endpoint live + Zero.xyz listing + MCP Registry publish + B2B outreach |
| **D17 (22 Dec)** | **Hackathon results** |
| **D18+** | dataset v2, B2B proposal, security-program submissions, foundation grant application |

---

## 5. Risks (stated honestly, with the mitigation)

<!-- liqproof:constants: the likelihoods are the author's own estimates, not measurements -->
| Risk | Likelihood | Severity | Mitigation |
|---|---|---|---|
| The hackathon prize is not guaranteed | 70% | Medium | Five parallel cash channels |
| A data provider rebuilds the receipt API | 40% | High | The moat is the **historical backfill** + tx-level evidence that is not cheaply reproducible retroactively + distribution and brand |
| `getTransaction` on old transactions returns null (non-archive node) | 60% | Medium | Tested on D3; fallback is GeckoTerminal OHLCV as a secondary source + "verified up to slot X" |
| Rate limits on the public RPC | 30% | Low | Rate governor + endpoint rotation + batching + backoff + cache |
| CoinGecko/GeckoTerminal changes the API | 25% | Medium | Adapter layer + DexScreener as a fallback |
| The product gets copied | 60% | Low | The code is easy to copy; the **dataset + evidence links + distribution** are what copy slowly |
| Reporting a rug creates legal exposure | 15% | High | Descriptive language ("on-chain measurement indicates..."), disclaimers, evidence links, and private responsible disclosure **before** anything public |
| We lose the hackathon and end up without cash | 25% | Low | Bounties + security reports + B2B cover the gap |

---

## 6. Acceptance criteria (definition of done)

**D4 gate:**
```bash
liqproof receipt BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp
# -> reported_liquidity_usd : 136094916
# -> real_liquidity_usd      : 21.45
# -> coverage                : 0.000000197
# -> drain_event             : { at, slot, signature, loss_pct }
# -> evidence                : [solscan links]
```

**Every criterion:**
1. `liqproof receipt <mint>` -> verdict + numbers + timeline + evidence, under 10s
2. 0 false positives on the bluechip set (BONK, JUP, PYTH, JTO, baton) - claimed ~= real
3. 4/4 traps caught in the labelled harness
4. CLMM / DLMM / bonding-curve pools supported (the category public radars skip)
5. `liqproof scan` -> fills the DB with N receipts
6. `liqproof export` -> dataset CSV + self-contained HTML dashboard
7. MCP server running: `verify_token` / `liquidity_timeline` / `survival_stats`
8. static dashboard on GitHub Pages
9. dataset CSV/JSON public
10. README carries the 3-minute story + demo script
11. **zero requests that mutate chain state - `grep sendTransaction` = 0**
12. **a canonical token can never carry an accusatory verdict** - enforced in the engine, at store time, and asserted in CI

---

## 7. Naming and brand

**Project:** `LIQPROOF`
**Artifact:** "the receipt" - every rug gets a receipt
**Line:** *"You bought at 14:22:59. It was gone at 14:23:07."*
**Domains/handles:** `@liqproof` (X) - `liqproof.xyz` (if available) - repo `liqproof`
**Why it trends:** the artifact is **shareable** - every rug is a post, a post is traffic, traffic is dataset, dataset is moat. We own the *genre* "the receipt".

---

## 8. Stack (final decision)

| Layer | Choice | Why |
|---|---|---|
| Language | **TypeScript** | x402, the MCP wire format, Workers and every SDK we might use are TS-first. The I/O is read-only and there is no bot loop. Rust is reserved for a future arb engine. |
| Runtime | Node 22 | `node:sqlite` built in |
| DB | **node:sqlite** | zero native deps (Windows build risk = 0) |
| Storage of truth | Solana RPC (free tier) | read-only = $0 |
| Market data | GeckoTerminal v2 + DexScreener + Jupiter quote | all keyless |
| Deploy | GitHub Pages + npm + (optional) Cloudflare Workers | $0 |
| Payments | x402 (USDC) + Coinbase CDP / Dexter facilitator | first 1,000 calls/month free |
| Agent surface | MCP server (stdio) + MCP Registry | free distribution |

---

## 9. Execution status

- [x] Plan written and adopted
- [x] Clean project directory, single repo, public GitHub history
- [x] D0-D4: engine, receipts, store, CLI (12 commands)
- [x] D5-D8: miner, backfill, MCP server, dashboard, dataset, README
- [x] Canonical protection in three independent places (engine gate, store guard, CI assertion)
- [x] MIT licence, npm allowlist, `mcpName`, `server.json`
- [x] Evidence regenerated from the chain (no hand-typed numbers)
- [ ] npm publish (needs a granular token)
- [ ] Hackathon submission (needs the demo video + the Superteam account)
- [ ] x402 Worker live (needs a Cloudflare account)
- [ ] MCP Registry publish (must follow the npm publish)
