#!/usr/bin/env node
/**
 * survival-miner.mjs — watch tracked pools and publish liquidity SURVIVAL /
 * DRAIN receipts over time.
 *
 * WHAT THIS DOES
 *   1. Builds the TRACKED SET from two places we already trust:
 *        A. the local sqlite store (`.liqproof/liqproof.db`, table `pools`)
 *           — every pool LIQPROOF has ever audited;
 *        B. `data/verified-impersonators.json` — every pool we have already
 *           convicted, which are exactly the pools worth watching for the
 *           moment the money leaves.
 *   2. Every poll reads the QUOTE-SIDE vault balance of every tracked pool
 *      straight from the chain and converts it to USD. After the first poll
 *      the vault addresses are known, so a poll is ONE `getMultipleAccounts`
 *      call per 100 pools — the cheapest read the chain offers.
 *   3. Compares each reading with the previous one and emits:
 *        LIQUIDITY_REMOVED  — the deposit fell by more than the threshold
 *                              (default: 20% relative OR $1,000 absolute,
 *                               whichever is SMALLER, so small pools need a
 *                               small absolute drop and huge pools need a
 *                               small relative one).
 *        LIQUIDITY_RESTORED — the deposit came back by more than 50% of the
 *                              amount that had been removed.
 *      A fall of more than 50% inside ONE poll interval is flagged SUDDEN:
 *      that is the drain signature, and for a sudden fall we go back to the
 *      chain and name the transaction that emptied the pool.
 *   4. Appends one row per pool per poll to `data/survival-timeline.json`.
 *
 * WHY IT EXISTS
 *   A receipt is a snapshot: it proves what one pool looked like at one
 *   moment. The product's real claim is longitudinal — "we watched this pool
 *   and the money left" — and that claim only has evidence if somebody keeps
 *   watching. This script is that somebody. It is the difference between a
 *   scanner and a forensic record.
 *
 * COST: zero. One free public RPC batch per poll, plus keyless HTTP for
 *       prices and claims. No gas, no signing, no wallet, ever.
 *
 * USAGE
 *   node scripts/survival-miner.mjs --once
 *   node scripts/survival-miner.mjs --every=15m --limit=25
 *   node scripts/survival-miner.mjs --pool=<pool address> --once
 *   node scripts/survival-miner.mjs --mint=<mint> --once
 *
 * FLAGS
 *   --pool=<address>     watch only this pool
 *   --mint=<mint>        watch only the pools of this mint
 *   --every=15m          poll interval (s / m / h / d)
 *   --once               one sweep, then exit
 *   --limit=N            watch at most N pools per sweep
 *   --out=<path>         timeline file (default data/survival-timeline.json)
 *   --db=<path>          sqlite store (default .liqproof/liqproof.db)
 *   --rel-drop=0.2       relative drop threshold (default 0.2)
 *   --abs-drop=1000      absolute drop threshold in USD (default 1000)
 *   --restore=0.5        restore threshold, fraction of the loss (default 0.5)
 *   --no-signature       never look up drain transaction signatures
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

// ── tiny helpers ─────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function parseDuration(input) {
  const s = String(input ?? '').trim().toLowerCase();
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h|d)?$/.exec(s);
  if (!m) return 15 * 60_000;
  const n = Number(m[1]);
  const unit = m[2] ?? 'm';
  const mult = unit === 's' ? 1000 : unit === 'h' ? 3_600_000 : unit === 'd' ? 86_400_000 : 60_000;
  return Math.max(1000, n * mult);
}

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

// ── configuration ────────────────────────────────────────────────────────────

const args = parseArgs(process.argv.slice(2));

const CFG = {
  out: args.out ? path.resolve(String(args.out)) : path.join(ROOT, 'data', 'survival-timeline.json'),
  db: args.db ? path.resolve(String(args.db)) : path.join(ROOT, '.liqproof', 'liqproof.db'),
  everyMs: parseDuration(args.every ?? '15m'),
  limit: args.limit ? Math.max(1, Number(args.limit)) : Infinity,
  relDrop: Number(args['rel-drop'] ?? 0.2),
  absDrop: Number(args['abs-drop'] ?? 1000),
  restoreFrac: Number(args.restore ?? 0.5),
  once: !!args.once,
  poolFilter: args.pool ? String(args.pool) : null,
  mintFilter: args.mint ? String(args.mint) : null,
  wantSignature: !args['no-signature'],
  verbose: !!args.verbose,
};

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WSOL = 'So11111111111111111111111111111111111111112';

// ── RPC client with explicit per-method token buckets ───────────────────────
//
// MEASURED FREE-TIER LIMITS (authoritative, 10 second window):
//
//   getSlot                   150 / 10s
//   getAccountInfo             50 / 10s
//   getMultipleAccounts        50 / 10s   (up to 100 addresses per call)
//   getTokenAccountsByOwner    10 / 10s   (indexed method)
//   getSignaturesForAddress    10 / 10s
//   getTransaction             10 / 10s   (the hard bottleneck)
//
// The buckets below are deliberately set BELOW the published ceilings so a
// shared IP (CI runners, NAT, an office) never trips the limiter. Every
// method gets its OWN bucket: the node meters per method, so a budget spent
// on `getMultipleAccounts` never eats into `getTransaction`'s budget.
//
// We also never send `commitment` — several methods answer HTTP 413 when it
// is present — and `getProgramAccounts` is banned outright (375 MB payload).
const BUCKET_LIMITS = {
  getSlot: 140,
  getAccountInfo: 45,
  getMultipleAccounts: 40,
  getTokenAccountsByOwner: 9,
  getSignaturesForAddress: 9,
  getTransaction: 9,
};

const ENDPOINTS = {
  mainnet: 'https://api.mainnet-beta.solana.com',
  tatum: 'https://solana-mainnet.gateway.tatum.io',
};

// Which endpoint may serve which method (measured):
//   tatum: getTokenAccountsByOwner and getSignaturesForAddress are PAID ONLY
//   tatum: getTransaction works but is throttled to ~5 req/min
// so those three methods go to mainnet only.
const METHOD_ENDPOINTS = {
  getSlot: ['mainnet', 'tatum'],
  getAccountInfo: ['mainnet', 'tatum'],
  getMultipleAccounts: ['mainnet', 'tatum'],
  getTokenAccountsByOwner: ['mainnet'],
  getSignaturesForAddress: ['mainnet'],
  getTransaction: ['mainnet'],
};

class TokenBucket {
  constructor(limit, windowMs = 10_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.stamps = [];
  }

  async take(n = 1) {
    for (;;) {
      const now = Date.now();
      while (this.stamps.length && now - this.stamps[0] >= this.windowMs) this.stamps.shift();
      if (this.stamps.length + n <= this.limit) {
        for (let i = 0; i < n; i++) this.stamps.push(now);
        return;
      }
      const waitMs = this.windowMs - (now - this.stamps[0]) + 25;
      await sleep(Math.max(40, waitMs));
    }
  }
}

class MinerRpc {
  constructor() {
    this.buckets = new Map();
    this.stats = { calls: 0, byMethod: {}, http429: 0, retries: 0 };
    this.id = 1;
    this.blocked = new Map();
  }

  bucket(method) {
    let b = this.buckets.get(method);
    if (!b) {
      b = new TokenBucket(BUCKET_LIMITS[method] ?? 8);
      this.buckets.set(method, b);
    }
    return b;
  }

  async call(method, params = []) {
    await this.bucket(method).take(1);
    const hosts = METHOD_ENDPOINTS[method] ?? ['mainnet'];
    let lastErr = null;

    for (let attempt = 0; attempt <= 5; attempt++) {
      const host = hosts[attempt % hosts.length];
      const endpoint = ENDPOINTS[host];
      const blockedUntil = this.blocked.get(endpoint) ?? 0;
      if (blockedUntil > Date.now()) await sleep(blockedUntil - Date.now() + 25);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent': 'liqproof-survival-miner/0.1 (+read-only on-chain receipts)',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: this.id++, method, params }),
        });

        if (res.status === 429) {
          this.stats.http429++;
          const retryAfter = Number(res.headers.get('retry-after') ?? 0);
          const wait = retryAfter > 0 ? retryAfter * 1000 : 750 * 2 ** attempt;
          this.blocked.set(endpoint, Date.now() + wait);
          await sleep(wait);
          this.stats.retries++;
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} on ${method}`);

        const json = await res.json();
        if (json?.error) {
          const code = Number(json.error.code);
          if (code === 429 || code === -32005) {
            this.stats.http429++;
            this.blocked.set(endpoint, Date.now() + 750 * 2 ** attempt);
            await sleep(750 * 2 ** attempt);
            this.stats.retries++;
            continue;
          }
          throw new Error(`${method}: ${json.error.message ?? 'rpc error'}`);
        }
        this.stats.calls++;
        this.stats.byMethod[method] = (this.stats.byMethod[method] ?? 0) + 1;
        return json.result;
      } catch (err) {
        lastErr = err;
        this.stats.retries++;
        await sleep(400 * 2 ** Math.min(attempt, 4));
      }
    }
    throw lastErr ?? new Error(`${method}: exhausted retries`);
  }

  async getMultipleAccounts(addresses) {
    // 100 addresses per call is the measured maximum and the fastest shape.
    const out = [];
    for (let i = 0; i < addresses.length; i += 100) {
      const chunk = addresses.slice(i, i + 100);
      const res = await this.call('getMultipleAccounts', [chunk, { encoding: 'base64' }]);
      out.push({ slot: res?.context?.slot ?? 0, values: res?.value ?? [] });
    }
    return out;
  }
}

// ── on-chain helpers ─────────────────────────────────────────────────────────

/** Read one account out of a `getMultipleAccounts` batch. */
function readAccount(acc) {
  if (!acc) return null;
  const b64 = acc.data?.[0];
  const lamports = Number(acc.lamports ?? 0);
  if (!b64) return { amount: 0, raw: '0', dataLen: 0, lamports, isToken: false };
  const buf = Buffer.from(b64, 'base64');
  const dataLen = buf.length;
  // An SPL token account stores its amount as a u64 at offset 64.
  const isToken = dataLen >= 72;
  const amount = isToken ? Number(buf.readBigUInt64LE(64)) : 0;
  return { amount, raw: String(amount), dataLen, lamports, isToken };
}

/** Rent-exempt minimum for an account of `dataLen` bytes (Solana formula). */
function rentExemptMinimum(dataLen) {
  return 890_880 + dataLen * 6_960;
}

// ── project modules (built output of src/, see `npm run build`) ──────────────

let src = null;
async function loadSrc() {
  if (src) return src;
  const missing = ['rpc.js', 'vaults.js', 'sources.js', 'canonical.js', 'store.js'].filter(
    (f) => !existsSync(path.join(ROOT, 'dist', f)),
  );
  if (missing.length) {
    console.error(
      `\n  dist/ is missing (${missing.join(', ')}). Build it first:\n    npm run build\n`,
    );
    process.exit(1);
  }
  const [sources, canonical, store, vaults] = await Promise.all([
    import('../dist/sources.js'),
    import('../dist/canonical.js'),
    import('../dist/store.js'),
    import('../dist/vaults.js'),
  ]);
  src = { sources, canonical, store, vaults };
  return src;
}

// ── tracked set ──────────────────────────────────────────────────────────────

/**
 * Read the tracked pools.
 *
 * Three sources, merged by pool address:
 *   - the sqlite store: every pool LIQPROOF has audited;
 *   - `data/verified-impersonators.json`: every pool we convicted, with the
 *     vault addresses already known (so those pools cost zero discovery);
 *   - `data/survival-timeline.json`: every pool this miner has ever polled.
 *
 * The third source matters on CI: the sqlite store lives in `.liqproof/`,
 * which is NOT committed, so a fresh runner starts with an empty database.
 * The timeline IS committed, so it is what lets a daily run keep watching
 * the same pools — and it already knows every vault address, so a warm
 * timeline costs one `getMultipleAccounts` call per 100 pools.
 */
async function collectTracked(limitOverride) {
  const pools = new Map();

  // A. sqlite store
  try {
    const { DatabaseSync } = await import('node:sqlite');
    if (existsSync(CFG.db)) {
      const db = new DatabaseSync(CFG.db);
      try {
        const rows = db
          .prepare('SELECT address, mint, dex, claimed_usd, last_seen FROM pools')
          .all();
        for (const r of rows) {
          if (!r?.address || !r?.mint) continue;
          pools.set(r.address, {
            address: r.address,
            mint: r.mint,
            dex: r.dex ?? '',
            claimedUsd: Number(r.claimed_usd ?? 0),
            lastSeen: Number(r.last_seen ?? 0),
            source: 'store',
          });
        }
      } finally {
        db.close();
      }
    }
  } catch (err) {
    console.log(`  store unavailable (${err.message}) — continuing with the registry`);
  }

  // B. verified impersonators (with vault addresses already known)
  const regPath = path.join(ROOT, 'data', 'verified-impersonators.json');
  if (existsSync(regPath)) {
    try {
      const reg = JSON.parse(readFileSync(regPath, 'utf8'));
      for (const r of reg.results ?? []) {
        if (!r?.pool || !r?.mint) continue;
        const quote = (r.vaults ?? []).find((v) => v.side === 'quote');
        const existing = pools.get(r.pool);
        const entry = existing ?? {
          address: r.pool,
          mint: r.mint,
          dex: '',
          claimedUsd: 0,
          lastSeen: 0,
          source: 'verified-impersonators',
        };
        entry.claimedUsd = entry.claimedUsd || Number(r.claimed ?? r.liquidity ?? 0);
        if (quote) {
          entry.vaultAddress = quote.address;
          entry.quoteMint = quote.mint;
          entry.decimals = Number(quote.decimals ?? 0);
          entry.baseMint = r.mint;
        }
        pools.set(r.pool, entry);
      }
    } catch (err) {
      console.log(`  verified-impersonators.json unreadable (${err.message})`);
    }
  }

  // C. the survival timeline — every pool this miner has ever polled.
  //
  // This is the source that survives a wiped machine: the sqlite store is
  // disposable, the timeline is not. It also carries the vault address, so
  // a pool that is already in the timeline never needs discovery again.
  const timelinePath = path.join(ROOT, 'data', 'survival-timeline.json');
  if (existsSync(timelinePath)) {
    try {
      const timeline = JSON.parse(readFileSync(timelinePath, 'utf8'));
      for (const [address, st] of Object.entries(timeline.state?.pools ?? {})) {
        if (!address) continue;
        const mint = st.baseMint ?? st.mint ?? '';
        const existing = pools.get(address);
        const entry = existing ?? {
          address,
          mint,
          dex: '',
          claimedUsd: Number(st.claimedUsd ?? 0),
          lastSeen: Date.parse(st.lastTs ?? '') || 0,
          source: 'timeline',
        };
        entry.mint = entry.mint || mint;
        entry.claimedUsd = entry.claimedUsd || Number(st.claimedUsd ?? 0);
        if (!entry.lastSeen) entry.lastSeen = Date.parse(st.lastTs ?? '') || 0;
        entry.vaultAddress = entry.vaultAddress ?? st.vaultAddress;
        entry.quoteMint = entry.quoteMint ?? st.quoteMint;
        entry.decimals = entry.decimals ?? st.decimals;
        entry.baseMint = entry.baseMint ?? st.baseMint;
        entry.nativeSol = entry.nativeSol ?? !!st.nativeSol;
        entry.quotePriceUsd = entry.quotePriceUsd ?? st.quotePriceUsd ?? 0;
        pools.set(address, entry);
      }
    } catch (err) {
      console.log(`  survival-timeline.json unreadable (${err.message})`);
    }
  }

  let list = [...pools.values()];

  if (CFG.poolFilter) list = list.filter((p) => p.address === CFG.poolFilter);
  if (CFG.mintFilter) list = list.filter((p) => p.mint === CFG.mintFilter);

  // Most recently seen first, then the biggest claims: those are the pools
  // whose survival actually matters.
  list.sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || b.claimedUsd - a.claimedUsd);
  const limit = limitOverride ?? CFG.limit;
  if (Number.isFinite(limit)) list = list.slice(0, limit);

  return list;
}

// ── vault discovery ──────────────────────────────────────────────────────────

/**
 * Find the quote-side vault of a pool we have not seen before.
 *
 * Cost: ONE `getTokenAccountsByOwner` call (the pool owns its vaults), plus
 * one keyless HTTP call for the aggregator row that tells us which mint is
 * the quote side. The result is cached in the timeline state file, so this
 * cost is paid once per pool, ever.
 *
 * NOTE on the parameter shape: `getTokenAccountsByOwner` takes
 * `[owner, {mint?, programId?}, {encoding}]` — the encoding goes in the
 * THIRD slot, and `commitment` is omitted on purpose (some endpoints answer
 * HTTP 413 when it is present).
 */
async function discoverPool(rpc, pool, state) {
  const cached = state.pools?.[pool.address];
  if (cached?.vaultAddress || cached?.nativeSol) {
    pool.vaultAddress = cached.vaultAddress;
    pool.quoteMint = cached.quoteMint;
    pool.decimals = cached.decimals;
    pool.baseMint = cached.baseMint ?? pool.mint;
    pool.nativeSol = !!cached.nativeSol;
    pool.quotePriceUsd = cached.quotePriceUsd ?? 0;
    return;
  }

  const { sources } = await loadSrc();

  // 1. the aggregator row for this pool (claim, dex, quote mint, quote price)
  try {
    const pairs = await sources.dexscreenerPairs(pool.mint);
    const row = pairs.find((p) => p.address === pool.address) ?? null;
    if (row) {
      pool.dex = pool.dex || row.dexId;
      pool.claimedUsd = pool.claimedUsd || Number(row.reportedLiquidityUsd ?? 0);
      pool.quoteMint = row.quoteTokenAddress || pool.quoteMint;
      pool.quotePriceUsd = Number(row.quotePriceUsd ?? 0);
      pool.baseMint = row.baseTokenAddress || pool.mint;
    } else {
      const gt = await sources.geckoTerminalPools(pool.mint);
      const grow = gt.find((p) => p.address === pool.address) ?? null;
      if (grow) {
        pool.dex = pool.dex || grow.dexId;
        pool.claimedUsd = pool.claimedUsd || Number(grow.reportedLiquidityUsd ?? 0);
        pool.quoteMint = grow.quoteTokenAddress || pool.quoteMint;
        pool.quotePriceUsd = Number(grow.quotePriceUsd ?? 0);
        pool.baseMint = grow.baseTokenAddress || pool.mint;
      }
    }
  } catch {
    /* the claim is optional; the chain reading is not */
  }

  // 2. the token accounts the pool owns.
  let accounts = [];
  try {
    const filter = pool.quoteMint ? { mint: pool.quoteMint } : {};
    const res = await rpc.call('getTokenAccountsByOwner', [
      pool.address,
      filter,
      { encoding: 'jsonParsed' },
    ]);
    accounts = res?.value ?? [];
  } catch (err) {
    console.log(`    discovery failed for ${pool.address.slice(0, 12)}… (${err.message})`);
    return;
  }

  const parsed = [];
  for (const acc of accounts) {
    const info = acc?.account?.data?.parsed?.info;
    if (!info?.mint) continue;
    parsed.push({
      address: acc.pubkey,
      mint: info.mint,
      amount: Number(info.tokenAmount?.amount ?? 0),
      decimals: Number(info.tokenAmount?.decimals ?? 0),
      uiAmount: Number(info.tokenAmount?.uiAmountString ?? info.tokenAmount?.uiAmount ?? 0),
    });
  }

  let quote = null;
  if (pool.quoteMint) {
    const cands = parsed.filter((a) => a.mint === pool.quoteMint);
    quote = cands.sort((a, b) => b.amount - a.amount)[0] ?? null;
  }
  if (!quote) {
    // Fall back: the quote side is the vault that is NOT the base token.
    const cands = parsed.filter((a) => a.mint !== (pool.baseMint ?? pool.mint));
    quote = cands.sort((a, b) => b.amount - a.amount)[0] ?? null;
  }

  if (quote) {
    pool.vaultAddress = quote.address;
    pool.quoteMint = quote.mint;
    pool.decimals = quote.decimals;
    pool.baseMint = pool.baseMint ?? pool.mint;
  } else {
    // No SPL quote vault: the pool may hold native SOL. We read the pool
    // account's lamports instead and subtract the rent-exempt minimum.
    pool.nativeSol = true;
    pool.quoteMint = pool.quoteMint || WSOL;
    pool.baseMint = pool.baseMint ?? pool.mint;
  }
}

// ── timeline file ────────────────────────────────────────────────────────────

function readTimeline(file) {
  if (!existsSync(file)) {
    return { version: 1, updatedAt: null, rows: [], events: [], state: { pools: {} } };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return {
      version: 1,
      updatedAt: parsed.updatedAt ?? null,
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      state: parsed.state && typeof parsed.state === 'object' ? parsed.state : { pools: {} },
    };
  } catch {
    return { version: 1, updatedAt: null, rows: [], events: [], state: { pools: {} } };
  }
}

function writeTimeline(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, file);
}

// ── drain signature lookup ───────────────────────────────────────────────────

/**
 * Find the transaction that emptied a pool.
 *
 * We ask for the pool's recent signatures (10/10s) and read the candidates
 * one by one (10/10s), looking for the transaction whose post-balance of our
 * quote vault is far below its pre-balance. This is the same evidence the
 * flagship BAT receipt carries: a drain with a signature a reader can open.
 *
 * Bounded on purpose: at most 12 transactions, because the free tier gives
 * us ten per ten seconds and a miner that stalls is worse than a miner that
 * says "signature not found".
 */
async function findDrainSignature(rpc, pool, vaultAddress, dropUsd) {
  if (!CFG.wantSignature || !vaultAddress) return null;
  let sigs = [];
  try {
    sigs = await rpc.call('getSignaturesForAddress', [pool.address, { limit: 25 }]);
  } catch {
    return null;
  }
  if (!Array.isArray(sigs) || !sigs.length) return null;

  let best = null;
  let examined = 0;
  for (const s of sigs.slice(0, 12)) {
    if (!s?.signature) continue;
    examined++;
    let tx = null;
    try {
      tx = await rpc.call('getTransaction', [
        s.signature,
        { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
      ]);
    } catch {
      continue;
    }
    const meta = tx?.meta;
    if (!meta) continue;
    const keys = src.vaults.accountKeyMap(tx);
    const indexOf = (list) => {
      const map = new Map();
      for (const b of list ?? []) {
        const addr = keys[b.accountIndex];
        if (!addr) continue;
        map.set(addr, Number(b.uiTokenAmount?.amount ?? 0));
      }
      return map;
    };
    const pre = indexOf(meta.preTokenBalances);
    const post = indexOf(meta.postTokenBalances);
    if (!pre.has(vaultAddress)) continue;
    const before = pre.get(vaultAddress) ?? 0;
    const after = post.get(vaultAddress) ?? 0;
    const delta = before - after;
    if (delta <= 0) continue;
    if (!best || delta > best.delta) {
      best = {
        signature: s.signature,
        slot: tx.slot ?? s.slot ?? 0,
        blockTime: tx.blockTime ?? s.blockTime ?? null,
        deltaRaw: delta,
        deltaUsd: dropUsd ?? 0,
      };
    }
  }
  if (best) best.examined = examined;
  return best;
}

// ── the sweep ────────────────────────────────────────────────────────────────

/**
 * One polling sweep.
 *
 * `opts.limit` caps how many tracked pools are polled (the daily refresh
 * passes a small one so it never blows the RPC budget) and `opts.out` says
 * where the append-only timeline is written. Both default to the CLI
 * configuration, so `node scripts/survival-miner.mjs` is unaffected.
 */
async function sweep(rpc, timeline, opts = {}) {
  const started = Date.now();
  await loadSrc();
  const tracked = await collectTracked(opts.limit);
  console.log(`▸ tracked pools: ${tracked.length}`);

  // ── discovery (only for pools we have never read) ────────────────────────
  let discovered = 0;
  for (const pool of tracked) {
    const known = timeline.state.pools?.[pool.address];
    const wasKnown = !!(known?.vaultAddress || known?.nativeSol);
    await discoverPool(rpc, pool, timeline.state);
    if (!wasKnown && (pool.vaultAddress || pool.nativeSol)) {
      discovered++;
      if (discovered % 10 === 0) process.stdout.write(`  discovered ${discovered}\n`);
    }
    await sleep(120);
  }
  if (discovered) console.log(`  discovered ${discovered} new pool vaults`);

  // ── poll: one getMultipleAccounts batch per 100 vaults ────────────────────
  const readable = tracked.filter((p) => p.vaultAddress || p.nativeSol);
  const addresses = readable.map((p) => p.vaultAddress ?? p.address);
  const batches = await rpc.getMultipleAccounts(addresses);

  const balances = new Map();
  let slot = 0;
  let cursor = 0;
  for (const batch of batches) {
    slot = Math.max(slot, batch.slot ?? 0);
    for (let i = 0; i < batch.values.length; i++) {
      const addr = addresses[cursor++];
      if (!addr) break;
      balances.set(addr, readAccount(batch.values[i]));
    }
  }

  // ── prices ───────────────────────────────────────────────────────────────
  const { sources } = await loadSrc();
  const priceCache = new Map();
  async function quotePrice(quoteMint, aggregatorPrice, baseMint) {
    if (!quoteMint) return 0;
    if (!priceCache.has(quoteMint)) {
      let p = 0;
      try {
        p = await sources.quoteTokenPriceUsd(quoteMint, aggregatorPrice, baseMint);
      } catch {
        p = 0;
      }
      priceCache.set(quoteMint, p);
    }
    return priceCache.get(quoteMint);
  }

  // ── compare with the previous reading, emit events ───────────────────────
  const now = new Date();
  const ts = now.toISOString();
  const rows = [];
  const newEvents = [];
  let suddenCount = 0;

  for (const pool of readable) {
    const addr = pool.vaultAddress ?? pool.address;
    const acc = balances.get(addr);
    if (!acc) continue;

    let quoteAmount = 0;
    if (pool.nativeSol) {
      const dataLen = acc.dataLen ?? 0;
      const spendable = Math.max(0, Number(acc.lamports ?? 0) - rentExemptMinimum(dataLen));
      quoteAmount = spendable / 1e9;
    } else {
      quoteAmount = acc.amount / 10 ** (pool.decimals ?? 0);
    }

    const price = await quotePrice(pool.quoteMint, pool.quotePriceUsd, pool.baseMint ?? pool.mint);
    const depositedUsd = quoteAmount * price;
    const claimedUsd = pool.claimedUsd ?? 0;
    const coverage = claimedUsd > 0 ? depositedUsd / claimedUsd : 0;

    rows.push({
      pool: pool.address,
      mint: pool.mint,
      ts,
      depositedUsd,
      claimedUsd,
      coverage,
    });

    const st = timeline.state.pools?.[pool.address] ?? {};
    const prev = typeof st.lastDepositedUsd === 'number' ? st.lastDepositedUsd : undefined;

    if (prev !== undefined && prev > 0) {
      const drop = prev - depositedUsd;
      const threshold = Math.min(prev * CFG.relDrop, CFG.absDrop);
      const ratio = drop / prev;

      if (st.drop) {
        // We are inside a removal episode: track the low-water mark and watch
        // for a restore.
        if (depositedUsd < st.drop.to) st.drop.to = depositedUsd;
        const recovered = depositedUsd - st.drop.to;
        const needed = CFG.restoreFrac * (st.drop.from - st.drop.to);
        if (needed > 0 && recovered > needed) {
          const ev = {
            pool: pool.address,
            mint: pool.mint,
            ts,
            kind: 'LIQUIDITY_RESTORED',
            from: st.drop.from,
            to: depositedUsd,
            deltaUsd: depositedUsd - st.drop.to,
            restoredFraction: (depositedUsd - st.drop.to) / (st.drop.from - st.drop.to),
            sudden: false,
          };
          newEvents.push(ev);
          st.drop = null;
        }
      } else if (drop > threshold) {
        const sudden = ratio > 0.5;
        const ev = {
          pool: pool.address,
          mint: pool.mint,
          ts,
          kind: 'LIQUIDITY_REMOVED',
          from: prev,
          to: depositedUsd,
          deltaUsd: -drop,
          dropFraction: ratio,
          sudden,
        };
        if (sudden) {
          suddenCount++;
          const sig = await findDrainSignature(rpc, pool, pool.vaultAddress, -drop);
          if (sig) {
            ev.signature = sig.signature;
            ev.slot = sig.slot;
            ev.blockTime = sig.blockTime ? new Date(sig.blockTime * 1000).toISOString() : null;
          }
        }
        newEvents.push(ev);
        st.drop = { from: prev, to: depositedUsd, ts, sudden };
      }
    }

    timeline.state.pools[pool.address] = {
      ...st,
      lastDepositedUsd: depositedUsd,
      lastTs: ts,
      lastSlot: slot,
      claimedUsd,
      quoteMint: pool.quoteMint,
      baseMint: pool.baseMint ?? pool.mint,
      vaultAddress: pool.vaultAddress,
      decimals: pool.decimals,
      nativeSol: !!pool.nativeSol,
      quotePriceUsd: pool.quotePriceUsd ?? 0,
      mint: pool.mint,
    };
  }

  // ── persist: rows are APPEND-ONLY, state is a checkpoint ─────────────────
  timeline.rows.push(...rows);
  timeline.events.push(...newEvents);
  timeline.updatedAt = ts;
  timeline.state.lastRunAt = ts;
  timeline.state.lastSlot = slot;
  writeTimeline(opts.out ?? CFG.out, timeline);

  // ── mirror the events into the sqlite store (best effort) ────────────────
  if (newEvents.length) {
    try {
      const { store } = await loadSrc();
      const st = new store.Store(CFG.db);
      try {
        for (const ev of newEvents) {
          st.insertEvent({
            mint: ev.mint,
            pool: ev.pool,
            slot: ev.slot ?? slot ?? 0,
            ts: Math.floor(Date.parse(ev.ts) / 1000),
            signature: ev.signature ?? '',
            kind: ev.kind,
            delta_usd: ev.deltaUsd ?? 0,
            deposited_usd: ev.to ?? 0,
          });
        }
      } finally {
        st.close();
      }
    } catch (err) {
      if (CFG.verbose) console.log(`  store mirror failed: ${err.message}`);
    }
  }

  // ── report ────────────────────────────────────────────────────────────────
  const covered = rows.filter((r) => r.claimedUsd > 0);
  const avgCoverage = covered.length
    ? covered.reduce((s, r) => s + r.coverage, 0) / covered.length
    : 0;
  console.log(
    `  polled ${readable.length}/${tracked.length} pools · ${rows.length} rows · avg coverage ${pct(avgCoverage)}`,
  );
  for (const ev of newEvents) {
    if (ev.kind === 'LIQUIDITY_REMOVED') {
      console.log(
        `  ▼ ${ev.kind}${ev.sudden ? ' (SUDDEN — drain signature)' : ''}  ${ev.pool.slice(0, 12)}…  ${usd(ev.from)} → ${usd(ev.to)}  (${pct(ev.dropFraction ?? 0)} gone)`,
      );
      if (ev.signature) console.log(`      tx ${ev.signature}`);
    } else {
      console.log(
        `  ▲ ${ev.kind}  ${ev.pool.slice(0, 12)}…  ${usd(ev.from)} → ${usd(ev.to)}  (${pct(ev.restoredFraction ?? 0)} of the loss returned)`,
      );
    }
  }
  if (!newEvents.length) console.log('  no liquidity events');
  console.log(
    `  rpc calls ${rpc.stats.calls} ${JSON.stringify(rpc.stats.byMethod)} · sweep ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );

  return { rows, events: newEvents, suddenCount };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const timeline = readTimeline(CFG.out);
  const rpc = new MinerRpc();
  await loadSrc();

  let stopping = false;
  const stop = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n  ${signal} — finishing this sweep and saving state…`);
  };
  process.on('SIGINT', () => stop('SIGINT (Ctrl-C)'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  console.log('▸ LIQPROOF SURVIVAL MINER');
  console.log(
    `  interval ${Math.round(CFG.everyMs / 1000)}s · threshold min(${pct(CFG.relDrop)} relative, ${usd(CFG.absDrop)} absolute) · restore ${pct(CFG.restoreFrac)}`,
  );

  for (;;) {
    try {
      await sweep(rpc, timeline);
    } catch (err) {
      console.log(`  sweep failed: ${err.message}`);
    }
    if (CFG.once || stopping) break;
    const wait = CFG.everyMs;
    const deadline = Date.now() + wait;
    while (!stopping && Date.now() < deadline) await sleep(Math.min(1000, deadline - Date.now()));
  }

  console.log(`  timeline: ${CFG.out}`);
  console.log(`  rows ${timeline.rows.length} · events ${timeline.events.length}`);
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main().catch((err) => {
    console.error(`\n  fatal: ${err?.stack ?? err}`);
    process.exit(1);
  });
}

export { sweep, collectTracked, readTimeline, writeTimeline, MinerRpc, CFG };
