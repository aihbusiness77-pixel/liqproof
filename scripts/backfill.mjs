#!/usr/bin/env node
/**
 * backfill.mjs — grow the LIQPROOF dataset.
 *
 * WHAT THIS DOES
 *   1. Pulls the broadest free universe that exists without a key:
 *        A. CoinGecko's whole coin list with platform addresses
 *           (`include_platform=true`) → every Solana mint it knows
 *           (~7,000) in ONE request;
 *        B. DexScreener's boost + profile feeds (a token that PAYS for a
 *           boost needs a big liquidity number to look good, so this feed
 *           is structurally enriched with inflated claims);
 *        C. GeckoTerminal's `new_pools` and `trending_pools`, paginated.
 *   2. Scores every candidate with the CHEAP suspicion metric that this
 *      project already validated:
 *
 *          suspicion = claimed_liquidity / (24h_volume + 1000)
 *
 *      A pool advertising $38,000,000 that traded $1,761 yesterday scores
 *      21,000× higher than one advertising the same and traded $18,500,000.
 *   3. Audits only the top-N candidates (default 150) with the REAL receipt
 *      logic — the same code path `liqproof receipt <mint>` uses — and
 *      appends the results to the sqlite store, so `out/dataset.csv` and
 *      `out/index.html` grow with every run.
 *   4. Writes a human-readable run summary to `data/dataset-summary.md`.
 *
 * ── THE CANONICAL GUARD (read this before changing anything) ────────────────
 *
 *   A mint that resolves as CANONICAL is a real project. It must NEVER be
 *   recorded as an accusation. We already shipped this bug once: the
 *   official Chiliz mint was about to be labelled a fake. So:
 *
 *     • every receipt is re-resolved against the canonical index here,
 *       independently of the receipt's own resolution;
 *     • if the mint is canonical, an accusatory verdict (FAKE_LIQUIDITY,
 *       NO_DEPTH, DRAINED) is DOWNGRADED to UNBACKED_LIQUIDITY, which is a
 *       statement about the POOL and never about the TOKEN;
 *     • the number of protected mints is printed in the summary, so the
 *       guard is visible instead of invisible.
 *
 * COST: zero. HTTP only for discovery; the Solana RPC is touched once per
 *       audited candidate and never for a candidate that did not make the
 *       cut.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// node:sqlite emits an ExperimentalWarning on Node 22. It is harmless, but
// it would pollute CI logs, so we drop the default warning printer and keep
// every warning that is not about SQLite.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w?.name === 'ExperimentalWarning') return;
  console.warn(w);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── CLI ──────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq === -1) out[a.slice(2)] = true;
    else out[a.slice(2, eq)] = a.slice(eq + 1);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

const CFG = {
  top: Number(args.top ?? 150),
  pages: Number(args.pages ?? 2),
  feed: String(args.feed ?? 'all'),
  dryRun: !!args['dry-run'],
  minClaimed: Number(args['min-claimed'] ?? 10_000),
  universeLimit: Number(args['universe-limit'] ?? 0),
  curve: !!args.curve,
  txs: Number(args.txs ?? 120),
  db: args.db ? path.resolve(String(args.db)) : path.join(ROOT, '.liqproof', 'liqproof.db'),
  outDir: args.out ? path.resolve(String(args.out)) : path.join(ROOT, 'out'),
  summaryPath: args.summary ? path.resolve(String(args.summary)) : path.join(ROOT, 'data', 'dataset-summary.md'),
  exportDataset: args['no-export'] ? false : true,
  verbose: !!args.verbose,
};

/** Verdict buckets that accuse a TOKEN of being fake. */
const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

// ── formatting ───────────────────────────────────────────────────────────────

function usd(n) {
  if (!Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

function pct(n) {
  if (!Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0%';
  if (n < 0.0001) return `${(n * 100).toPrecision(3)}%`;
  return `${(n * 100).toFixed(2)}%`;
}

function plainNumber(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  const s = String(n);
  if (!/[eE]/.test(s)) return s;
  const m = /^(-?)(\d+(?:\.\d+)?)[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  const sign = m[1];
  const num = Number(`${m[2]}e${m[3]}`);
  return sign + num.toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
}

// ── project modules ──────────────────────────────────────────────────────────

let src = null;
async function loadSrc() {
  if (src) return src;
  const missing = ['rpc.js', 'receipt.js', 'store.js', 'sources.js', 'canonical.js', 'util.js'].filter(
    (f) => !existsSync(path.join(ROOT, 'dist', f)),
  );
  if (missing.length) {
    console.error(`\n  dist/ is missing (${missing.join(', ')}). Build it first:\n    npm run build\n`);
    process.exit(1);
  }
  const [rpc, receipt, store, sources, canonical, util] = await Promise.all([
    import('../dist/rpc.js'),
    import('../dist/receipt.js'),
    import('../dist/store.js'),
    import('../dist/sources.js'),
    import('../dist/canonical.js'),
    import('../dist/util.js'),
  ]);
  src = { rpc, receipt, store, sources, canonical, util };
  return src;
}

// ── DexScreener batch reader (30 mints per call, rate-limited, cached) ──────

/**
 * DexScreener accepts up to 30 addresses per call, which turns a
 * 7,000-mint universe into 235 HTTP requests instead of 7,000.
 *
 * We space those requests 230 ms apart (≈260 req/min, inside their
 * 300 req/min) and cache every chunk on disk for six hours, so a re-run
 * costs ZERO requests and a rate-limited run still serves the last good
 * answer instead of pretending the token has no pools.
 */
async function dsPairsBatched(mints, { chunk = 30, sleepMs = 230 } = {}) {
  const { util } = await loadSrc();
  const cache = new util.DiskCache(6 * 60 * 60_000, path.join(ROOT, '.liqproof', 'cache'));
  const out = [];
  let requests = 0;

  for (let i = 0; i < mints.length; i += chunk) {
    const part = mints.slice(i, i + chunk);
    const key = `ds:batch:${part.join(',')}`;
    let arr = cache.get(key);
    if (!arr) {
      try {
        arr = await util.fetchJson(
          `https://api.dexscreener.com/tokens/v1/solana/${part.join(',')}`,
          { retries: 4, timeoutMs: 30_000 },
        );
        cache.set(key, arr);
        requests++;
      } catch {
        const stale = cache.getStale(key);
        arr = stale?.value ?? [];
      }
      await sleep(sleepMs);
    }
    for (const p of arr ?? []) {
      if (!p?.pairAddress) continue;
      out.push({
        address: p.pairAddress,
        dexId: p.dexId ?? '',
        reportedLiquidityUsd: Number(p.liquidity?.usd ?? 0),
        reportedVolume24hUsd: Number(p.volume?.h24 ?? 0),
        baseTokenAddress: p.baseToken?.address ?? '',
        baseTokenSymbol: p.baseToken?.symbol ?? '',
        quoteTokenAddress: p.quoteToken?.address ?? '',
        quoteTokenSymbol: p.quoteToken?.symbol ?? '',
        basePriceUsd: Number(p.priceUsd ?? 0),
        source: 'dexscreener',
      });
    }
    if (i % (chunk * 20) === 0 && i > 0) {
      process.stdout.write(`  dex pairs ${Math.min(i, mints.length)}/${mints.length}\n`);
    }
  }
  return { pools: out, requests };
}

// ── universe collection ──────────────────────────────────────────────────────

/**
 * Collect every candidate pool, keyed by mint.
 *
 * Returns `{ pools, mintsSeen, stats }` where each pool carries the claim
 * (advertised liquidity) and the 24h volume that together produce the
 * suspicion score.
 */
export async function collectUniverse(opts = {}) {
  const { sources } = await loadSrc();
  const feed = opts.feed ?? CFG.feed;
  const pages = opts.pages ?? CFG.pages;
  const universeLimit = opts.universeLimit ?? CFG.universeLimit;

  const byMint = new Map(); // mint -> { mint, pools: Map(address -> pool) }
  const stats = { mintsSeen: 0, dexRequests: 0, sources: [] };

  /**
   * Merge a pool row into the index.
   *
   * The same pool is often reported by more than one source, and the rows
   * disagree: one knows the volume, the other knows the pool address. We
   * keep the HIGHEST liquidity claim (the number most favourable to the
   * token, so every accusation is made against the strongest claim) and the
   * HIGHEST volume seen, and we keep every non-empty identity field.
   *
   * One exception: a LIVE row (one that carries a volume) always wins the
   * claim over a registry row. The registry remembers what a pool claimed
   * when we convicted it; the aggregator remembers what it claims NOW. A
   * receipt must measure the present, so the live number is the one that
   * goes into the receipt.
   */
  const addPool = (mint, pool) => {
    if (!mint || !pool?.address) return;
    let entry = byMint.get(mint);
    if (!entry) {
      entry = { mint, pools: new Map() };
      byMint.set(mint, entry);
    }
    const prev = entry.pools.get(pool.address);
    if (!prev) {
      entry.pools.set(pool.address, { ...pool, sources: [pool.source].filter(Boolean) });
      return;
    }
    const prevLive = (prev.reportedVolume24hUsd ?? 0) > 0;
    const nextLive = (pool.reportedVolume24hUsd ?? 0) > 0;
    const claim =
      prevLive && !nextLive
        ? prev.reportedLiquidityUsd
        : nextLive && !prevLive
          ? pool.reportedLiquidityUsd
          : Math.max(prev.reportedLiquidityUsd ?? 0, pool.reportedLiquidityUsd ?? 0);
    const merged = {
      ...prev,
      ...pool,
      reportedLiquidityUsd: claim,
      reportedVolume24hUsd: Math.max(prev.reportedVolume24hUsd ?? 0, pool.reportedVolume24hUsd ?? 0),
      baseTokenAddress: prev.baseTokenAddress || pool.baseTokenAddress,
      baseTokenSymbol: prev.baseTokenSymbol || pool.baseTokenSymbol,
      quoteTokenAddress: prev.quoteTokenAddress || pool.quoteTokenAddress,
      quoteTokenSymbol: prev.quoteTokenSymbol || pool.quoteTokenSymbol,
      basePriceUsd: prev.basePriceUsd || pool.basePriceUsd,
      quotePriceUsd: prev.quotePriceUsd || pool.quotePriceUsd,
      dexId: prev.dexId || pool.dexId,
      sources: [...new Set([...(prev.sources ?? []), pool.source].filter(Boolean))],
    };
    entry.pools.set(pool.address, merged);
  };

  const useUniverse = feed === 'universe' || feed === 'all';
  const useDiscovery = feed === 'boosts' || feed === 'profiles' || feed === 'all';
  const usePools = feed === 'pools' || feed === 'trending' || feed === 'all';

  // ── A0. the seeds we already proved ─────────────────────────────────────
  //
  // A token that impersonates a real project is NOT in CoinGecko's platform
  // map — that is precisely what makes it a fake. So the blind universe can
  // never find them on its own. The mints we have already PROVEN (in
  // `data/verified-impersonators.json` and `data/impersonators.json`) are
  // therefore seeded into every run: they are the highest-suspicion tokens
  // in the market by construction, and re-auditing them is what turns the
  // dataset into a longitudinal record instead of a snapshot.
  const seedMints = [];
  const seedPools = [];
  for (const file of ['verified-impersonators.json', 'impersonators.json']) {
    const p = path.join(ROOT, 'data', file);
    if (!existsSync(p)) continue;
    try {
      const j = JSON.parse(readFileSync(p, 'utf8'));
      const list = j.results ?? j.provenImpersonators ?? [];
      for (const r of list) {
        if (!r?.mint) continue;
        seedMints.push(r.mint);
        // The registry knows the pool and the claim even when DexScreener
        // has already dropped the pair. Keep it: a proven fake that lost
        // its DexScreener listing is EXACTLY the case we must keep auditing.
        const claimed = Number(r.claimed ?? r.liquidity ?? 0);
        if (r.pool && claimed > 0) {
          seedPools.push({
            address: r.pool,
            dexId: '',
            reportedLiquidityUsd: claimed,
            reportedVolume24hUsd: 0,
            baseTokenAddress: r.mint,
            baseTokenSymbol: r.symbol ?? '',
            quoteTokenAddress:
              (r.vaults ?? []).find((v) => v.side === 'quote')?.mint ?? '',
            quoteTokenSymbol: '',
            basePriceUsd: 0,
            source: 'verified-impersonators',
          });
        }
      }
    } catch {
      /* a malformed registry must not kill the run */
    }
  }
  const uniqueSeeds = [...new Set(seedMints)];
  for (const pool of seedPools) addPool(pool.baseTokenAddress, pool);
  if (uniqueSeeds.length) {
    stats.sources.push(`seeds:${uniqueSeeds.length}`);
    console.log(`  seeds     ${uniqueSeeds.length} previously-proven mints`);
  }

  // ── A. the blind universe (CoinGecko platform map, one request) ──────────
  const universeMints = [];
  if (useUniverse) {
    try {
      const platforms = await sources.coingeckoSolanaPlatforms();
      const mints = [...new Set(platforms.values())];
      const limited = universeLimit > 0 ? mints.slice(0, universeLimit) : mints;
      universeMints.push(...limited);
      stats.sources.push(`coingecko:${limited.length}`);
      console.log(`  universe  ${limited.length} Solana mints`);
    } catch (err) {
      console.log(`  universe  failed: ${err.message}`);
    }
  }

  // ── B. DexScreener discovery feeds ──────────────────────────────────────
  const discoveryMints = [];
  const discoveryFeeds = feed === 'profiles' ? ['profiles_latest'] : ['boosts_top', 'boosts_latest', 'profiles_latest'];
  if (useDiscovery) {
    for (const f of discoveryFeeds) {
      try {
        const tokens = await sources.dexscreenerDiscovery(f);
        let n = 0;
        for (const t of tokens) {
          if (t.chainId && t.chainId !== 'solana') continue;
          discoveryMints.push(t.mint);
          n++;
        }
        stats.sources.push(`${f}:${n}`);
        console.log(`  discovery ${f.padEnd(16)} ${String(n).padStart(4)} mints`);
        await sleep(250);
      } catch (err) {
        console.log(`  discovery ${f} failed: ${err.message}`);
      }
    }
  }

  // ── C. GeckoTerminal pool feeds (these carry the pool address directly) ─
  if (usePools) {
    const poolFeeds = [
      ['new_pools', (p) => sources.geckoTerminalNewPools(p), pages],
      ['trending_pools', (p) => sources.geckoTerminalTrendingPools(p), Math.max(1, Math.floor(pages / 2))],
    ];
    for (const [name, fn, count] of poolFeeds) {
      try {
        let total = 0;
        for (let p = 1; p <= count; p++) {
          const pools = await fn(p);
          for (const pool of pools) {
            if (!pool.baseTokenAddress) continue;
            addPool(pool.baseTokenAddress, {
              address: pool.address,
              dexId: pool.dexId ?? '',
              reportedLiquidityUsd: Number(pool.reportedLiquidityUsd ?? 0),
              reportedVolume24hUsd: Number(pool.reportedVolume24hUsd ?? 0),
              baseTokenAddress: pool.baseTokenAddress,
              baseTokenSymbol: pool.baseTokenSymbol ?? '',
              quoteTokenAddress: pool.quoteTokenAddress ?? '',
              quoteTokenSymbol: pool.quoteTokenSymbol ?? '',
              basePriceUsd: Number(pool.basePriceUsd ?? 0),
              quotePriceUsd: Number(pool.quotePriceUsd ?? 0),
              source: 'geckoterminal',
              createdAt: pool.createdAt,
            });
          }
          total += pools.length;
          await sleep(250);
        }
        stats.sources.push(`${name}:${total}`);
        console.log(`  pools     ${name.padEnd(16)} ${String(total).padStart(4)} pools`);
      } catch (err) {
        console.log(`  pools     ${name} failed: ${err.message}`);
      }
    }
  }

  // ── D. score every candidate mint ───────────────────────────────────────
  // The claim and the volume both come from DexScreener's pair list, which
  // is why the universe mints are read in 30-mint batches.
  const needPairs = [...new Set([...universeMints, ...discoveryMints, ...seedMints])].filter(Boolean);

  if (needPairs.length) {
    console.log(`  dex pairs ${needPairs.length} mints in ${Math.ceil(needPairs.length / 30)} batches …`);
    const { pools, requests } = await dsPairsBatched(needPairs);
    stats.dexRequests += requests;
    for (const pool of pools) {
      addPool(pool.baseTokenAddress, pool);
    }
    console.log(`  dex pairs ${pools.length} pools (${requests} HTTP requests)`);
  }

  // ── E. rank by suspicion ────────────────────────────────────────────────
  //
  // suspicion = claimed_liquidity / (24h_volume + floor)
  //
  // A pool advertising $38,000,000 that traded $1,761 yesterday scores 21,000×
  // higher than one advertising the same and traded $18,500,000. That single
  // ratio is what turned a sweep that found nothing into a sweep that finds
  // the traps.
  const FLOOR = 1000;
  const candidates = [];
  for (const entry of byMint.values()) {
    let best = null;
    for (const pool of entry.pools.values()) {
      const score = pool.reportedLiquidityUsd / Math.max(pool.reportedVolume24hUsd, FLOOR);
      if (!best || score > best.score) best = { pool, score };
    }
    if (!best) continue;
    if (best.pool.reportedLiquidityUsd < CFG.minClaimed) continue;
    candidates.push({
      mint: entry.mint,
      pool: best.pool,
      score: best.score,
      claimedUsd: best.pool.reportedLiquidityUsd,
      volume24hUsd: best.pool.reportedVolume24hUsd,
      seeded: uniqueSeeds.includes(entry.mint),
    });
  }
  candidates.sort((a, b) => b.score - a.score);

  stats.mintsSeen = byMint.size;
  return { candidates, mintsSeen: byMint.size, stats, seededMints: uniqueSeeds };
}

// ── the canonical guard ──────────────────────────────────────────────────────

/**
 * Re-resolve a mint against the canonical index and make sure a real
 * project is never recorded as an accusation.
 *
 * This runs INDEPENDENTLY of the receipt's own resolution: if the two ever
 * disagree we take the SAFE answer (treat it as canonical, downgrade the
 * verdict). A false accusation costs the product its credibility; a missed
 * headline costs it one tweet.
 */
export function applyCanonicalGuard(receipt, index) {
  if (!src) throw new Error('applyCanonicalGuard called before loadSrc()');
  const identity = receipt.identity ?? {};
  const name = identity.onChainName ?? receipt.name ?? '';
  const symbol = identity.onChainSymbol ?? receipt.symbol ?? '';
  const resolution = index
    ? src.canonical.resolveCanonical(receipt.mint, { name, symbol }, index)
    : null;

  const receiptStatus = identity.canonical?.status ?? 'unresolved';
  const resolvedStatus = resolution?.status ?? receiptStatus;
  // The safe reading of a disagreement is "canonical".
  const status = resolvedStatus === 'canonical' || receiptStatus === 'canonical' ? 'canonical' : resolvedStatus;

  const out = { ...receipt };
  let protectedMint = false;
  let downgraded = false;

  if (status === 'canonical') {
    protectedMint = true;
    if (ACCUSATORY.has(out.verdict)) {
      const claimed = out.claimed?.liquidityUsd ?? 0;
      const deposited = out.real?.depositedUsd ?? 0;
      const ratio = deposited > 0 ? claimed / deposited : Infinity;
      out.verdict = 'UNBACKED_LIQUIDITY';
      out.headline =
        `${usd(claimed)} advertised, ${usd(deposited)} deposited` +
        (Number.isFinite(ratio) ? ` — ${ratio.toLocaleString('en-US', { maximumFractionDigits: 0 })}× overstated.` : ' — unbacked.');
      out.summary =
        `claimed ${usd(claimed)} vs deposited ${usd(deposited)} · coverage ${pct(out.real?.coverage ?? 0)} · ` +
        `CANONICAL mint — reported as UNBACKED_LIQUIDITY, never as an accusation`;
      out.flags = [...new Set([...(out.flags ?? []), 'CANONICAL_PROTECTED'])];
      downgraded = true;
    }
    out.identity = {
      ...identity,
      canonical: {
        ...(identity.canonical ?? {}),
        status: 'canonical',
        isCanonical: true,
        method: resolution?.method ?? identity.canonical?.method ?? 'canonical',
        confidence: 'confirmed',
      },
    };
  }

  return { receipt: out, protectedMint, downgraded, status, resolution };
}

// ── audit ────────────────────────────────────────────────────────────────────

/**
 * Choose which candidates to audit.
 *
 * The ranking is by suspicion, but the seeds (mints we have already PROVEN
 * are impersonators) are not allowed to be crowded out by a lucky draw from
 * the live feeds. They are the backbone of the dataset and the only way to
 * show a finding SURVIVING across days, so they get a reserved share of the
 * budget; the rest goes to the highest-suspicion fresh candidates.
 */
export function selectCandidates(candidates, limit, seedShare = 0.34) {
  const seeds = candidates.filter((c) => c.seeded);
  const fresh = candidates.filter((c) => !c.seeded);
  const seedBudget = Math.min(seeds.length, Math.max(1, Math.floor(limit * seedShare)));
  const chosen = [...seeds.slice(0, seedBudget)];
  const chosenMints = new Set(chosen.map((c) => c.mint));
  for (const c of fresh) {
    if (chosen.length >= limit) break;
    if (chosenMints.has(c.mint)) continue;
    chosen.push(c);
    chosenMints.add(c.mint);
  }
  // If the seeds did not fill their share, top the list up with fresh ones.
  for (const c of fresh) {
    if (chosen.length >= limit) break;
    if (chosenMints.has(c.mint)) continue;
    chosen.push(c);
    chosenMints.add(c.mint);
  }
  return chosen;
}

/**
 * Count the RPC calls per method.
 *
 * `RpcPool` only reports a total, but the free-tier limits are PER METHOD,
 * so the only way to state an honest budget is to count them here. We wrap
 * the pool in a proxy: `call` / `tryCall` / `callDetailed` all take the RPC
 * method as their first argument, and `batch` takes a list of
 * `{ method }` calls — so every JSON-RPC method that leaves the process is
 * tallied under its real name.
 */
function countMethods(rpc) {
  const byMethod = {};
  const bump = (method, n = 1) => {
    byMethod[method] = (byMethod[method] ?? 0) + n;
  };
  const wrap = (target) =>
    new Proxy(target, {
      get(obj, prop) {
        const value = obj[prop];
        if (typeof value !== 'function') return value;
        if (prop === 'batch') {
          return (...args) => {
            for (const call of args[0] ?? []) bump(call?.method);
            return value.apply(obj, args);
          };
        }
        if (prop === 'call' || prop === 'tryCall' || prop === 'callDetailed') {
          return (...args) => {
            bump(args[0]);
            return value.apply(obj, args);
          };
        }
        return (...args) => value.apply(obj, args);
      },
    });
  return { rpc: wrap(rpc), byMethod };
}

/**
 * Audit the top-N candidates with the real receipt logic.
 *
 * The receipt is the SAME code path the CLI uses, so a dataset row and a
 * published receipt can never disagree.
 */
export async function auditCandidates(candidates, opts = {}) {
  const { rpc: rpcMod, receipt: receiptMod, store: storeMod, canonical } = await loadSrc();
  const limit = opts.limit ?? CFG.top;
  const pool = new rpcMod.RpcPool({
    verbose: false,
    onEvent: (e) => {
      if (!CFG.verbose) return;
      if (e.kind === 'rotate') console.log(`    rpc rotate ${e.endpoint} (${e.reason})`);
      if (e.kind === 'throttle') console.log(`    rpc throttle ${e.method} ${e.waitMs}ms`);
      if (e.kind === 'rpc429') console.log(`    rpc 429 ${e.method}`);
    },
  });

  const index = await canonical.loadCanonicalIndex().catch(() => null);
  const indexSize = index?.entries?.length ?? 0;

  const { rpc: counted, byMethod } = countMethods(pool);

  const store = opts.store ?? new storeMod.Store(CFG.db);
  const results = [];
  const counts = {};
  let protectedCount = 0;
  let downgradedCount = 0;
  let failures = 0;

  const list = selectCandidates(candidates, limit, opts.seedShare);
  console.log(
    `▸ auditing ${list.length} candidates (${list.filter((c) => c.seeded).length} proven seeds · canonical index: ${indexSize} entries)`,
  );

  for (let i = 0; i < list.length; i++) {
    const cand = list[i];
    const label = (cand.pool.baseTokenSymbol || cand.mint.slice(0, 12)).slice(0, 14);
    process.stdout.write(`  ${String(i + 1).padStart(3)}. ${label.padEnd(14)} `);
    try {
      const raw = await receiptMod.buildReceipt(counted, cand.mint, {
        includeCurve: CFG.curve,
        maxTransactions: CFG.txs,
        focusPool: cand.pool.address,
        focusPoolData: cand.pool,
      });

      const guarded = applyCanonicalGuard(raw, index);
      const r = guarded.receipt;

      if (guarded.protectedMint) protectedCount++;
      if (guarded.downgraded) {
        downgradedCount++;
        console.log(`  [canonical guard] ${cand.mint} → UNBACKED_LIQUIDITY`);
      }

      counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;

      if (!CFG.dryRun) {
        const now = Math.floor(Date.now() / 1000);
        store.upsertToken({
          mint: r.mint,
          symbol: r.symbol,
          first_seen: now,
          last_seen: now,
          verdict: r.verdict,
          claimed_usd: r.claimed.liquidityUsd,
          deposited_usd: r.real.depositedUsd,
          coverage: r.real.coverage,
          price_impact: r.oracle.buyQuote?.priceImpactPct,
        });
        for (const p of r.pools) {
          store.upsertPool(p.pool, r.mint, p.dexId, p.claimedLiquidityUsd, p.realQuoteUsd);
          if (r.real.drainSignature) {
            store.insertEvent({
              mint: r.mint,
              pool: p.pool,
              slot: r.real.drainSlot ?? 0,
              ts: r.real.drainAt ? Math.floor(Date.parse(r.real.drainAt) / 1000) : null,
              signature: r.real.drainSignature,
              kind: 'LIQUIDITY_REMOVED',
              delta_usd: r.real.drainDeltaUsd ?? 0,
              deposited_usd: p.realQuoteUsd,
            });
          }
        }
        store.saveReceipt(r.mint, r.generatedAt, r.verdict, JSON.stringify(r));
      }

      results.push({
        mint: r.mint,
        symbol: r.symbol,
        name: r.name,
        verdict: r.verdict,
        claimedUsd: r.claimed.liquidityUsd,
        depositedUsd: r.real.depositedUsd,
        coverage: r.real.coverage,
        selfDenominatedPct: r.real.selfDenominatedPct,
        priceImpact: r.oracle.buyQuote?.priceImpactPct ?? null,
        canonicalStatus: guarded.status,
        canonicalName: r.identity.canonical?.impersonates?.name ?? null,
        canonicalProof: r.identity.canonical?.impersonates?.proof ?? null,
        pool: r.pools[0]?.pool ?? cand.pool.address,
        score: cand.score,
        firstSeenIso: new Date().toISOString(),
        lastSeenIso: new Date().toISOString(),
        protected: guarded.protectedMint,
        downgraded: guarded.downgraded,
      });

      console.log(
        `${r.verdict.padEnd(18)} claimed=${usd(r.claimed.liquidityUsd).padStart(11)} deposited=${usd(r.real.depositedUsd).padStart(11)} cov=${pct(r.real.coverage).padStart(10)}`,
      );
    } catch (err) {
      failures++;
      counts.ERROR = (counts.ERROR ?? 0) + 1;
      console.log(`ERROR ${String(err.message).slice(0, 60)}`);
    }
    if ((i + 1) % 10 === 0) {
      console.log(`  … ${i + 1}/${list.length} · rpc calls ${pool.stats.calls} · 429 ${pool.stats.rpc429}`);
    }
  }

  if (!opts.store) store.close();

  return {
    results,
    counts,
    protectedCount,
    downgradedCount,
    failures,
    indexSize,
    rpcStats: { ...pool.stats, byMethod },
  };
}

// ── summary ──────────────────────────────────────────────────────────────────

/**
 * `data/dataset-summary.md` has two machine-editable regions:
 *
 *   <!-- LIQPROOF:BACKFILL:BEGIN --> … <!-- LIQPROOF:BACKFILL:END -->
 *       the latest backfill run — rewritten every time
 *   <!-- LIQPROOF:REFRESH:BEGIN --> … <!-- LIQPROOF:REFRESH:END -->
 *       one dated entry per daily refresh — appended, one per day
 *
 * The backfill owns the first region, the daily refresh owns the second,
 * and neither ever destroys the other's work. That is what makes both
 * scripts idempotent and re-runnable.
 */
const MARK_BACKFILL = ['<!-- LIQPROOF:BACKFILL:BEGIN -->', '<!-- LIQPROOF:BACKFILL:END -->'];
const MARK_REFRESH = ['<!-- LIQPROOF:REFRESH:BEGIN -->', '<!-- LIQPROOF:REFRESH:END -->'];

function readSummaryFile() {
  if (!existsSync(CFG.summaryPath)) return '';
  try {
    return readFileSync(CFG.summaryPath, 'utf8');
  } catch {
    return '';
  }
}

/** Replace the text between two markers, keeping everything outside. */
function replaceRegion(text, [begin, end], body) {
  const i = text.indexOf(begin);
  const j = text.indexOf(end);
  if (i === -1 || j === -1 || j < i) {
    // No region yet — append it.
    return `${text.trimEnd()}\n\n${begin}\n${body}\n${end}\n`;
  }
  return `${text.slice(0, i + begin.length)}\n${body}\n${text.slice(j)}`;
}

/**
 * Write `data/dataset-summary.md`.
 *
 * The table columns are a STRICT SUPERSET of `out/dataset.csv`:
 *   mint, symbol, verdict, claimed_usd, deposited_usd, coverage,
 *   self_denominated_pct, price_impact, first_seen_iso, last_seen_iso
 * plus the canonical resolution, the canonical proof URL, the pool and the
 * suspicion score. A reader who has the CSV can read this file and know
 * strictly more.
 */
export function writeSummary(summary) {
  const {
    generatedAt,
    durationSeconds,
    mintsSeen,
    audited,
    counts,
    results,
    protectedCount,
    downgradedCount,
    failures,
    indexSize,
    stats,
    rpcStats,
    feed,
  } = summary;

  const totalClaimed = results.reduce((s, r) => s + (r.claimedUsd || 0), 0);
  const totalDeposited = results.reduce((s, r) => s + (r.depositedUsd || 0), 0);
  const overallCoverage = totalClaimed > 0 ? totalDeposited / totalClaimed : 0;
  const overstatement = totalDeposited > 0 ? totalClaimed / totalDeposited : Infinity;

  const adverse = results
    .filter((r) => r.verdict !== 'CONSISTENT' && r.verdict !== 'UNKNOWN')
    .sort((a, b) => (b.claimedUsd || 0) - (a.claimedUsd || 0));

  const lines = [];
  lines.push(`Generated ${generatedAt} · run ${durationSeconds.toFixed(1)}s · feed \`${feed}\``);
  lines.push('');
  lines.push('## Run');
  lines.push('');
  lines.push(`- **mints seen**: ${mintsSeen}`);
  lines.push(`- **mints audited**: ${audited}`);
  lines.push(`- **errors**: ${failures}`);
  lines.push(`- **universe sources**: ${(stats?.sources ?? []).join(', ') || 'none'}`);
  lines.push(`- **free HTTP requests (DexScreener)**: ${stats?.dexRequests ?? 0}`);
  lines.push(`- **Solana RPC calls**: ${rpcStats?.calls ?? 0} · 429s ${rpcStats?.rpc429 ?? 0}`);
  lines.push('');
  lines.push('### RPC calls by method');
  lines.push('');
  lines.push('| method | calls | free-tier limit |');
  lines.push('| --- | ---: | --- |');
  const LIMITS = {
    getSlot: '150 / 10 s',
    getAccountInfo: '50 / 10 s',
    getMultipleAccounts: '50 / 10 s (100 addresses each)',
    getTokenAccountsByOwner: '10 / 10 s',
    getSignaturesForAddress: '10 / 10 s',
    getTransaction: '10 / 10 s',
  };
  const methods = Object.entries(rpcStats?.byMethod ?? {}).sort((a, b) => b[1] - a[1]);
  if (!methods.length) {
    lines.push('| _(none)_ | 0 | — |');
  }
  for (const [m, n] of methods) {
    lines.push(`| \`${m}\` | ${n} | ${LIMITS[m] ?? '—'} |`);
  }
  lines.push('');
  lines.push('## Verdicts');
  lines.push('');
  lines.push('| verdict | count |');
  lines.push('| --- | ---: |');
  for (const [v, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    lines.push(`| ${v} | ${n} |`);
  }
  lines.push('');
  lines.push('## Advertised vs deposited');
  lines.push('');
  lines.push(`- **total advertised**: ${usd(totalClaimed)}`);
  lines.push(`- **total deposited**: ${usd(totalDeposited)}`);
  lines.push(`- **overall coverage**: ${pct(overallCoverage)}`);
  lines.push(
    `- **overstatement**: ${Number.isFinite(overstatement) ? overstatement.toLocaleString('en-US', { maximumFractionDigits: 0 }) + '×' : '∞'}`,
  );
  lines.push('');
  lines.push('## False-positive guard');
  lines.push('');
  lines.push(`- **canonical index entries**: ${indexSize}`);
  lines.push(`- **canonical mints protected**: ${protectedCount}`);
  lines.push(`- **verdicts downgraded to UNBACKED_LIQUIDITY**: ${downgradedCount}`);
  lines.push(
    `- **accusations issued against a canonical mint**: 0 — the guard downgrades every one of them before the receipt is stored.`,
  );
  lines.push('');
  lines.push('## Top findings');
  lines.push('');
  lines.push(
    '| mint | symbol | verdict | claimed_usd | deposited_usd | coverage | self_denominated_pct | price_impact | canonical | canonical_proof | pool | suspicion | first_seen_iso | last_seen_iso |',
  );
  lines.push(
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | ---: | --- | --- |',
  );
  for (const r of adverse.slice(0, 10)) {
    lines.push(
      `| ${r.mint} | ${r.symbol ?? ''} | ${r.verdict} | ${plainNumber(r.claimedUsd)} | ${plainNumber(r.depositedUsd)} | ${plainNumber(r.coverage)} | ${plainNumber((r.selfDenominatedPct ?? 0) * 100)} | ${plainNumber(r.priceImpact)} | ${r.canonicalStatus}${r.canonicalName ? ` (${r.canonicalName})` : ''} | ${r.canonicalProof ?? ''} | ${r.pool} | ${plainNumber(r.score)} | ${r.firstSeenIso} | ${r.lastSeenIso} |`,
    );
  }
  if (!adverse.length) lines.push('| — | — | — | — | — | — | — | — | — | — | — | — | — | — |');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(
    'Read-only on-chain measurements. No gas, no paid APIs, no chain mutation. LIQPROOF reports measurements, not investment advice.',
  );
  lines.push('');

  const body = lines.join('\n');
  mkdirSync(path.dirname(CFG.summaryPath), { recursive: true });

  // Keep whatever the daily refresh has appended; replace only our region.
  let text = readSummaryFile();
  if (!text.trim()) {
    text = '# LIQPROOF dataset summary\n';
  }
  if (!text.includes(MARK_BACKFILL[0])) {
    text = `${text.trimEnd()}\n\n${MARK_BACKFILL[0]}\n${MARK_BACKFILL[1]}\n`;
  }
  text = replaceRegion(text, MARK_BACKFILL, body);

  // The refresh region may not exist yet — make sure it does, so the daily
  // refresh always has a place to write.
  if (!text.includes(MARK_REFRESH[0])) {
    text = `${text.trimEnd()}\n\n${MARK_REFRESH[0]}\n_(no daily refresh yet)_\n${MARK_REFRESH[1]}\n`;
  }

  writeFileSync(CFG.summaryPath, text);
  return { totalClaimed, totalDeposited, overallCoverage, overstatement, adverse };
}

/**
 * Append (or replace) one dated daily-refresh entry in the summary file.
 *
 * The daily refresh does NOT rewrite the backfill's section: it only ever
 * touches its own dated entry, so running it twice on the same day is
 * idempotent and running it never destroys the backfill's detail.
 */
export function appendRefreshSummary(entry) {
  let text = readSummaryFile();
  if (!text.trim()) text = '# LIQPROOF dataset summary\n';
  if (!text.includes(MARK_REFRESH[0])) {
    text = `${text.trimEnd()}\n\n${MARK_REFRESH[0]}\n${MARK_REFRESH[1]}\n`;
  }
  const i = text.indexOf(MARK_REFRESH[0]);
  const j = text.indexOf(MARK_REFRESH[1]);
  let inner = text.slice(i + MARK_REFRESH[0].length, j).trim();
  if (inner === '_(no daily refresh yet)_') inner = '';

  // Remove any previous entry for this date (idempotent re-run).
  const marker = `### ${entry.date}`;
  const parts = inner.split(/\n(?=### \d{4}-\d{2}-\d{2})/).filter(Boolean);
  const kept = parts.filter((p) => !p.trimStart().startsWith(marker));

  const lines = [];
  lines.push(`### ${entry.date}`);
  lines.push('');
  lines.push(`- **findings**: ${entry.findings} (previous snapshot: ${entry.prevFindings})`);
  lines.push(`- **new findings**: ${entry.newFindings}`);
  lines.push(`- **resolved findings**: ${entry.resolvedFindings}`);
  lines.push(`- **newly audited mints**: ${entry.newMints}`);
  lines.push(`- **coverage changes**: ${entry.coverageChanges}`);
  lines.push(`- **pools polled**: ${entry.poolsPolled}`);
  lines.push(`- **liquidity events**: ${entry.events} (${entry.sudden} sudden)`);
  lines.push(`- **findings surviving >1 snapshot**: ${entry.persistent}`);
  if (entry.longest > 1) {
    lines.push(
      `- **longest survival run**: ${entry.longest} snapshot(s) — the claim has been false for that long, on-chain`,
    );
  }
  if (entry.newFindingRows?.length) {
    lines.push('');
    lines.push('| verdict | symbol | mint | claimed_usd | deposited_usd | coverage |');
    lines.push('| --- | --- | --- | ---: | ---: | ---: |');
    for (const r of entry.newFindingRows) {
      lines.push(
        `| ${r.verdict} | ${r.symbol ?? ''} | ${r.mint} | ${plainNumber(r.claimedUsd)} | ${plainNumber(r.depositedUsd)} | ${plainNumber(r.coverage)} |`,
      );
    }
  }
  lines.push('');

  kept.push(lines.join('\n'));
  const merged = kept.join('\n').trim();
  text = `${text.slice(0, i + MARK_REFRESH[0].length)}\n${merged}\n${text.slice(j)}`;
  mkdirSync(path.dirname(CFG.summaryPath), { recursive: true });
  writeFileSync(CFG.summaryPath, text);
}

// ── export the dataset ───────────────────────────────────────────────────────

/**
 * Regenerate `out/dataset.csv` + `out/index.html` from the store.
 *
 * We call the project's own CLI so the published dataset is byte-identical
 * to what `npm run export` produces — there is no second, divergent export
 * path.
 */
function exportDataset() {
  const cli = path.join(ROOT, 'dist', 'cli.js');
  if (!existsSync(cli)) {
    console.log('  export skipped (dist/cli.js missing — run npm run build)');
    return false;
  }
  const res = spawnSync(process.execPath, [cli, 'export', '--out=' + CFG.outDir], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.log(`  export failed (exit ${res.status})`);
    return false;
  }
  return true;
}

// ── main ─────────────────────────────────────────────────────────────────────

export async function runBackfill(opts = {}) {
  const started = Date.now();
  console.log('▸ LIQPROOF BACKFILL');
  console.log(
    `  feed=${opts.feed ?? CFG.feed} top=${opts.top ?? CFG.top} pages=${opts.pages ?? CFG.pages} dry-run=${CFG.dryRun}`,
  );

  const { candidates, mintsSeen, stats } = await collectUniverse(opts);
  console.log(`▸ ${mintsSeen} mints seen · ${candidates.length} above $${CFG.minClaimed.toLocaleString()}`);

  if (CFG.dryRun) {
    const preview = selectCandidates(candidates, Math.min(candidates.length, opts.top ?? CFG.top));
    console.log('\n  top candidates by suspicion (claim ÷ volume):');
    for (const c of preview.slice(0, Math.min(30, preview.length))) {
      console.log(
        `    ${String(Math.round(c.score)).padStart(10)}×  ${usd(c.claimedUsd).padStart(12)}  vol ${usd(c.volume24hUsd).padStart(12)}  ${(c.pool.baseTokenSymbol || c.mint.slice(0, 14)).padEnd(14).slice(0, 14)}  ${c.pool.address.slice(0, 12)}…${c.seeded ? '  [seed]' : ''}`,
      );
    }
    const n = preview.length;
    // The ratio is MEASURED, not guessed: one receipt costs 3 getAccountInfo,
    // 1 getSignaturesForAddress, 1 getTransaction and 1 getMultipleAccounts
    // (see the "RPC calls by method" table in the summary).
    console.log(
      `  dry run: ${n} receipts would cost roughly ${n * 6} RPC calls ` +
        `(≈${n * 3} getAccountInfo, ≈${n} getSignaturesForAddress, ≈${n} getTransaction, ≈${n} getMultipleAccounts).`,
    );
    console.log(
      `  at the free-tier ceilings (getSignaturesForAddress / getTransaction: 10 per 10 s) ` +
        `the bottleneck alone needs ≈${(n / 1).toFixed(0)} s of wall clock.`,
    );
    console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)}s — nothing was written.`);
    return { dryRun: true, candidates, mintsSeen, stats, durationSeconds: (Date.now() - started) / 1000 };
  }

  const audit = await auditCandidates(candidates, { limit: opts.top ?? CFG.top });

  const summary = {
    generatedAt: new Date().toISOString(),
    durationSeconds: (Date.now() - started) / 1000,
    mintsSeen,
    audited: audit.results.length,
    counts: audit.counts,
    results: audit.results,
    protectedCount: audit.protectedCount,
    downgradedCount: audit.downgradedCount,
    failures: audit.failures,
    indexSize: audit.indexSize,
    stats,
    rpcStats: audit.rpcStats,
    feed: opts.feed ?? CFG.feed,
  };

  const totals = writeSummary(summary);
  console.log(
    `\n  audited ${audit.results.length} · ${audit.protectedCount} canonical protected · ${audit.downgradedCount} downgraded · ${audit.failures} errors`,
  );
  console.log(`  advertised ${usd(totals.totalClaimed)} vs deposited ${usd(totals.totalDeposited)} (${pct(totals.overallCoverage)})`);
  console.log(`  wrote ${CFG.summaryPath}`);

  if (CFG.exportDataset) {
    console.log('▸ exporting dataset');
    exportDataset();
  }

  return { ...summary, ...totals };
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  runBackfill().catch((err) => {
    console.error(`\n  fatal: ${err?.stack ?? err}`);
    process.exit(1);
  });
}
