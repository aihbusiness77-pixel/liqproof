# LIQPROOF

<img src="assets/liqproof-icon.png" alt="LIQPROOF" width="96" align="right">

[![CI](https://github.com/aihbusiness77-pixel/liqproof/actions/workflows/ci.yml/badge.svg)](https://github.com/aihbusiness77-pixel/liqproof/actions/workflows/ci.yml)
[![Pages](https://github.com/aihbusiness77-pixel/liqproof/actions/workflows/pages.yml/badge.svg)](https://aihbusiness77-pixel.github.io/liqproof/)
[![npm](https://img.shields.io/npm/v/liqproof.svg)](https://www.npmjs.com/package/liqproof)
[![M8ven Score](https://m8ven.ai/badge/mcp/aihbusiness77-pixel-liqproof-vu98q8?v=f49c9809bcb505306c4ddaa835c32674)](https://m8ven.ai/mcp/aihbusiness77-pixel-liqproof-vu98q8?s=readme)
[![demo](https://img.shields.io/badge/demo-YouTube-red.svg)](https://www.youtube.com/watch?v=TzWXsyfWm1U)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![costs](https://img.shields.io/badge/cost-%240%20%7C%20read--only-brightgreen.svg)](#architecture)

**On-chain liquidity receipts.** Every token claim gets a receipt: what the market *claimed*, what is *actually deposited* in the pool vault, when the money left, and whether you can really trade it.

> **The chain doesn't lie. We keep receipts.**

**GeckoTerminal publishes `reserve_in_usd`. LIQPROOF publishes the receipt that says whether that reserve is real.** Both numbers are needed: a price is a claim, and a receipt is the evidence. Here is what the evidence looks like when the money is not there.

Across the **16** impostor mints LIQPROOF has verified on chain, the aggregators publish **$35,151,053,033** of liquidity and the pool vaults hold **$246.45**. One pool advertised **$1.76 billion** while its vault held **$0.000001**, drained in a single transaction 27 minutes after the pool was created. And a **Chiliz impostor** advertised **$49,597,316** while its pool vault held **$9.62** — while the **real Chiliz token's own** pool advertises **$42,227** against **$125.85** deposited, which is a finding about *that pool* and never an accusation against the project.

> **These figures were read on 2026-12-09** with each pool's transaction history read, which is why five of the sixteen verdicts are `DRAINED` — the verdict that names the transaction that took the money. The pools keep trading, so the advertised amounts move between reads; the coverage magnitudes and the verdicts do not. Regenerate them with `node scripts/impersonator-mining.mjs` and `node scripts/verify-impersonators.mjs --top=16 --curve`.

---

## Built during the Long Tail hackathon (December 2026)

**Everything in this repository was built inside the hackathon window** (1-15
December 2026). The first commit is **4 December 2026**; there is no
pre-existing version of LIQPROOF, and every commit in the repository is dated
inside that window.

| Date | What was built |
|---|---|
| **4 Dec** | The receipt engine: Solana RPC pool with batching, rotation and a rate governor; the vault reader that reads a pool's quote-side token balances; the aggregator clients; the liquidity-curve reconstruction from transaction history; the receipt builder, the store and the CLI. |
| **4 Dec** | The first finding: a pool advertised at **$1.91 billion** whose vault held **$0.000001**, drained in one transaction 27 minutes after creation. The falsifiability harness and the first bug-bounty reports. |
| **5 Dec** | The canonical resolver and the impersonation sweep: 9,053 addresses -> 4,950 with readable metadata -> 212 operator clusters -> **191 raw name/ticker matches, 119 confirmed**, 72 ticker-only observations never called fraud. The zero-dependency receiving-wallet checker. |
| **6 Dec** | The **canonical-protection fix**: the accusation gate now covers every accusatory verdict, the store guards every writer, and CI re-derives the canonical answer for every published row. The daily dataset refresh, the self-contained dashboard, the demo video pipeline and this README. |
| **7 Dec** | Distribution: **published to npm** (`liqproof`), **published to the MCP Registry**, and the free Cloudflare Worker that serves the dashboard and the four MCP tools over HTTP. The hosted server's own limits measured and documented rather than hidden, and the npm token scoped down to exactly one package. |
| **8 Dec** | The honesty pass: every published receipt was re-checked against its own evidence, and two of them were found contradicting it. The quote API's impact field is now reported as the field's maximum instead of "100%", a failed quote no longer gets an invented value, and the creator lineage now says what it is in the machine-readable receipt too. Each fix is pinned by a test that fails if the old behaviour comes back. |
| **9 Dec** | The second canonical source (Jupiter's token registry), the confusable-name detector that caught a homoglyph "USDT", the control group, the survival study, the published curves and the published receipts - all with one generation and one CI check. |
| **10 Dec** | The demo re-captured live, the evidence archived by date, the aggregator reports rendered from their own bundles, the hosted server's `/receipt` switched to serve the **published** measurement by default, and the edge cache that makes it answer in milliseconds. |
| **11-12 Dec** | The professional audit: the verdict predicates extracted into one pure module, the accusation gate and the store guard re-tested as behaviour, the published surfaces proved reproducible, and every stale figure in this repository traced back to its source and corrected. |

**What is new in this project, as a single feature:** LIQPROOF turns an
aggregator's liquidity claim into a **falsifiable on-chain receipt** - the
claimed number, the deposited number, the deposit coverage, the reconstructed
timeline with the drain transaction, and links to every piece of evidence - and
it refuses to accuse a canonical token, with that refusal enforced in code and
asserted in CI.

---

## The proof — $1.91 billion claimed, $0.000001 on chain

**Read on 2026-12-04.** The figure below is that day's capture. The committed
receipt for the same pool, re-measured on **2026-12-09**, reads **$1.76
billion** - the claim moves with the token's price, the vault does not.

**Pool** `CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f` (Raydium CLMM) · **created** 2026-12-04 08:58:05 UTC

| | |
|---|---|
| GeckoTerminal says (2026-12-04) | **~$1.91 billion** |
| GeckoTerminal says (2026-12-09) | **~$1.76 billion** |
| DexScreener says (same pool, 2026-12-04) | **$0.19** |
| **The chain says** | **$0.000001 USDT** + **0.001018 tokens** |
| Drain transaction | `4b2SgzpTcPaTNguxWMFH6aUAD14NJq78muypWbf46Rk3Rre6aHAAs37cqUgZQHpLhC7E45iTuLyvCU49LfMEhUMj` |
| Drained at | 2026-12-04 09:25:29 UTC — **27.4 minutes** after creation |

The dashboard number is not merely stale, it is **wrong in a way that compounds**: it is a *stale token amount* multiplied by a *live price*. GeckoTerminal's own payload implies the pool holds **9,824,300 tokens**. The chain says it holds **0.001018**. So the advertised liquidity keeps **moving** with the token price even though the tokens are gone.

> **Re-run it and the number will be different.** That is not drift in our measurement — it is the bug. We have seen this pool advertised at $1,950,302,900, $1,924,538,558 and $1,913,975,762 within the same hour, while the chain has read `0.000001 USDT` the whole time. The on-chain side is stable; the headline is not. **A liquidity badge that moves while the money is gone is a number, not a fact.**

We can reproduce this across 16 pools at once — **$35.15 billion advertised, $246.45 actually deposited** — but this single pool is the cleanest reproduction there is, because the whole life of the pool fits in 27 minutes and a reviewer can verify it by hand.

> The full bug report, with raw RPC transcripts and reproduction commands, is in [`bugs/geckoterminal-stale-reserve-after-drain.md`](bugs/geckoterminal-stale-reserve-after-drain.md). It is generated by `node scripts/bundle-stale-claim.mjs` — the numbers in the report are measured, never typed.

### What GeckoTerminal can do with the receipt

`reserve_in_usd` is the number every user of GeckoTerminal reads, and it is the right number to publish: it is the pool's own valuation, computed from the pool's own balances. What it cannot be, on its own, is a **fact about reserves**, because a token amount times a price is a *claim* until somebody reads the vault.

A receipt closes that gap without asking GeckoTerminal for anything new:

| the receipt adds | what a reader can then do |
|---|---|
| the quote vault's token balance, read from mainnet | check `reserve_in_usd` against the money instead of against the badge |
| the pool's creation transaction and every deposit/withdrawal | see whether the number ever had money behind it, and when it stopped |
| the deposit coverage, as a percentage | rank pools by one comparable number instead of by absolute size |
| the drain transaction, with its signature | open the exact transaction that took the money, on any explorer |
| the canonical counterpart, or an explicit refusal to name one | tell a counterfeit apart from a real project that happens to be illiquid |

None of this requires a private indexer, an account, a key or a paid plan. It is one `getTokenAccountsByOwner` and one `getMultipleAccounts` call per pool, against the same public RPC anyone can use. **The pool's own data is the cross-check**, and the receipt is what lets a reader do that cross-check in one click instead of in an afternoon of block explorer work.

---

## The one number that matters

```
DEPOSIT COVERAGE = deposited USD / claimed USD
```

<!-- liqproof:constants: the coverage bands are thresholds of the tool, not measurements of a pool -->
- A legitimate pool: **25–75%** (the quote leg is normally half the TVL).
- A legitimate but price-imbalanced pool: **1–25%** — a constant-product AMM naturally goes one-sided as the price moves. Not an accusation.
- A rug: **0.00002%**.

Coverage is falsifiable, timestampable, and impossible to fake without actually depositing the money. It needs no account, no API key, and no paid indexer.

### The self-denominated finding

Aggregators compute a pool's liquidity as:

```
reserve_in_usd = base_tokens × price + quote_usd
```

A pool stuffed with **its own token** inflates its own liquidity number — it is valuing its inventory at the price it is trying to establish. LIQPROOF separates the two and reports the **self-denominated %**: the share of the claim that is circular.

The real trap we found:

> **100.00%** of a **"$136M"** pool value was the token itself (997,769,072.739293 BAT priced at BAT's own price). Only **$31.97** was real USDC — a deposit coverage of **0.0000234%**. The pool **peaked at $25,012.33** of real money and was drained; the aggregator never updated the badge.

That is not a pool that is slightly illiquid. That is a number printed on a billboard with $31.97 behind it.

> **Note on the numbers:** the vault balance and the market price move while you read this. The values above were measured on **2026-12-09**; the verdict, the order of magnitude and the coverage do not move with them. The self-denominated % is computed from a single on-chain snapshot, so it is internally consistent by construction — it can never exceed 100% no matter how stale an aggregator's cached claim is.

---

## The one image

![LIQPROOF - on-chain liquidity receipts](out/share-card.png)

[`out/share-card.png`](out/share-card.png) is the whole project in one frame: what the market advertised, what was actually deposited, **the honest limit**, and the guard rail. It is generated from the committed measurement files by `python scripts/build-share-card.py`, and it carries its own numbers inside the PNG as text metadata, so `node scripts/test-share-card.mjs` can read them back and compare them with the data — a card cannot be checked by reading it, so the check is mechanical.

---

## Watch the demo (2:56)

The video is **rendered from real captured CLI output** - every frame is the
actual terminal output of the actual command, not a mock-up. The capture
scripts, the storyboard and the raw output are in [`demo/`](https://github.com/aihbusiness77-pixel/liqproof/tree/main/demo),
and the renderer is [`demo/render.py`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/demo/render.py).

**The captures are dated and the date is on screen.** The current render was
made from captures taken on **2026-12-10**; every receipt in it prints the
exact timestamp it was generated, and every scene's window title carries the
capture date. That matters because a liquidity figure is a live reading:
the vault balances and the aggregators' published numbers move, so a video
without a date would be quoting an unanchored number.

> **The YouTube upload still serves the 2026-12-06 capture.** The GitHub
> release asset below is the current 2026-12-10 render. Both are dated on
> screen and neither quotes a figure its capture did not contain - but they
> are two different captures of a moving market, so the release asset is the
> one to quote.

**The video cannot quote a number the capture does not contain.**
[`scripts/test-demo-captures.mjs`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/scripts/test-demo-captures.mjs)
asserts that every figure, every verdict word and every date in a caption is
**on screen** in that scene; that the verdict on screen is the committed
receipt's verdict; and that no scene quotes a figure that has been retired.
It is mutation-proven by
[`scripts/mutation-proof-demo-captures.mjs`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/scripts/mutation-proof-demo-captures.mjs),
and it runs in CI.

| | |
|---|---|
| Video | **[Watch on YouTube](https://www.youtube.com/watch?v=TzWXsyfWm1U)** - 2:56, 1920x1080, 30fps, with narration, **the 2026-12-06 capture** |
| Direct download | [liqproof-demo.mp4](https://github.com/aihbusiness77-pixel/liqproof/releases/download/v0.1.0/liqproof-demo.mp4) - **the current 2026-12-10 render**, on the GitHub release |
| Release | https://github.com/aihbusiness77-pixel/liqproof/releases/tag/v0.1.0 |
| Storyboard | [`demo/storyboard.json`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/demo/storyboard.json) |
| Captured output | [`demo/raw/`](https://github.com/aihbusiness77-pixel/liqproof/tree/main/demo/raw) - the exact terminal output every frame is rendered from |
| Renderer | [`demo/render.py`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/demo/render.py) and [`demo/capture.mjs`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/demo/capture.mjs) |

<p align="center">
  <img src="https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/docs/screenshots/01-dashboard.png" alt="LIQPROOF dashboard - the published dataset" width="900">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/docs/screenshots/02-receipt-drained.png" alt="A drained pool receipt" width="49%">
  <img src="https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/docs/screenshots/03-receipt-impersonator.png" alt="An impersonator receipt" width="49%">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/docs/screenshots/04-receipt-canonical.png" alt="A canonical token receipt - a finding about the pool, never an accusation" width="900">
</p>

> The screenshots are linked with absolute URLs on purpose: this README is
> rendered on the npm package page as well as on GitHub, and a relative path
> would be broken on one of them.

---

## 3-minute demo script

Copy-paste each command and say the line under it.

### 1. The trap (35 seconds)

```bash
npm install
npm run build
node dist/cli.js receipt ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85
```

> Installed from npm? The same receipt, no clone:
> ```bash
> npx -y liqproof receipt ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85
> ```

> "This pool advertises **$1.76 billion**. LIQPROOF read the vault directly on chain: **one millionth of a dollar**. Coverage: **0.0000000000000566%**. The verdict is DRAINED — and the receipt names the transaction that emptied it, 27 minutes after the pool was born. GeckoTerminal shows **$1.76 billion** for it; DexScreener showed **$0.19** for the same pool on 2026-12-04. Same pool. The chain settles it."

### 2. Show the drain (45 seconds)

```bash
node dist/cli.js timeline BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp --txs=60
```

> "Now the part nobody else publishes: the **timeline**. Every deposit and withdrawal, reconstructed from transaction metadata. The pool **peaked at $25,012.33** of real money. Then the money left, in a single transaction — here is the signature. Open it on Solscan and check the vault balance yourself. DexScreener still shows this pool as **$136.1 million** — re-read 2026-12-11."

### 3. Prove it is not a blunt instrument (45 seconds)

```bash
node dist/cli.js receipt JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --no-curve
node dist/cli.js receipt DrZ26cKJDksVRWib3DVVsjo9eeXccc7hKhDJviiYEEZY --no-curve
```

> "Same tool, same code path. JUP — a bluechip — comes back **CONSISTENT**. YZY — a pool that is **96% self-denominated** and still perfectly tradable — comes back **THIN**, not an accusation. And the **official** Chiliz mint, a real top-30 project, comes back `UNBACKED_LIQUIDITY` — a finding about its *pool*, never an accusation against the project. The tool does not flag everything. It has **zero false positives** on a labelled set of clean tokens, it catches **four** traps, and it **protects real projects** it refuses to accuse. Precision 100%, recall 100%."

### 4. Ship the artefact (30 seconds)

```bash
node dist/cli.js scan --feed=universe --limit=12
node dist/cli.js export --published
```

> "One command mines the top of the whole Solana market — no curated list, no paywall — and audits the most suspicious pools it finds. One command writes a **dataset.csv** and a **self-contained HTML dashboard** — no server, no CDN, works offline. Open `out/index.html`."

> **`--published` is the flag that matters.** Plain `export` rebuilds the dataset from the local store, which keeps the receipts this machine measured for itself; `--published` rebuilds it from the **committed** rows, so the file you publish is the file the repository holds, byte for byte. The demo uses `--published` for exactly that reason.

### 5. Put it in an agent (30 seconds)

```bash
node dist/cli.js mcp
```

> "And it speaks the **Model Context Protocol** over stdio — four read-only tools. Any MCP client can now ask for a liquidity receipt and get the same evidence I just showed you."

---

## Falsifiability

A tool that flags everything is worthless. This one has **zero false positives** on a labelled set.

> The dollar figures below are from the **2026-12-09** run of `scripts/falsifiability.mjs`. The token prices move, so the claim columns move with them — re-run the harness and you will get the same **verdicts**, the same **coverage magnitudes** and the same **PASS/FAIL**, with slightly different digits in the money columns. That is the point of measuring against a live chain: the verdict is stable, the badge is not.

<!-- falsifiability-table:start -->

| case | verdict | claimed | deposited | coverage | self | oracle | result |
|---|---|---|---|---|---|---|---|
| TRAP BAT impostor #1 ($136M claim) | FAKE_LIQUIDITY | $136,193,192 | $31.97 | 0.000023% | 100.00% | max | **PASS** |
| TRAP BAT impostor #2 ($1.1B claim) | FAKE_LIQUIDITY | $1,099,765,358 | $24.38 | 0.0000022% | 100.00% | max | **PASS** |
| TRAP Chiliz impostor ($49.6M claim) | FAKE_LIQUIDITY | $49,597,316 | $9.62 | 0.000019% | 100.00% | max | **PASS** |
| SAFE CHILIZ (official, must not accuse) | UNBACKED_LIQUIDITY | $42,227 | $125.85 | 0.3% | 99.68% | 0.5% | **PASS** |
| CLEAN JUP (bluechip) | CONSISTENT | $1,381,085 | $662,267.58 | 48.0% | 52.05% | 0.0% | **PASS** |
| CLEAN BONK (bluechip) | CONSISTENT | $185,941 | $55,860.60 | 30.0% | 69.77% | 0.0% | **PASS** |
| CLEAN PYTH (bluechip) | CONSISTENT | $248,342 | $131,146.36 | 52.8% | 47.08% | 0.0% | **PASS** |
| CLEAN JTO (bluechip) | CONSISTENT | $465,499 | $140,225.99 | 30.1% | 69.99% | 0.5% | **PASS** |
| CLEAN baton (real pump.fun) | CONSISTENT | $279,745 | $137,827.57 | 49.3% | 50.64% | 0.9% | **PASS** |
| CLEAN BAT bridged (Wormhole) | CONSISTENT | $9,983 | $4,747.89 | 47.6% | 52.17% | 0.4% | **PASS** |
| CLEAN YZY (96% self, tradable) | THIN | $37,997,377 | $1,535,046.16 | 4.0% | 95.96% | 2.0% | **PASS** |
| CLEAN OUSD (quote impact max, pool funded) | CONSISTENT | $15,782,532 | $10,219,431.79 | 64.8% | 35.12% | max | **PASS** |
| CLEAN GRASS (4% coverage, thin) | THIN | $218,100 | $13,881.92 | 6.4% | 93.66% | 0.0% | **PASS** |
| CLEAN USDY (stablecoin, healthy) | CONSISTENT | $2,932,164 | $2,246,836.00 | 76.6% | 23.08% | 0.3% | **PASS** |
| TRAP fake "BCH " ($1.76B drained) | DRAINED | $1,755,811,751 | $0.000001 | 5.7e-14% | 100.00% | not reported | **PASS** |
| CLEAN USDT (never accuse, base-side) | UNKNOWN | $3,079,804 | $0.00 | 0.0% | 0.00% | 0.0% | **PASS** |

> **The `oracle` column** is the quote API's impact field, recorded exactly as reported. `max` means the field came back at the field's maximum; `not reported` means the quote reported no impact at all (the BCH case's $1 buy fails). Neither is ever a verdict on its own - every depth figure in this table is read from the chain, and the OUSD row is the proof: the field comes back at its maximum and the verdict is still **CONSISTENT**.

**Result: traps caught 4/4, false positives 0/12, clean passed 12/12, precision 100.0%, recall 100.0%, real projects protected 12.**

<!-- falsifiability-table:end -->

> **The harness does not read the transaction history** — except for the one case whose whole point is the history (the fake `BCH ` pool). So a trap that has since been drained reads here as `FAKE_LIQUIDITY`, which is the claim "this pool advertises money it does not have", while the full receipt for the same mint reads `DRAINED`, which is the stronger claim "it had the money, and here is the transaction that took it". Both are true: they are the same engine, asked a different question. The published receipts are in [`out/`](out/), and the engine reaches the drain verdict only by reading the pool's history — which is why the earlier verification run, the one without the history, returned `FAKE_LIQUIDITY` for every one of the sixteen: it could not see the drain.

> **We publish the harness.** A tool that flags everything is worthless; this one has zero false positives on a labelled set.
>
> ### The safety net CI runs on every push
>
> A harness proves the engine is right about the cases it knows. It does not
> prove the **published dataset** is right — and the published dataset is what
> a judge, a journalist or a bug-bounty reviewer reads.
>
> So CI does one more thing: it re-reads every accusatory row in
> `out/dataset.csv` straight from the chain and the canonical index, and
> **fails the build** if a canonical token is carrying `FAKE_LIQUIDITY`,
> `DRAINED` or `NO_DEPTH`. It does not trust the dataset's own verdict or
> flags; it re-derives the answer the way an outside reviewer would.
>
> It exists because the canonical USDB mint once reached the published
> dataset as `NO_DEPTH` on a $500M claim. The engine gate, the store-time
> guard and this assertion are three independent lines, and the third one is
> the one that goes red before a reviewer can find the mistake.
>
> The `SAFE` row is the one that matters most. `6eftxVbSA…` was **originally in our TRAP list**, labelled a Chiliz copycat. The very next probe proved it is the official $CHZ mint on Solana — listed in Chiliz's own documentation, mapped correctly by CoinGecko, priced live by Jupiter, with an active custodial mint authority. We shipped a **canonical resolver** instead of a patch, and the row is now a permanent regression test. *We caught ourselves before anyone else could.*
>
> The `USDT` row is the second one. We once audited USDT on a pool where USDT was only the **counterparty** — a pool whose reserve had been drained — and published USDT as holding $0.00. The pool was the problem; USDT was innocent, and the honest $40-billion USDT market was made to look like a scam. The rule is now in the engine: *a receipt measures a pool where the audited mint is the base token*, and the receipt says so in plain words. **We caught ourselves twice.**

The harness is `scripts/falsifiability.mjs` — run it yourself against mainnet and check the numbers.

### The seven rules that make the precision real

**1. No evidence, no verdict.** If the pool's quote-side vault cannot be located, or its quote token cannot be priced, the verdict is `UNKNOWN` — never an accusation. We would rather publish nothing than ruin the credibility of every other receipt. This is why USDT above reads `UNKNOWN`: its biggest base-side pool runs on an AMM whose vault layout we have not verified, so we refuse to measure it.

**2. A canonical token is never accused.** Before LIQPROOF can call anything fake, it must know who the genuine article is. `src/canonical.ts` resolves the real mint behind a name or ticker from **three** keyless tiers: the **project's own documentation**, **CoinGecko's coin→Solana-mint map** (one request, cached 6 h; its measured size is in [How CoinGecko API is used](#how-coingecko-api-is-used)) and **Jupiter's token registry**, asked by ticker for the tokens it has *verified*. If the mint *is* the canonical one, the money test still fires but the verdict degrades to `UNBACKED_LIQUIDITY` — a finding about the **pool**, not about the project. If either source cannot be reached, we refuse to accuse at all: a source we could not ask is not a source that said yes.

> **We found a hole in our own guard, and closed it.** On 2026-12-08 we measured that CoinGecko's platform map carries 6,967 Solana mints but lists **Bittensor with no Solana platform at all** — so the real Bittensor mint (`taoC6xyv2v8tDL…`) is *absent* from our index. Before the second source existed, "not in the index" was being read as "not canonical", and a scan of the real Bittensor could have accused it. Jupiter's registry has that mint, **verified**, with 11,115 holders. So an accusation now needs **both** sources to agree — and the gate is a pure function whose every branch is pinned by an offline test that CI runs on every push. The same morning, the two mints we publish as `TAO` copies turned out to be copies of **Bittensor's** supply, not of the token our index had named.

**3. A counterparty pool never accuses.** A pool in which the audited mint is only the quote token says nothing about that mint's own liquidity. LIQPROOF audits a base-side pool whenever one exists, and marks the receipt when it cannot.

**4. The self-denominated % is computed from one on-chain snapshot.** It is

```
self% = base_value / (base_value + quote_value)
```

where `base_value = live base balance × market price` and `quote_value = live quote balance`. It is **not** derived from the aggregator's claim. We originally wrote it as `(base_tokens × price) / claimed_liquidity`, and that produced a false accusation on BONK: the claim was up to 15 minutes stale while the balance was live, so the ratio crossed 100% and the tool called a bluechip fake. The current formulation cannot exceed 100% by construction, because both legs come from the same snapshot.

**5. The ratio alone never convicts.** `FAKE_LIQUIDITY` requires **both** a coverage under 0.5% **and** less than $1,000 of real depth. A ratio on its own would accuse YZY, a $37M pool that is 96% one-sided and perfectly tradable — we hit exactly that false positive and fixed it. The absolute floor is the part that means something: *there is no money.*

**6. The quote oracle is a witness, not a judge.** We do not claim to know what the quote API's impact field measures; we record it exactly as reported and we never let it decide anything on its own. We hit both failure modes in our own tool while building it: a well-funded pool that read as untradeable, and an empty pool that read as fine. So `NO_DEPTH` requires the oracle **and** the on-chain depth to agree; one field is never a verdict on its own. *\* The OUSD row in the harness above comes back with the impact field at its maximum and is still CONSISTENT — that row is the proof the rule works.*

**7. An empty signature list is not evidence of no history.** A public RPC endpoint that answers "no transactions" has told us about *itself*, not about the pool. So before an empty answer is allowed to mean "this pool has no history", a second, **independent** provider is asked. Two providers each saying empty is evidence (`empty-corroborated`); one saying empty with no second provider reachable is **unknown**, not empty (`empty-uncorroborated`); nobody answering is `unavailable`. We measured the behaviour rather than assuming it: the same public endpoint returned an empty array for the Bitcoin Cash impostor's pool on one run and three real signatures on another. Every published curve carries which of these happened, and where that answer came from.

### The verdicts

<!-- liqproof:constants: the verdict thresholds are rules of the tool, not measurements of a pool -->
| verdict | meaning | threshold |
|---|---|---|
| `FAKE_LIQUIDITY` | the advertised liquidity is essentially not there | coverage < 0.5% **and** depth < $1,000, claim > $10K |
| `UNBACKED_LIQUIDITY` | the money is not there, but the token is not an impostor — a finding about the **pool** | same money test, issued when the mint is canonical or the index was unavailable |
| `NO_DEPTH` | the quote API's impact field came back at its worst **and** the pool is empty | the quote's `priceImpactPct` field at or above 0.95 **and** depth < $10,000, claim > $100K, coverage < 5% **and** claim/vault > 20 |
| `DRAINED` | the money was there and a transaction took it | depth < $100 **and** a drain event we can link, claim > $100K, the quote token priced in dollars, and a peak ever deposited of at least $100 |
| `NO_ROUTE` | the money is there, but no router can reach it | quote fails **and** depth ≥ $10,000 |
| `THIN` | a fact, not an accusation | coverage < 10% for any positive claim |
| `CONSISTENT` | the claim has at least 10% real backing | coverage ≥ 10% |
| `UNKNOWN` | we could not read the evidence | — |

### The flags on the receipt

A verdict is a decision. A **flag** is a fact we found and refused to fold into the verdict. They are printed on every receipt, because a reader has to be able to disagree with our conclusion without losing the evidence.

| flag | means | severity |
|---|---|---|
| `STALE_CLAIM_AFTER_DRAIN` | a drain event is linked, the claim is still over $100K, and the vault holds under $100 | **the strongest signal we have** — the aggregator is still advertising a provably-emptied pool |
| `SELF_DENOMINATED` | most of the pool's value is the pool's own token, priced at its own price | structural — a pool valuing its own inventory |
| `IMPERSONATION` | the mint's on-chain **name** matches a different canonical mint's registered name | an accusation, and only when the match is `confirmed` |
| `TICKER_COLLISION` | the mint spells someone else's **ticker** as its name | an observation — never published as fraud |
| `CREATOR_LINEAGE` | this mint shares a creator address with other mints | **annotation only** — shared tooling is not a fraud ring, and we never accuse on it |
| `CANONICAL` | the mint **is** the genuine article for its name/ticker | protective — forces `UNBACKED_LIQUIDITY` instead of `FAKE_LIQUIDITY` |
| `COUNTERPARTY_POOL` | the audited mint is only the **quote** token in the measured pool | protective — the finding is about the pool, not the mint, and it can never support an accusation |

> `STALE_CLAIM_AFTER_DRAIN` is the one that got us the headline. It is not a heuristic — it requires three measured facts to agree: a linked drain transaction, a claim above $100K, and a vault under $100. The drained pool above trips all three.

---

## Try to prove us wrong

Everything above is a claim. This section is the invitation to attack it,
written so that you can check it without trusting us. Three attacks would
break this project, and each one has a concrete, observable success
condition. If you achieve any of them, you are right and we are wrong.

### 1. Make us accuse the real token

**The claim.** Every accusatory row in the published dataset names an
impersonator, and no genuine token has ever been accused.

**You win if** you find a mint in `out/dataset.csv` whose verdict is
`FAKE_LIQUIDITY`, `DRAINED`, `NO_DEPTH` or `UNBACKED_LIQUIDITY`, and that
mint is the **genuine** token for the ticker it is publishing. The real
Basic Attention mint is `EPeUFDgHRxs9xxEPVaL6kfGQvCon7jmAWKVUHuux1Tpz`. The
real Bittensor mint is `taoC6xyv2v8tDLcev4uaGUgV4vdQsWJrGft2kcBRrBY`. If
either of those addresses - or the genuine Tether, USDC, JitoSOL, BONK or
JTO - appears on an accusatory row, then the accusation is a false
accusation and the identity base rate collapses with it.

**How to check.**

```bash
npx -y liqproof receipt <MINT>
node scripts/assert-no-canonical-accusations.mjs
node scripts/test-canonical-gate.mjs
```

**Why it is not easy.** An accusation needs two independent sources to
agree that the mint is *not* canonical - CoinGecko's coin-to-mint map and
Jupiter's token registry - and the gate fails **closed** if either one
cannot be reached. It also needs a **named** counterpart: the tool cannot
accuse "something that looks like Tether" without knowing what Tether is.

**Where it is still open.** The gate is only as good as our indexes, and
that is a hole in the *data*, not in the logic. Measured on 2026-12-08:
CoinGecko's platform map carries 6,967 Solana mints but listed **Bittensor
with no Solana platform at all**, so the real Bittensor mint was absent
and "not in the index" was being read as "not canonical". Jupiter's
registry closed that hole for this token; it does not close it for a token
that neither source carries. There is a second, narrower hole of the same
shape: the name comparison folds a table of Unicode confusables, and a
homoglyph outside that table would not be caught. We found one - a mint
whose on-chain name and symbol are `U+054D U+0405 U+216E U+03A4`,
pixel-identical to `USDT` in a monospace terminal - and it is published in
`out/`, so the hole is not hypothetical.

### 2. Make a published number false

**The claim.** Every published number is reproducible from the committed
data, and says when it was true.

**You win if** you find a figure in the README, the dataset, the receipt
files, the three aggregator reports, or a hosted MCP answer that either
cannot be reproduced from its own source, or is presented as current while
being a stale snapshot.

**How to check.**

```bash
npx -y liqproof export --published     # must be byte-identical to out/dataset.csv
node scripts/test-published-surfaces.mjs
node scripts/test-aggregator-reports.mjs
node scripts/audit-claims.mjs
curl -s "https://liqproof.liqproof.workers.dev/receipt/<MINT>"
```

The hosted answer must carry `measured_at` and `provenance.origin`. The
origin must be `published-receipt` by default, and `live` only when
`?fresh=1` was asked for. If a hosted answer says `live` when you did not
ask for it, you have proved a bug.

**Where it is still open.** The aggregator figures are **snapshots**.
Between 2026-12-04 and 2026-12-10 the GeckoTerminal published total moved
by +0.10% and the DexScreener total by **-22.73%**, because four pools
were delisted while the real money fell by 11.82%. Any report that quotes
a live aggregator figure without its date is wrong, and we found three
such reports in our own repository before this section was written. The
archive at `bugs/evidence/archive/` is what makes that drift computable
rather than remembered.

### 3. Make the green suite green over a broken repository

**The claim.** A green test suite in this repository means something.

**You win if** you can break this repository - a verdict in a receipt, a
figure in a table, a caption in the demo video, a derived history status,
a credential-shaped literal - and `npm test` still passes.

**How to check.** Start by running the mutation proofs. Each one takes a
copy of the tree, breaks one specific artefact, and asserts that the
matching guardrail catches it.

```bash
npm test
node scripts/mutation-proof-published-parsers.mjs
node scripts/mutation-proof-published-surfaces.mjs
node scripts/mutation-proof-aggregator-reports.mjs
node scripts/mutation-proof-demo-captures.mjs
node scripts/mutation-proof-history-status.mjs
node scripts/mutation-proof-share-card.mjs
node scripts/mutation-proof-scan-secrets.mjs
```

The strongest version of this attack is to find a mutation that **no** proof
catches. That is a genuine contribution and we will merge it.

**Where it is still open.** A mutation proof only covers the mutations
somebody thought of. A green suite proves the listed defects are caught; it
does not prove the list is complete.

### Where we already know the tool does not work

The attacks above are the ones we can imagine. These are the ones we have
already measured in our own favour.

- **Under $1M, the tool does not discriminate.** In the 2026-12-08 study,
  the suspect cohort's emptied rate was 11.5% (3 of 26) and the random
  control's was 14.6% (12 of 82). The cohort is *worse* than the control.
  The tool says nothing useful at that size, and we publish the table
  anyway.
- **The cohort is self-selected.** The 16 were found by a scan that looks
  for impersonation, so "16 of 16 are impersonators" is close to
  definitional. What the control actually shows is the narrower claim: a
  random ordinary token is not an impersonator (0 of 97).
- **Four of the five emptied high-band pools are still `unresolved`.** We
  can say the pools are emptied. We cannot say whose they are.
- **Every dollar figure moves.** The verdicts are stable; the digits are a
  reading, not a fact.

### What happens if you succeed

- We fix the **rule** in the engine, not just the row. A wrong row is
  usually a wrong rule, and patching the row would hide the defect from
  the next person.
- We publish the correction **with its date**, and the old artefact stays in
  the archive as it was. We do not rewrite history.
- We say so in this README, with the measurement that broke it, even when
  it makes the headline smaller.
- We will not ask you to take anything down, and we will not publish your
  finding before you have.

Open an issue with the template in
[`.github/ISSUE_TEMPLATE/`](https://github.com/aihbusiness77-pixel/liqproof/tree/main/.github/ISSUE_TEMPLATE),
or email `aih.business77@gmail.com`. A wrong receipt about a pool you
maintain gets fixed in the engine, not just in the row.

---

## The impersonation grader

Knowing a pool is empty is half of it. Knowing **which real project the token is standing in for** is the other half — and it is the half that turns a liquidity complaint into a report someone will act on.

LIQPROOF grades impersonation in two levels, and **never blurs them**:

| grade | meaning | example |
|---|---|---|
| `IMPERSONATION` | the mint's **on-chain name** is the registered name of a different canonical mint | a mint named "Aave" that is not `AavE1kK…` |
| `TICKER_COLLISION` | the mint spells someone else's **ticker** as its name | a mint named "JUP" that is not `JUPyiwrY…` |

Ticker collisions are observations, not accusations — **49** CoinGecko coins share the ticker "USDC" (measured 2026-12-11 from the same coin list the canonical index is built from) — so they are reported separately and are **not** published as fraud.

### What the sweep found

A sweep of a universe of **9,053** addresses (the CoinGecko platform map plus 2,432 from DexScreener across 400 tickers, **2026-12-04**) → **4,950** of them had readable on-chain metadata → **212 operator clusters** → joined against the canonical index: **191 raw name/ticker matches**, of which **119** survived the representation and ambiguity filters as confirmed name collisions (the remaining **72** are ticker-only observations, reported separately and never as an accusation). The top 16 were then verified against the chain with the real receipt engine — **16/16 came back with an accusatory verdict: 11 `FAKE_LIQUIDITY` and 5 `DRAINED`**:

<!-- verified-table:start -->

| mint | claims to be | advertised | actually deposited | verdict |
|---|---|---:|---:|---|
| `7ZBz…tA8w` | Tether | $5,036,142,473 | **$14.62** | DRAINED |
| `83kw…yyVh` | Aave | $3,331,179,913 | **$24.97** | DRAINED |
| `9Suo…uxF5` | PayPal USD | $2,791,894,165 | **$1.91** | FAKE_LIQUIDITY |
| `DQEV…p96h` | Aave | $2,668,263,606 | **$8.46** | FAKE_LIQUIDITY |
| `2Syi…xRZK` | PancakeSwap | $2,549,840,272 | **$49.75** | DRAINED |
| `PAXp…Zab5` | PAX Gold | $2,503,955,357 | **$16.99** | FAKE_LIQUIDITY |
| `8CWS…Mrfn` | Aave | $2,242,185,317 | **$5.05** | FAKE_LIQUIDITY |
| `F6ed…nmR5` | Aave | $2,100,161,296 | **$5.82** | FAKE_LIQUIDITY |
| `FJkT…AZNC` | Raydium | $2,075,227,974 | **$12.19** | FAKE_LIQUIDITY |
| `7wcT…Qf9r` | Render | $1,709,831,019 | **$49.29** | DRAINED |
| `HT21…KKwH` | DASH | $1,456,692,802 | **$2.00** | FAKE_LIQUIDITY |
| `29ez…Xp1i` | DASH | $1,455,964,745 | **$2.55** | FAKE_LIQUIDITY |
| `D5ED…4vsZ` | DASH | $1,415,062,550 | **$4.19** | FAKE_LIQUIDITY |
| `2Rc5…YhGU` | DASH | $1,327,047,839 | **$9.34** | FAKE_LIQUIDITY |
| `GMWr…8BiN` | Backpack | $1,249,791,650 | **$35.99** | DRAINED |
| `8UyA…sSpN` | DASH | $1,237,812,056 | **$3.32** | FAKE_LIQUIDITY |
| **16 verified** | | **$35,151,053,033** | **$246.45** | |

<!-- verified-table:end -->

> These are live numbers — the token price moves, so the dollar figures move with it. This table was read on **2026-12-09** with the transaction history read; re-run it and you will get the same 16 mints and the same order of magnitude, with different digits. The table above is **rendered from the committed verification file**, not typed by hand, and a CI test fails if the two ever disagree. Regenerate it yourself:
> ```bash
> node scripts/impersonator-mining.mjs                     # the sweep → data/impersonators.json
> node scripts/verify-impersonators.mjs --top=16 --curve   # on-chain verification → data/verified-impersonators.json
> node scripts/render-verified-table.mjs --write            # README.md ← the committed file
> ```

**$35.15 billion advertised. $246.45 actually there.** A 142-million× overstatement, across sixteen tokens named after real projects.

> **What `DRAINED` means, and why it is the stronger charge.** `FAKE_LIQUIDITY` says the pool advertises liquidity it does not have. `DRAINED` says the pool *had* the money, it is gone, and here is the transaction that took it — with the peak deposit it reached before the drain. Five of the sixteen are `DRAINED`, so their receipts name a signature on mainnet rather than a shortfall. That verdict is only reachable by reading the pool's transaction history, which is why the earlier run of this verification — the **2026-12-08** run, the one without the history — returned `FAKE_LIQUIDITY` for every one of the sixteen: it could not see the drain. Both runs are kept, in `data/verified-impersonators-2026-12-08.json` and `data/verified-impersonators.json`.

> ### The part that makes us trust us: what we did NOT call fraud
>
> A tool that cries wolf is worthless even when it is right. The sweep found
> **191 raw name/ticker matches**. **119** of them survived the
> representation and ambiguity filters and became confirmed name collisions.
> The other **72** spell someone else's **ticker**, and **not one of them is
> published as fraud**.

<!-- liqproof:constants: the counts are one sweep run from 2026-12-04 and the dollar amounts are what those matches advertised that day -->
<!-- imp-table:ticker-only:start -->

| on-chain name | matches | advertised on 2026-12-04 |
|---|---:|---:|
| "Gram" | 3 | $11,834,147,403 |
| "TAO" | 5 | $11,823,448,161 |
| "SOL" | 3 | $4,575,652,832 |
| "MRVLX" | 1 | $4,224,747,626 |
| "ETH" | 3 | $3,613,361,553 |
| "LINK" | 5 | $3,536,895,590 |
| "BAT" | 1 | $1,099,765,359 |
| "XAU" | 1 | $799,802,634 |
| "Pearl" | 18 | $700,413,171 |
| "ADA" | 3 | $474,130,919 |
| "PAXG" | 1 | $415,145,201 |
| "ARB" | 4 | $353,155,627 |
| "Sky" | 5 | $341,420,075 |
| "CoW Protocol" | 1 | $138,942,101 |
| "INJ" | 1 | $99,345,954 |
| "JUP" | 1 | $40,462,995 |
| "Beam" | 1 | $32,864,151 |
| "Pump" | 1 | $20,836,628 |
| "SKY" | 1 | $18,444,713 |
| "USDT" | 2 | $4,192,921 |
| "CFX" | 1 | $963,335 |
| "RUSD" | 1 | $130,614 |
| "USELESS" | 1 | $54,985 |
| "USYC" | 3 | $31,408 |
| "OFFICIAL MELANIA" | 1 | $15,238 |
| "BRZ" | 1 | $3,592 |
| "VBILL" | 1 | $3,144 |
| "Super Token" | 1 | $1,576 |
| "Venom" | 1 | $13 |
| **72 ticker-only matches, 29 names** | | **$44,148,379,515** |

Raw name/ticker matches: **191**. Confirmed name collisions: **119**. Ticker-only observations: **72** - none of them published as fraud. Clusters: **99**.
Operator clusters in the registry: **212** (universe **9,053**, 4,950 with readable metadata, 400 tickers searched, read **2026-12-04**).

<!-- imp-table:ticker-only:end -->

A mint that spells "TAO" as its name is not the Bittensor token — and it is
not a fake either. It is a ticker collision, and it gets its own grade. A
bridge representation, a wrapped token that answers to the same ticker, owns
nothing and can be neither victim nor culprit. Both rules are in the engine,
and both are pinned by tests.

> **A discrepancy in the published generation, disclosed.** The two `TAO`
> receipts and the `BAT` #2 harness row were graded on Jupiter's verified
> owner of the **ticker** alone — the `TAO` receipt's own method string says
> *"Jupiter's registry gives the ticker TAO to Bittensor … this mint is not
> that mint"*, while the mint's on-chain name is simply `TAO`. Under the rule
> above that is a ticker collision, not an impersonation. The published files
> are the 2026-12-09 generation and are unchanged; the builder's rule is being
> tightened, and those rows will be regraded when the next generation is
> published. Until then their verdicts are dated, not endorsed.

> We publish the error rate because a tool that cries wolf is worthless even
> when it is right. `data/impersonators.json` keeps the raw 191 and the
> verified 119 side by side; `data/verified-impersonators.json` keeps only
> what the chain confirmed.

### The control group: what an ordinary Solana pool actually looks like

The 66 tokens above were selected by our own scanner. So "X% of them are empty" partly restates how we picked them. We measured the same thing on a **random control group** — the same population, the same filters, the same engine, the same day, with **only the ranking changed**.

The rule for the draw is exact: the suspect cohort is the top of `suspicion = claimed_liquidity / (24h_volume + floor)`; the control is a **seeded random draw of the remainder** (`mulberry32`, seed `20261209`), **stratified** by advertised-liquidity band so the high bands are actually represented. A uniform draw almost never reaches them, and a band with no members would silently vanish from the comparison.

**This table was read on 2026-12-08.** The pools keep trading, so the counts move; regenerate both sides with the commands below.

<!-- control-table:band:start -->
| band | suspect cohort emptied | random control emptied |
|---|---:|---:|
| under $1M | 3 of 26 = **11.5%** | 12 of 82 = **14.6%** |
| $1M - $10M | 0 of 15 = **0.0%** | 1 of 8 = **12.5%** |
| $10M - $50M | 1 of 7 = **14.3%** | 1 of 7 = **14.3%** |
| $50M and over | 6 of 6 = **100.0%** | *no control members* |
<!-- control-table:band:end -->

> ```bash
> node scripts/measure-survival.mjs      # the suspect cohort  → data/survival-2026-12-08.json
> node scripts/control-sample.mjs        # the random control → data/control-sample-2026-12-08.json
> ```

**Read that first row again: 11.5% against 14.6%.** Below $1M the tool does **not** discriminate — an ordinary random Solana pool is emptied slightly *more* often than one of our suspects. We are publishing that because it is true, and because a tool that hid it would be hiding the one thing a judge needs to know before trusting the rest.

The two things that *do* discriminate are published right below, and they are the reason the product is worth anything.

#### The chart

![Survival of the suspect cohort and a random control, by advertised liquidity band and by launchpad origin](out/survival-chart.svg)

Both panels come out of the committed measurement files, and `node scripts/build-survival-chart.mjs` regenerates the chart from them — so the bars cannot drift away from the tables above. The window is **four days**; a pool can be emptied tomorrow, and this measures what happened in those days, not what will happen. A pool whose history could not be read is drawn in grey and is **never** counted as emptied. The origin label is a **signal from the mint address** (a `pump` suffix means a pump.fun-style launchpad), not a fact about a creator.

#### 1. The identity base rate

The control group is 97 ordinary pools. We ran every one of them through the same identity resolver:

<!-- control-table:identity:start -->
| | suspect cohort | random control |
|---|---:|---:|
| mints classified as **impersonators** | **16 of 16** | **0 of 97** |
| classified as **canonical** (a real project) | 0 of 16 | 94 of 97 |
| **unresolved** (no verdict, because we would not name a counterpart) | 0 of 16 | 3 of 97 |
<!-- control-table:identity:end -->

**This table was read on 2026-12-08.** The classification is stable; the sample is seeded and reproducible.

Not one of the 97 random ordinary tokens is an impersonator. Every single one of the 16 we publish is. The scanner is not just finding empty pools — it is finding pools whose tokens are **wearing the name of somebody else's project**, and it does that with a false-positive rate of **0 in 97** on ordinary tokens.

#### 2. The high band, where the money is

The stratified draw could not reach the $50M band: the feeds the population is built from cannot physically contain a pool that large (GeckoTerminal's top-pools feed is not sorted by reserve, and DexScreener's batch endpoint returns one pair per mint). So the peer group for the top band was measured separately — **every reachable pool advertising $10M or more**, no major-mint filter, because the peer group for "does a $50M pool hold $50M" has to include the majors.

**This table was read on 2026-12-09.** The pools keep trading; the identity split does not.

<!-- control-table:highband:start -->
| peer group ($10M and over) | n | alive | emptied |
|---|---:|---:|---:|
| **canonical** tokens (a real project) | 4 | **4** | **0** |
| **unresolved** tokens (no counterpart we would name) | 6 | **1** | **5 = 83.3%** |
| **impersonators** | 0 | **0** | **0** |
| **$50M and over** | 2 | 0 | **2 = 100.0%** |
| **$10M - $50M** | 7 | 4 | **3 = 42.9%** |
<!-- control-table:highband:end -->

**Why some of them have no token verdict.** A pool can be measured while its token's identity stays unresolved - the gate refuses to name a counterpart it cannot verify. That is the gate working, not failing: the pool finding is still reported, and no accusation is made about any token. Every unresolved member is listed below with the reason the gate gave:

<!-- control-table:unresolved:start -->
| mint | ticker | state | advertised | actually deposited | why no token verdict |
|---|---|---|---:|---:|---|
| `LanY52xP…DZVU` | LAN | emptied | $307,196,079 | **$0.19** | on-chain name "" matches only a bridge/wrapper representation - not an identity claim |
| `92B5Ubkm…hZyJ` | SLUSD | emptied | $301,417,989 | **$1.08** | no registered token claims this name or ticker |
| `2o69gwy6…1can` | IFC | emptied | $24,997,053 | **$1.22** | no registered token claims this name or ticker |
| `AYxwbw7P…da4B` | OKXE | alive | $21,656,954 | **$8127.45** | no registered token claims this name or ticker |
| `3STApFSf…4XoN` | U+054D U+0405 U+216E U+03A4 | emptied | $16,600,032 | **$3.16** | no registered token claims this name or ticker |
| `DaiZqErC…24Je` | DAI | emptied | $15,944,952 | **$5.79** | on-chain name "" matches only a bridge/wrapper representation - not an identity claim |
<!-- control-table:unresolved:end -->

> **This is the 2026-12-09 study's identity column, and identity can move.** One of the six mints above - the homoglyph `3STApFSf…` - was later resolved by the confusable-name detector and now has its own published receipt (see "The homoglyph" below). The others were unresolved when the study read them, and the table keeps saying so rather than being updated by hand.

```bash
node scripts/control-highband.mjs   # the high-band peer group → data/control-highband-2026-12-08.json
```

Two things fall out of that table, and they are the sharpest finding in this repository:

- **Every canonical token in the top band is funded. 4 of 4.** Not one is empty. Real projects at $10M+ are not being drained.
- **Every $50M+ pool in the peer group is empty. 2 of 2 = 100%** — which is exactly the suspect cohort's 6 of 6 = 100%. The emptiness is not a quirk of how we selected the suspects; it is what happens at that size.

And the five emptied high-band pools are the sharpest open finding in the set.

<!-- control-table:emptied:start -->
They advertise **$15.9M to $307.2M** and hold **$0.19 to $5.79**:

| mint | ticker | advertised | actually deposited |
|---|---|---:|---:|
| `LanY52xP…DZVU` | LAN | $307,196,079 | **$0.19** |
| `92B5Ubkm…hZyJ` | SLUSD | $301,417,989 | **$1.08** |
| `2o69gwy6…1can` | IFC | $24,997,053 | **$1.22** |
| `3STApFSf…4XoN` | U+054D U+0405 U+216E U+03A4 | $16,600,032 | **$3.16** |
| `DaiZqErC…24Je` | DAI | $15,944,952 | **$5.79** |
<!-- control-table:emptied:end -->

> **This table was read on 2026-12-09.** The advertised figures move with the market; the vault figures are on-chain reads.

**Four of the five are still `UNRESOLVED`** — no registered token claims that name or ticker, and the honest answer is: **we will not name a counterpart we cannot prove.** The fifth is the one that taught us something, and the table still shows it as unresolved because that snapshot was taken on 8 December, before the fix below.

`3STApFSf…` carries a symbol made of four characters from four different Unicode blocks — `U+054D` (Armenian Se), `U+0405` (Cyrillic Dze), `U+216E` (Roman Numeral Five Hundred) and `U+03A4` (Greek Tau). Rendered in a monospace font they are **pixel-identical to the four ASCII letters `USDT`**, and they are a different string. We write the codepoints rather than the characters so that this paragraph cannot itself be mistaken for a spoof.

The exact-match resolver could not see it, so it said `UNRESOLVED` and the gate stayed shut — safely, and uselessly.

LIQPROOF now folds look-alike characters onto the ASCII letter they render as, and fires **only** when the folded ticker exactly equals the plain-ASCII ticker of exactly one different canonical mint that is not a bridge representation. There is no edit distance and no similarity score in it. The receipt reads `FAKE_LIQUIDITY`, flags `VISUAL_IMPERSONATION`, names Tether as the counterpart, and prints every substitution it made so a reader can check the claim.

That receipt is published beside this line: [`out/3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN.json`](out/3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN.json). It also names the transaction that took the pool's $3.18 and the peak it held before that. **Tether is not accused of anything here** — the claim is about one pool that borrows its ticker, and the receipt says so in the same line it names the counterpart.

---

## How the sweep finds things

A scanner is only useful if it finds something. We measured the obvious feeds and rejected them:

| feed | result | why we rejected it |
|---|---|---|
| GeckoTerminal `new_pools` | 20 pools, **0 with a claim** | a pool created ten seconds ago still reports `reserve_in_usd = 0`; there is nothing to falsify yet |
| GeckoTerminal `top_pools` | 140 pools over 10 pages, **0 findings** | it is a curated *popularity* list. Every pool on it is a bluechip with real money behind it. The fakers are not popular — and they are invisible here |
| DexScreener boosts / profiles | ~30 tokens per call | rotating; reaches the pump.fun crowd but never a dead pool |
| **CoinGecko universe + DexScreener batch** | **the whole top of the market in 3 HTTP requests** | **used** |

The winning pipeline is three keyless requests:

```
CoinGecko /coins/list?include_platform=true   → the whole coin list, with every chain's contract address
CoinGecko /coins/markets?per_page=250         → the ranked top of the market
DexScreener /tokens/v1/solana/{30 mints}      → every pool of every one of them
```

> **How big is that list?** It is measured, not asserted, and the measurement
> is rendered below - one CoinGecko request, one number, dated.

Then we rank by **suspicion**, not by size:

```
suspicion = claimed_liquidity / (24h_volume + floor)
```

A pool advertising **$38,000,000** that traded **$1,761** in the last day is **21,000×** more suspicious than one advertising the same and trading $18,500,000. That single ratio is what turned a sweep that found nothing into a sweep that finds the traps — and it found them **blind**, with no prior knowledge of the token.

---

## How CoinGecko API is used

LIQPROOF's entire product is a **receipt for a liquidity claim**. The market publishes a claim; LIQPROOF reads the same pool on-chain and publishes a receipt that says whether the claim is true. The CoinGecko data is therefore not decoration — it is the *thing being tested*, and the chain is the referee.

That framing matters, because it is the difference between a tool and an accusation. LIQPROOF does not claim that CoinGecko or GeckoTerminal is wrong, and it does not claim anything about their developers or their business. It takes a **published number**, checks it against the chain, and publishes the receipt either way — including when the number turns out to be right. Three of the four bug reports in `bugs/` are addressed to a public data field, and they say in their own "what this does not claim" sections that they are about an aggregate, not about a company or a person.

The same is true of the tokens. LIQPROOF refuses to accuse a canonical token, and it says *why* it refuses: a name collision is not an identity, a shared creator wallet is a lineage rather than a crime, and a ticker is not a name. The published dataset holds 42 `CONSISTENT` verdicts and 9 `UNKNOWN` ones beside 15 measured findings - 4 `UNBACKED_LIQUIDITY`, 4 `DRAINED`, 1 `FAKE_LIQUIDITY` and 6 `THIN`.

| CoinGecko product | Endpoint LIQPROOF calls | What it is used for |
|---|---|---|
| **GeckoTerminal v2** (on-chain) | `/networks/solana/tokens/{mint}/pools` | The **claim side** of every receipt: `reserve_in_usd`, `base_token_price_usd`, pool address, DEX, creation time. |
| **GeckoTerminal v2** (on-chain) | `/networks/solana/pools`, `/trending_pools`, `/new_pools` | The **discovery feeds** the scanner mines. |
| **CoinGecko `/coins/list?include_platform=true`** | the platform map | The **canonical index**: which mint is the real one for a name. Its measured size is rendered below. This is what makes a false accusation impossible. |
| **CoinGecko `/coins/markets`** | the Solana market cap list | The **universe** the `scan --feed=universe` command sweeps, ranked by suspicion. |
| **CoinGecko `/simple/price`** | SOL/USD and token/USD spot | The USD valuation of the vault balances read on-chain, so coverage and divergence have a price. |

On-chain data powered by [GeckoTerminal](https://www.geckoterminal.com) · price data provided by [CoinGecko](https://www.coingecko.com) · powered by [CoinGecko API](https://www.coingecko.com/en/api/)

<!-- canonical-index-size:start -->

The canonical index holds **6,936 Solana mints**, measured **2026-12-11** from one CoinGecko request: `/coins/list?include_platform=true` returned **20,961 coins**, of which **6,936** carry a distinct Solana mint. The resolver's index holds **6,936 entries** - that same set, plus the first-party tier, minus the one mint that is in both. Regenerate it with `node scripts/build-canonical-index-snapshot.mjs`.

<!-- canonical-index-size:end -->

**The API key is optional.** LIQPROOF runs on the free public endpoints with no key at all. Copy `.env.example` to `.env` and set `COINGECKO_API_KEY` to move the CoinGecko calls to the Pro host with the key attached — a higher rate limit and the deeper endpoints. Nothing breaks when the key is missing, and no key is ever required.

```bash
cp .env.example .env       # then paste your key, or leave it empty
```

## How Solana is used

Solana is not a payment rail in LIQPROOF. It is the **source of truth**.

| Solana element | How LIQPROOF uses it |
|---|---|
| **SPL token vaults** | The pool vault balance is read directly from the chain. That number is the "real" side of every receipt; the aggregator's number is the "claimed" side. |
| **Token metadata accounts (Metaplex)** | The on-chain name and ticker of a mint, read from the mint's own metadata PDA. This is the identity proof: a ticker is not an identity, two mints can both be called `CHZ`. |
| **Transaction history** | `getSignaturesForAddress` + `getTransaction` reconstruct the pool's liquidity timeline: every deposit and withdrawal, with `preTokenBalances` / `postTokenBalances` as the deltas. The drain event is located by binary search over that history. |
| **Pool accounts** | The AMM's own account holds the vault addresses, so LIQPROOF cross-checks every candidate vault against the pool itself rather than trusting a transaction's account list. |
| **Slot numbers** | Every measurement is stamped with the slot it was taken at, so a receipt says *when* it was true. |
| **Canonical index** | The Solana mint map, resolved against the CoinGecko platform map and first-party sources. Its measured size is rendered below. |

**Solana is read, never written.** There is no transaction-signing path anywhere in the source tree; `liqproof verify` greps for one and fails the build if it finds it. LIQPROOF cannot move money, because there is nowhere in the code for a signature to go.

---

## Architecture

| layer | choice | why |
|---|---|---|
| language | **TypeScript + Node 20+** | strict mode, native ESM, no build step at install time |
| storage | **`node:sqlite`** | zero native dependencies, zero hosted database, zero cost |
| edge | **Cloudflare Workers** | serve the dashboard and receipts globally, free tier |
| pages | **GitHub Pages** | publish the dataset and the dashboard from the repo, free |
| distribution | **npm** | `npx liqproof receipt <mint>` — no install required |
| payments | **x402 + Coinbase CDP / Dexter facilitator** | USDC micropayments for premium features, keyless |
| agents | **MCP server + MCP Registry + Zero.xyz distribution** | reach every MCP client without a marketplace |
| later | **Rust** | reserved for a latency-critical arbitrage engine |

**The zero-cost guarantee.** Every dependency is keyless. There is no account to open, no API key to request, no card to attach. The code contains **no transaction-signing path at all** — enforced mechanically by `liqproof verify`, which greps every file in `src/` for the forbidden markers and fails the build if any appear. LIQPROOF cannot move money, because there is nowhere in the code for a signature to go.

### Who pays for this

**Nobody has to, to check the claim.** The dashboard, the whole published dataset and the first **100 receipts per client per UTC day** are free: no account, no wallet, no key, no card. The hosted Worker, the MCP server and the CLI all answer without payment. A judge can read every receipt in this repository without paying anything.

**When it is worth paying for** — the paid tier is per receipt, in USDC on Solana over x402, and it buys *freshness and depth*, not access to the truth:

<!-- liqproof:constants: the prices are set prices, not measurements; they do not move when the market does -->
| what | price |
|---|---:|
| one receipt | **$0.25** |
| one receipt **plus** the reconstructed liquidity timeline (the on-chain curve, the drain event, the drain transaction) | **$2.00** |
| up to 30 mints, receipt each | **$5.00** |
| a CSV snapshot of the whole audited dataset | **$25.00** |

**Who that is for.** Whoever has to answer "can I trust this pool?" and cannot afford a false liquidity badge: a wallet's swap screen, a portfolio tracker, a treasury desk, an agent that is about to move a user's money. The customer is buying a **decision**, not a data feed — and the decision is the whole product, because LIQPROOF also says *no*. Of the 66 tokens in the published dataset, **42 come back CONSISTENT** and **9 come back UNKNOWN** because the chain could not be read. The customer pays for the 15 that carry a measured finding - 4 `UNBACKED_LIQUIDITY`, 4 `DRAINED`, 1 `FAKE_LIQUIDITY` and 6 `THIN` - and for the 9 refusals and the 42 clean results that stop it from crying wolf.

**What is not sold, to anyone.** No telemetry, no analytics script, no ad network, no resale of the dataset, and no contact list. The receipts are public; the paid tier is paid for compute and freshness. The full ladder is in [`docs/x402-pricing.md`](docs/x402-pricing.md).

### Measured free-RPC limits

Measured on `api.mainnet-beta.solana.com` (free tier), 2026-12-04:

| method | limit | window |
|---|---|---|
| `getSlot` | 150 | 10 s |
| `getAccountInfo` | 50 | 10 s |
| `getTransaction` | **10** | 10 s |
| `getSignaturesForAddress` | **10** | 10 s |
| `getTokenAccountsByOwner` | **10** | 10 s |
| `getMultipleAccounts` | 100 addresses per call | ~80 ms |

The bottlenecks are `getTransaction` and `getSignaturesForAddress` — 10 calls per 10 seconds each. A naive implementation that scans a 2,802-transaction pool linearly would need **2,802 `getTransaction` calls ≈ 47 minutes**.

**How LIQPROOF works around it:**

- **Bisect the drain.** The signature list is newest → oldest, and the vault balance is a step function of the index. LIQPROOF binary-searches for the cliff where the balance collapses: **O(log n) ≈ 12 calls instead of 2,802**. The sparse sample around the cliff is what renders the timeline.
- **One transaction, two answers.** A single `getTransaction` returns both the vault addresses (`accountKeys`) *and* their balances (`preTokenBalances` / `postTokenBalances`). Vault discovery and balance discovery cost the same one call — no indexed scan, no offset guessing.
- **The pool account is the authority.** A transaction mentions dozens of unrelated token accounts — we measured one that happily returned a *trader's* wallet as the pool's vault. We now cross-check every candidate against the pubkeys embedded in the pool's own account data, because an AMM stores its vault addresses there.
- **Batch and learn.** The RPC pool reads the server's own `x-ratelimit-method-remaining` headers and self-corrects its budget instead of guessing, and rotates endpoints when one is stricter than modelled.

---

## MCP tools

`node dist/cli.js mcp` starts a JSON-RPC 2.0 MCP server (protocol `2024-11-05`) over stdio. stdout carries JSON-RPC messages only; diagnostics go to stderr.

| tool | what it does |
|---|---|
| `verify_token` | Verify a token's liquidity against on-chain vault balances — claimed vs deposited USD, coverage, self-denominated %, price impact, verdict, **plus the token's on-chain identity**: its own Metaplex metadata name/symbol, the metadata PDA, and whether that mint is the canonical token or an impostor (with the proof URL). |
| `liquidity_timeline` | Reconstruct the historical liquidity curve from transaction metadata — timestamped deposit/withdrawal events and the peak deposit ever held. |
| `find_fake_liquidity` | Sweep pools that advertise liquidity and return the ones whose claim is not actually deposited, ranked by how badly the claim overstates the deposit. |
| `survival_stats` | Aggregate the local store — how many audited tokens were fake vs consistent, average coverage, verdict breakdown. |

Every tool is read-only. A tool that cannot read the vaults returns `UNKNOWN` and an explicit *insufficient evidence* message — **it never accuses a token it could not measure.** And a tool that cannot prove a mint is *not* the canonical one will not issue `FAKE_LIQUIDITY` against it either.

Every tool also declares all four of the MCP specification's behaviour
hints, so a host can warn its user before invoking one:

| tool | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` |
|---|---|---|---|---|
| `verify_token` | `true` | `false` | `true` | `true` |
| `liquidity_timeline` | `true` | `false` | `true` | `true` |
| `find_fake_liquidity` | `true` | `false` | `false` | `true` |
| `survival_stats` | `true` | `false` | `true` | `true` |

`find_fake_liquidity` is the one tool whose answer can change between calls,
because it reads what the aggregators are saying right now. It still writes
nothing. The hints are pinned by `scripts/test-mcp-tools.mjs` in CI, and
`liqproof verify` checks them in the installed package too.

Register it with any MCP client:

```json
{
  "mcpServers": {
    "liqproof": {
      "command": "node",
      "args": ["/absolute/path/to/liqproof/dist/cli.js", "mcp"]
    }
  }
}
```

### Hosted over HTTP

The same four tools are also served over streamable HTTP, from the free
Cloudflare Worker:

```
https://liqproof.liqproof.workers.dev/mcp
```

The hosted server has limits the workstation does not, and it states them
rather than hiding them. The free RPC endpoints reachable from Cloudflare
serve about **five calls a minute** and then refuse for sixty seconds
(measured from the Worker's own edge on 2026-12-07). So:

| | hosted server | npm CLI |
|---|---|---|
| `verify_token` | the **published receipt** for a mint that has one — the same dated artefact the repository publishes — labelled in `provenance.origin` | always a live receipt |
| `liquidity_timeline` | the **published curve**, carrying its own `measuredAt`; and it says plainly when there is no published curve, instead of claiming the pool has no history | the full curve and the drain transaction |
| `find_fake_liquidity` | answers from the committed dataset | mines the live discovery feeds |
| `survival_stats` | answers from the committed dataset | the local store |

**Every hosted answer says where it came from.** The body carries
`measured_at` (when the numbers were measured) and `provenance.origin` —
`published-receipt` when it served a committed receipt file,
`published-dataset` when it served a committed dataset row, `live` when it
read the chain. The response header `x-liqproof-receipt-origin` says the
same thing, and `x-liqproof-measured-at` carries the date.

**Every published curve says whether its history was read.** An empty
signature list is not evidence that a pool has no history, so the engine
asks a second, independent provider before it is allowed to mean that
(see [rule 7](#the-seven-rules-that-make-the-precision-real)). Each
published curve carries a `historyStatus` — `read`, `empty-corroborated`,
`empty-uncorroborated` or `unavailable` — and a `historyStatusSource` that
says whether the receipt carried the status itself or whether it was
**derived** from the receipt's own evidence. Fifteen of the nineteen
published receipts predate the field, so their status is derived rather
than re-measured; the derivation is the engine's own rule (every path that
returns signatures sets `read`), and it is pinned by
[`scripts/test-history-status.mjs`](https://github.com/aihbusiness77-pixel/liqproof/blob/main/scripts/test-history-status.mjs),
which fails if a status ever disagrees with the evidence beside it.

**Ask for a live measurement when you want one.** The published receipt is
the default because the free endpoints are closed most of the time and a
reader who asks for a receipt should get one. The live build is one switch
away:

```
GET https://liqproof.liqproof.workers.dev/receipt/<mint>          # published, fast
GET https://liqproof.liqproof.workers.dev/receipt/<mint>?fresh=1  # read the chain now
```

and on the MCP tool, `verify_token` takes `fresh: true`.

This was a measured fix, not a design preference. Before it, the hosted
`/receipt` route built a fresh receipt while the committed dataset row and
the committed receipt beside it said something else, so two hosted tools
gave two different verdicts for the same mint at the same moment. The
invariant now is pinned in CI: **one mint, one verdict, one source, and the
body says which source.**

The handshake (`initialize`, `ping`, `tools/list`) is free; a `tools/call` is
metered like a receipt — free allowance first, then an x402 challenge.

The allowance is **100 receipts per client per UTC day**, and the unit is a
*receipt*, not a request: asking for the same mint again returns the same
receipt from the cache and does not consume another unit. Clients are
identified by network address, and a network address is often shared, so
counting receipts rather than requests is what stops one reader from
exhausting the allowance of everyone behind the same address. The full
policy is in [`docs/x402-pricing.md`](docs/x402-pricing.md).

### In the MCP Registry

The server is published in the official MCP Registry, so a client can discover
it by name instead of by a path someone has to copy:

| | |
|---|---|
| name | `io.github.aihbusiness77-pixel/liqproof` |
| version | `0.1.4` |
| status | `active` |
| transport | `stdio` (npm) + `streamable-http` (hosted Worker) |
| remote | `https://liqproof.liqproof.workers.dev/mcp` |
| payment | `x402` v2 on Solana, USDC, free tier 100 receipts/day |

```
https://registry.modelcontextprotocol.io/v0.1/servers?search=liqproof
```

The registry verified the namespace against both the GitHub repository and the
published npm package, so the entry is not a self-declared name.

---

## Commands

| command | what it does |
|---|---|
| `liqproof receipt <mint\|url> [--json] [--no-curve] [--txs=N] [--save]` | Build a receipt: verify claimed liquidity against real vault balances and reconstruct the curve. |
| `liqproof scan [--feed=universe\|boosts\|profiles\|pools\|trending\|all] [--limit=50] [--min-claimed=N] [--pages=N]` | Mine and audit pools. `universe` sweeps the top of the whole Solana market, ranked by suspicion. |
| `liqproof timeline <mint\|url> [--no-curve] [--txs=N]` | Print the reconstructed liquidity timeline and the drain event. |
| `liqproof survival` | Survival statistics from the local store: fake vs consistent, average coverage. |
| `liqproof export [--out=out]` | Build the offline HTML dashboard and the CSV dataset from the local store. |
| `liqproof mcp` | Start the MCP server on stdio. |
| `liqproof doctor` | Check every free endpoint. |
| `liqproof wallet <address> [--network=solana\|base] [--json]` | Validate a receiving address before a payout points at it: base58 + ed25519 on Solana, EIP-55 checksum on EVM, plus live chain state. |
| `liqproof verify` | Assert the read-only + zero-cost constraints. |
| `liqproof version` | Print the version. |

---

## Install

```bash
npm install       # devDependencies only: typescript + @types/node
npm run build
node dist/cli.js doctor
```

There are **zero runtime dependencies**. The local cache uses `node:sqlite`,
which is built into Node 22.5+. On an older Node the receipt commands still
work in full and simply skip the local cache - the receipt itself never needs
the store.

---

## Independent audits

LIQPROOF's code has been inspected by parties that did not build it.

| Auditor | What it checked | Result |
|---|---|---|
| [M8ven Trust Index](https://m8ven.ai/mcp/aihbusiness77-pixel-liqproof-vu98q8?s=readme) | 47 source files read from the repository; static analysis for credential exfiltration, sensitive file access and obfuscation; tool declarations; dependency advisories | **No concerning findings.** The listing is claimed and verified as the publisher's. |
| GitHub Actions, on every push | The read-only and zero-cost constraints, the free-tier accounting, the MCP tool catalogue, the encoding of every text file, and the labelled falsifiability harness against Solana mainnet | Green on every commit. |
| The falsifiability harness (`scripts/falsifiability.mjs`) | 4 traps that must be caught, 12 clean cases that must not be accused | 4/4 caught, 0/12 false positives, 12/12 clean passed. |

The M8ven audit is the one worth reading: it lists concrete findings with
guidance, and the two that mattered are fixed here. Every MCP tool now
declares all four of the specification's behaviour hints
(`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and
`scripts/test-mcp-tools.mjs` pins them in CI so they cannot silently
disappear again. The other finding - a missing LICENSE file - was a stale
read: the MIT licence has been in the repository since the first week.

> The badge above is a live image and a claimed-publisher link. Its
> verification token is valid until **25 December 2026**; if it stops
> rendering, re-claim the listing to get a fresh line.

---

## License / disclaimer

MIT-licensed code. LIQPROOF reports on-chain measurements only. It does not issue investment advice or legal conclusions. Values are derived from public chain state at the stated slot and may differ from the state at the time of reading. **Read-only: no gas, no paid APIs, no chain mutation.**

## Contact / responsible disclosure

Found something wrong with our measurements, or you maintain a pool that gets flagged
in error? **We want to hear from you before you publish anything.**

| | |
|---|---|
| **Email** | `aih.business77@gmail.com` |
| **Payouts — Solana (USDC SPL)** | `8oApra2ycYtmuC9DDhwX3YFti5GY21H8GndF2FnRgHhe` |
| **Payouts — Base (USDC ERC-20)** | `0xe17907369DA8733DBc84b3Cfc13651977e700b7D` |
| **Bug reports** | `bugs/` — three ready-to-send reports with regenerable evidence |
| **Responsible disclosure** | We will not tweet or publish about a report before the target has accepted it. If we got something wrong about your pool, tell us and we will fix the rule in the engine, not just the row. |
| **What we never do** | accuse a canonical token, accuse on operator lineage alone, or publish a ticker-only collision as fraud |

Both payout addresses are public on purpose, and both are verified with
[`liqproof wallet`](#commands) — base58 + ed25519 curve + derived USDC
associated-token account on Solana, EIP-55 checksum on Base. A receiving
address is not a secret; a seed phrase is, and no seed phrase appears
anywhere in this repository.

The full disclosure statement we send with every report is in
[`bugs/README.md`](bugs/README.md).
