# Long Tail Hackathon - Submission Packet

Everything the submission form asks for, written once, in English, ready to
copy. Every number here is measured by the engine and reproducible from the
repository. Nothing is typed by hand.

**Deadline:** 15 December 2026, 23:59 UTC. **Results:** 22 December 2026.
**Submission:** https://earn.superteam.fun/ (Superteam Earn) + the CoinGecko API role.

---

## 1. Project identity

| Field | Value |
|---|---|
| Project name | **LIQPROOF** |
| One-liner | **On-chain liquidity receipts: every liquidity claim is checked against the chain, and the evidence ships with the verdict.** |
| Tagline | "The chain doesn't lie. We keep receipts." |
| Repo | https://github.com/aihbusiness77-pixel/liqproof |
| Live dashboard | https://aihbusiness77-pixel.github.io/liqproof/ |
| npm package | `liqproof` (publishing) |
| Demo video | https://github.com/aihbusiness77-pixel/liqproof/releases/download/v0.1.0/liqproof-demo.mp4 (2:56, with narration) |
| Submitter | **Ahmed Ibrahim Hassan** |
| Contact | aih.business77@gmail.com |
| X handle | _liqproof (to be confirmed before submitting) |
| Budget | $0. The whole product runs on free public endpoints. No paid API, no gas, no server. |

---

## 2. Track

**Primary: Analytics.**
**Secondary: AI Agents.**

- **Analytics** - the dataset, the dashboard and the survival study: what
  fraction of advertised liquidity is actually deposited, measured on-chain
  across a 9,053-mint universe, published as CSV and as a self-contained
  dashboard.
- **AI Agents** - the same engine as an MCP server. Four read-only tools
  (`verify_token`, `liquidity_timeline`, `find_fake_liquidity`,
  `survival_stats`), JSON-RPC over stdio, zero dependencies, so any MCP
  client gets the same receipt a human would.

Both entries point at the same repository and the same demo video. If the form
allows only one track, submit **Analytics** - the dataset is the stronger
artifact - and mention the MCP server inside the description.

---

## 3. Description (paste-ready)

> LIQPROOF turns market liquidity claims into on-chain receipts.
>
> Every token listing shows a liquidity number. LIQPROOF reads the same pool
> directly from Solana mainnet - the quote vault's token balances, the pool's
> creation transaction, every deposit and withdrawal - and publishes a
> **receipt**: what the market claimed, what is actually deposited, the
> deposit coverage, the reconstructed liquidity timeline, the transaction that
> took the money, and links to every piece of evidence.
>
> The headline: across the 16 impersonator mints LIQPROOF has verified on
> chain, the aggregators publish **$35,798,963,104** of liquidity and the pool
> vaults hold **$165.77**. One pool advertised **$1.91 billion** while its
> vault held **$0.000001**, drained in a single transaction 27 minutes after
> the pool was created.
>
> What makes it different: LIQPROOF is not a score, it is evidence. A score
> cannot be checked; a receipt can - every number links to a transaction. And
> it is not a scanner that flags everything: a labelled harness catches 4 out
> of 4 traps with **0 false positives on 12 clean cases**, and a canonical
> token can never be accused - enforced in the engine, at store time, and
> asserted in CI on every published row.
>
> Everything is read-only and free: no signing, no gas, no paid API, no
> server. The CLI, the dashboard and the MCP server all run locally or as
> static files.

### Shorter version (if the field is small)

> LIQPROOF issues on-chain liquidity receipts: it reads a Solana pool's vault
> balances and transaction history directly from mainnet and publishes what
> the market claimed against what is actually deposited, with the drain
> transaction and the evidence links attached. 16 verified impersonators
> advertise $35.8 billion and hold $165.77. Read-only, zero cost, zero
> dependencies. A labelled harness shows 4/4 traps caught and 0/12 false
> positives, and CI blocks any accusation against a real token.

---

## 4. How the CoinGecko API is used

> LIQPROOF is a cross-examination of CoinGecko and GeckoTerminal data. The
> market publishes a liquidity claim; LIQPROOF reads the same pool on-chain
> and publishes a receipt that says whether the claim is true. The CoinGecko
> data is the **accusation being tested**, not decoration.
>
> | CoinGecko product | Endpoint | Use |
> |---|---|---|
> | GeckoTerminal v2 | `/networks/solana/tokens/{mint}/pools` | the claim side of every receipt: `reserve_in_usd`, token price, pool address, DEX, creation time |
> | GeckoTerminal v2 | `/networks/solana/pools`, `/trending_pools`, `/new_pools` | the discovery feeds the scanner mines |
> | CoinGecko `/coins/list?include_platform=true` | the platform map | the canonical index: which mint is the real one for a name (7,000+ mints). This is what makes a false accusation impossible |
> | CoinGecko `/coins/markets` | the Solana market cap list | the universe `scan --feed=universe` sweeps, ranked by suspicion |
> | CoinGecko `/simple/price` | SOL/USD and token/USD spot | the USD valuation of vault balances read on-chain, so coverage and divergence have a price |
>
> The keyless public endpoints are enough. `COINGECKO_API_KEY` is optional and
> only moves the calls to the Pro host.

---

## 5. How Solana is used

> Solana is not a payment rail in LIQPROOF. It is the **source of truth**.
>
> | Solana element | Use |
> |---|---|
> | SPL token vaults | the pool vault balance is read directly from the chain - the "real" side of every receipt, against the aggregator's "claimed" side |
> | Transaction history | `getSignaturesForAddress` + `getTransaction` reconstruct every deposit and withdrawal, so the drain event has a timestamp, a slot and a signature |
> | Metaplex metadata accounts | the token's own on-chain name and symbol, read from its PDA - the one identity statement that cannot be edited without touching the chain |
> | Mint accounts | supply and decimals, read from the mint account itself |
> | `node:sqlite` (Node 22, built in) | the local store of receipts, snapshots and events - zero native dependencies |
>
> Solana is also the deployment target for the x402 paid endpoint: the
> receiving address is a Solana address and the facilitator settles in USDC on
> Solana mainnet.

---

## 6. What was built

| Piece | State |
|---|---|
| Receipt engine (claimed vs deposited, coverage, self-denominated liquidity, price impact, canonical resolution, timeline, flags, evidence links) | done, 19 TypeScript source files |
| CLI, 12 commands | done (`receipt`, `timeline`, `scan`, `export`, `survival`, `mcp`, `serve`, `x402`, `verify`, `wallet`, `doctor`, `x402 --selftest`) |
| Store (`node:sqlite`) | done |
| Falsifiability harness | done - 4 traps caught, 0/12 false positives, 12 clean passed, 12 real projects protected |
| Canonical-protection guard (engine gate + store guard + CI assertion) | done, shipped |
| MCP server (stdio, 4 tools) | done |
| Dataset | 66 audited tokens published as CSV |
| Dashboard (self-contained HTML, GitHub Pages) | done, live |
| Bug reports against aggregator APIs | 3 published, with machine-readable evidence bundles |
| Demo video | 2:56, rendered from real captured CLI output |

---

## 7. The evidence (paste-ready numbers)

**The 16 verified impersonators:**

| | |
|---|---|
| Advertised by aggregators | **$35,798,963,104** |
| Actually deposited in the pool vaults | **$165.77** |
| Overstatement | **215,950,297x** |
| Verdicts | **16/16 FAKE_LIQUIDITY** |

**The cleanest single reproduction:**

| | |
|---|---|
| Pool | `CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f` (Raydium CLMM) |
| Created | 2026-12-04 08:58:05 UTC |
| Drain transaction | `4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj` |
| Drained at | 2026-12-04 09:25:29 UTC - **27.4 minutes** later |
| GeckoTerminal says | ~$1.91 billion |
| DexScreener says (same pool) | $0.19 |
| The chain says | **$0.000001 USDT** |

**The sweep:**

| Stage | Count |
|---|---|
| Universe (CoinGecko platform map + DexScreener) | 9,053 mints |
| With readable on-chain metadata | 4,950 |
| Creator clusters | 212 |
| Name collisions | 191 |
| Confirmed impersonations after the filters | **119** |
| Ticker-only observations (never called fraud) | 72 |
| Top 16 re-verified on-chain | **16/16 FAKE_LIQUIDITY** |

---

## 8. Pre-submission checklist

- [x] Public GitHub repository - https://github.com/aihbusiness77-pixel/liqproof
- [x] Demo video under 3 minutes - `demo/liqproof-demo.mp4`, 2:56
- [x] README with the full story, the harness table and the demo script
- [x] CoinGecko API role documented (section 4)
- [x] Solana usage documented (section 5)
- [x] English only, no mojibake, CI green
- [x] Canonical-protection guard shipped and asserted in CI
- [x] Public dashboard live on GitHub Pages
- [ ] Upload the video to a public host (YouTube unlisted, or a GitHub release
      asset) and paste the URL - **needs the account**
- [ ] Superteam Earn account - **needs the account**
- [ ] X handle confirmed in the submission
- [ ] npm package published, then the npm link added to the submission
      (it makes the entry installable in one command: `npx -y liqproof`)
- [ ] Register for the free CoinGecko Analyst API plan and mention it

---

## 9. The 3-minute demo, scene by scene

The rendered video is built from **real captured CLI output**, not a mock-up.
The storyboard is `demo/storyboard.json`; the captured output is in
`demo/raw/`; the renderer is `demo/render.py`.

| # | Scene | What the judge sees |
|---|---|---|
| 1 | Title card | LIQPROOF, the promise, read-only and zero cost |
| 2 | The trap | `liqproof receipt ENGkoidj...` - a pool advertising $1.68B holding $9.93e-7, with the drain signature attached |
| 3 | The timeline | `liqproof timeline BTNiaZb6...` - the drain rebuilt from transaction metadata: timestamp, slot, delta, signature |
| 4 | Control: JUP | the real Jupiter token comes back CONSISTENT |
| 5 | Control: CHZ | the canonical Chiliz mint comes back UNBACKED_LIQUIDITY - a finding about the pool, never an accusation |
| 6 | The sweep | `liqproof scan --feed=universe` mines the whole Solana market, no curated list, no paywall |
| 7 | The artefacts | `liqproof export` writes the dataset and the dashboard; `liqproof verify` asserts read-only and zero cost |
| 8 | The safety net | the CI assertion re-checks every accusatory row against the canonical index and fails the build |
| 9 | The agent surface | `liqproof mcp` - one JSON-RPC call, four tools, the same receipt |
| 10 | Close | "Prove it, do not trust it." + the install line |
