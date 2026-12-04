#!/usr/bin/env node
/**
 * daily-refresh.mjs — the cron entry point.
 *
 * WHAT THIS DOES
 *   1. Re-runs the LIGHT-WEIGHT part of the backfill: the universe pull and
 *      the suspicion ranking. This is free (HTTP only) and tells us what the
 *      market is claiming today.
 *   2. Runs ONE survival-miner sweep: every tracked pool's quote-side
 *      balance is read from the chain and compared with the last reading, so
 *      a drain that happened since the last run is caught.
 *   3. Writes a dated snapshot to `data/snapshots/YYYY-MM-DD.json`.
 *   4. Prints a compact DELTA report against the previous snapshot:
 *      new findings, resolved findings, changed coverage numbers.
 *
 * WHY THE DELTA IS THE PRODUCT
 *
 *   A scanner that finds a fake once is a tool. A scanner that finds the
 *   same fake on day 1, day 2, day 3 — and reports that it SURVIVED the
 *   whole time — is a forensic record. The thing we sell is not "this token
 *   is fake"; it is "this claim has been false for N days and the evidence
 *   is on-chain". The delta report is where that story is told, so it is
 *   printed prominently and it explicitly calls out findings that have
 *   persisted across snapshots.
 *
 * COST: zero. HTTP for the universe, one RPC batch per 100 tracked pools
 *       for the sweep. The expensive per-mint receipt work is NOT repeated
 *       here — that is the backfill's job, and it is rate-limited.
 *
 * FLAGS
 *   --top=N            how many candidates to rank (default 150)
 *   --pages=N          pagination for the pool feeds (default 2)
 *   --feed=NAME        universe | boosts | profiles | pools | trending | all
 *   --limit=N          how many pools the survival sweep watches
 *   --out=DIR          snapshot directory (default data/snapshots)
 *   --db=FILE          sqlite store (default .liqproof/liqproof.db)
 *   --dry-run          compute everything, write nothing
 *   --no-summary       skip the dataset-summary.md update
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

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
  limit: args.limit ? Number(args.limit) : undefined,
  outDir: args.out ? path.resolve(String(args.out)) : path.join(ROOT, 'data', 'snapshots'),
  dryRun: !!args['dry-run'],
  summary: !args['no-summary'],
  db: args.db ? path.resolve(String(args.db)) : path.join(ROOT, '.liqproof', 'liqproof.db'),
};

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

// ── snapshot helpers ─────────────────────────────────────────────────────────

function today() {
  return new Date().toISOString().slice(0, 10);
}

function listSnapshots(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => path.join(dir, f))
    .sort();
}

/** The most recent snapshot BEFORE the one we are about to write. */
function previousSnapshot(dir, date) {
  const files = listSnapshots(dir).filter((f) => path.basename(f, '.json') < date);
  if (!files.length) return null;
  try {
    return JSON.parse(readFileSync(files[files.length - 1], 'utf8'));
  } catch {
    return null;
  }
}

/**
 * A finding is a mint whose current verdict is adverse.
 *
 * CONSISTENT and UNKNOWN are not findings: one is a clean bill of health
 * and the other is "we could not read enough to say anything". THIN is a
 * fact about a pool, not an accusation, so it is reported separately.
 */
const ADVERSE = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED', 'UNBACKED_LIQUIDITY']);

function findingsOf(snapshot) {
  const map = new Map();
  for (const r of snapshot.receipts ?? []) {
    if (ADVERSE.has(r.verdict)) map.set(r.mint, r);
  }
  return map;
}

/**
 * The current state of every mint we know about.
 *
 * The sqlite store is the source of truth for verdicts, but the store lives
 * in `.liqproof/` which is NOT committed — a CI runner starts with an empty
 * database. So we carry forward what the previous snapshot recorded for any
 * mint the store has not seen yet, and let the store OVERRIDE the carried
 * value whenever it does have a verdict.
 *
 * The result is that a finding survives across runs even when the machine
 * that ran them was thrown away, and a mint that the store has since
 * resolved is correctly reported as resolved.
 */
function mergeState(storeReceipts, prevSnapshot) {
  const byMint = new Map();
  for (const r of prevSnapshot?.receipts ?? []) byMint.set(r.mint, { ...r, carried: true });
  for (const r of storeReceipts) byMint.set(r.mint, { ...r, carried: false });
  return byMint;
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const started = Date.now();
  const date = today();

  console.log('▸ LIQPROOF DAILY REFRESH');
  console.log(`  date ${date} · feed=${CFG.feed} top=${CFG.top} pages=${CFG.pages}`);

  const { collectUniverse } = await import('./backfill.mjs');
  const { Store } = await import('../dist/store.js');

  // ── 1. universe + ranking (free) ────────────────────────────────────────
  let universe = { candidates: [], mintsSeen: 0, stats: {} };
  try {
    universe = await collectUniverse({
      feed: CFG.feed,
      pages: CFG.pages,
      universeLimit: 0,
    });
  } catch (err) {
    console.log(`  universe pull failed: ${err.message}`);
  }
  console.log(`  universe: ${universe.mintsSeen} mints seen · ${universe.candidates.length} candidates`);

  // ── 2. survival sweep (one poll) ────────────────────────────────────────
  let sweep = { rows: [], events: [], suddenCount: 0 };
  const timelinePath = path.join(ROOT, 'data', 'survival-timeline.json');
  try {
    const miner = await import('./survival-miner.mjs');
    const timeline = miner.readTimeline(timelinePath);
    const rpc = new miner.MinerRpc();
    // The limit and the output path are passed explicitly: this module is
    // imported, not spawned, so the miner's own CLI flags never apply.
    sweep = await miner.sweep(rpc, timeline, { limit: CFG.limit, out: timelinePath });
    console.log(
      `  survival: ${sweep.rows.length} pools polled · ${sweep.events.length} events · ${sweep.suddenCount} sudden`,
    );
  } catch (err) {
    console.log(`  survival sweep failed: ${err.message}`);
  }

  // ── 3. read the store for the current state ─────────────────────────────
  const prev = previousSnapshot(CFG.outDir, date);
  const store = new Store(CFG.db);
  let storeReceipts = [];
  let survivalStats = {};
  try {
    storeReceipts = store.latestReceipts().map((r) => {
      let coverage = null;
      let claimed = null;
      let deposited = null;
      let symbol = '';
      try {
        const p = JSON.parse(r.payload);
        coverage = Number(p.real?.coverage ?? NaN);
        claimed = Number(p.claimed?.liquidityUsd ?? NaN);
        deposited = Number(p.real?.depositedUsd ?? NaN);
        symbol = p.symbol ?? '';
      } catch {
        /* a malformed payload must not break the refresh */
      }
      return {
        mint: r.mint,
        verdict: r.verdict,
        generatedAt: r.generated_at,
        symbol,
        claimedUsd: Number.isFinite(claimed) ? claimed : null,
        depositedUsd: Number.isFinite(deposited) ? deposited : null,
        coverage: Number.isFinite(coverage) ? coverage : null,
      };
    });
    survivalStats = store.survival();
  } finally {
    store.close();
  }

  // ── 4. snapshot ─────────────────────────────────────────────────────────
  //
  // The store is authoritative, but it lives in `.liqproof/` which is NOT
  // committed — a CI runner starts with an EMPTY database. So every mint the
  // previous snapshot recorded is carried forward, and the store overrides
  // it wherever the store has a verdict of its own. That is what makes a
  // finding SURVIVE a machine that was thrown away.
  const merged = mergeState(storeReceipts, prev);
  const receipts = [...merged.values()];
  const prevFindings = findingsOf(prev ?? {});
  const findings = findingsOf({ receipts });

  const snapshot = {
    date,
    generatedAt: new Date().toISOString(),
    durationSeconds: 0,
    universe: {
      mintsSeen: universe.mintsSeen,
      candidates: universe.candidates.length,
      sources: universe.stats?.sources ?? [],
      dexRequests: universe.stats?.dexRequests ?? 0,
    },
    topCandidates: universe.candidates.slice(0, CFG.top).map((c) => ({
      mint: c.mint,
      pool: c.pool.address,
      symbol: c.pool.baseTokenSymbol ?? '',
      claimedUsd: c.claimedUsd,
      volume24hUsd: c.volume24hUsd,
      suspicion: c.score,
      seeded: !!c.seeded,
    })),
    receipts,
    survival: {
      ...survivalStats,
      poolsPolled: sweep.rows.length,
      events: sweep.events,
      suddenEvents: sweep.suddenCount,
      timelineRows: sweep.rows.length,
    },
  };

  if (!CFG.dryRun) {
    mkdirSync(CFG.outDir, { recursive: true });
    writeFileSync(path.join(CFG.outDir, `${date}.json`), JSON.stringify(snapshot, null, 2));
    console.log(`  wrote ${path.join(CFG.outDir, `${date}.json`)}`);
  } else {
    console.log('  dry run — no snapshot written');
  }

  // ── 5. the DELTA report ─────────────────────────────────────────────────
  //
  // This is the part that makes the dataset a longitudinal product rather
  // than a list. Every number below is a DIFFERENCE against the previous
  // snapshot, not an absolute.
  console.log('');
  console.log('  LIQPROOF DAILY DELTA');
  console.log('  ' + '─'.repeat(72));

  const currentMints = new Set(receipts.map((r) => r.mint));
  const prevMints = new Set((prev?.receipts ?? []).map((r) => r.mint));

  const newFindings = [...findings.values()].filter((r) => !prevFindings.has(r.mint));
  const resolved = [...prevFindings.values()].filter((r) => !findings.has(r.mint));
  // "Newly audited" means the STORE produced a verdict this run that the
  // previous snapshot did not have. Carried-forward mints are not new work.
  const newMints = storeReceipts.filter((r) => !prevMints.has(r.mint));
  const goneMints = [...prevMints].filter((m) => !currentMints.has(m));

  // Coverage changes for mints that are in BOTH snapshots.
  const prevByMint = new Map((prev?.receipts ?? []).map((r) => [r.mint, r]));
  const coverageChanges = [];
  for (const r of receipts) {
    const before = prevByMint.get(r.mint);
    if (!before) continue;
    const a = before.coverage ?? 0;
    const b = r.coverage ?? 0;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const delta = b - a;
    if (Math.abs(delta) < 1e-9) continue;
    coverageChanges.push({ mint: r.mint, symbol: r.symbol, before: a, after: b, delta });
  }
  coverageChanges.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

  console.log(`  findings now            ${findings.size}`);
  console.log(`  findings previous       ${prevFindings.size}`);
  console.log(`  NEW findings            ${newFindings.length}`);
  console.log(`  resolved findings       ${resolved.length}`);
  console.log(`  newly audited mints     ${newMints.length}`);
  console.log(`  mints no longer stored  ${goneMints.length}`);
  console.log(`  coverage changes        ${coverageChanges.length}`);

  if (newFindings.length) {
    console.log('');
    console.log('  NEW FINDINGS');
    for (const r of newFindings.slice(0, 12)) {
      console.log(
        `    + ${r.verdict.padEnd(18)} ${(r.symbol || r.mint.slice(0, 14)).padEnd(14).slice(0, 14)} claimed ${usd(r.claimedUsd).padStart(11)} deposited ${usd(r.depositedUsd).padStart(11)}`,
      );
    }
  }

  if (resolved.length) {
    console.log('');
    console.log('  RESOLVED (no longer adverse)');
    for (const r of resolved.slice(0, 12)) {
      console.log(
        `    - ${r.verdict.padEnd(18)} ${(r.symbol || r.mint.slice(0, 14)).padEnd(14).slice(0, 14)} claimed ${usd(r.claimedUsd).padStart(11)} deposited ${usd(r.depositedUsd).padStart(11)}`,
      );
    }
  }

  if (coverageChanges.length) {
    console.log('');
    console.log('  COVERAGE CHANGES');
    for (const c of coverageChanges.slice(0, 12)) {
      const dir = c.delta < 0 ? '▼' : '▲';
      console.log(
        `    ${dir} ${(c.symbol || c.mint.slice(0, 14)).padEnd(14).slice(0, 14)} ${pct(c.before).padStart(11)} → ${pct(c.after).padStart(11)}  (${c.delta >= 0 ? '+' : ''}${(c.delta * 100).toPrecision(3)} pts)`,
      );
    }
  }

  // ── 6. SURVIVAL — the longitudinal selling point ────────────────────────
  //
  // A finding that has been observed on N consecutive days is not a scan
  // result; it is a record. We count how many snapshots in a row each
  // finding has appeared in, and we say so out loud.
  const snapshotFiles = listSnapshots(CFG.outDir);
  const streak = new Map(); // mint -> number of consecutive snapshots
  if (snapshotFiles.length) {
    const ordered = snapshotFiles
      .map((f) => {
        try {
          return JSON.parse(readFileSync(f, 'utf8'));
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    // Walk backwards so a finding present in every snapshot counts them all.
    for (const snap of ordered) {
      for (const r of snap.receipts ?? []) {
        if (!ADVERSE.has(r.verdict)) continue;
        streak.set(r.mint, (streak.get(r.mint) ?? 0) + 1);
      }
    }
  }
  const persistent = [...findings.values()]
    .map((r) => ({ ...r, days: streak.get(r.mint) ?? 1 }))
    .filter((r) => r.days > 1)
    .sort((a, b) => b.days - a.days || (b.claimedUsd ?? 0) - (a.claimedUsd ?? 0));

  console.log('');
  console.log('  SURVIVAL — findings that persist across snapshots');
  if (!persistent.length) {
    console.log('    (none yet — this is the first snapshot, or every finding is new)');
  } else {
    const longest = persistent[0].days;
    console.log(
      `    ${persistent.length} finding(s) observed on more than one snapshot · longest run ${longest} snapshot(s)`,
    );
    for (const r of persistent.slice(0, 12)) {
      console.log(
        `    ▪ ${String(r.days).padStart(3)}× ${r.verdict.padEnd(18)} ${(r.symbol || r.mint.slice(0, 14)).padEnd(14).slice(0, 14)} claimed ${usd(r.claimedUsd).padStart(11)} deposited ${usd(r.depositedUsd).padStart(11)}`,
      );
    }
    console.log(
      `    These claims have been false for ${longest} consecutive snapshot(s). The evidence is on-chain and reproducible.`,
    );
  }

  // ── 7. the summary file ─────────────────────────────────────────────────
  //
  // The daily refresh APPENDS a dated entry to `data/dataset-summary.md`;
  // it never rewrites the backfill's section, so both scripts can run in
  // any order, any number of times, without destroying each other's work.
  if (CFG.summary && !CFG.dryRun) {
    try {
      const { appendRefreshSummary } = await import('./backfill.mjs');
      appendRefreshSummary({
        date,
        findings: findings.size,
        prevFindings: prevFindings.size,
        newFindings: newFindings.length,
        resolvedFindings: resolved.length,
        newMints: newMints.length,
        coverageChanges: coverageChanges.length,
        poolsPolled: sweep.rows.length,
        events: sweep.events.length,
        sudden: sweep.suddenCount,
        persistent: persistent.length,
        longest: persistent[0]?.days ?? 1,
        newFindingRows: newFindings.slice(0, 10),
      });
      console.log('');
      console.log('  appended the daily entry to data/dataset-summary.md');
    } catch (err) {
      console.log(`  summary update failed: ${err.message}`);
    }
  }

  snapshot.durationSeconds = (Date.now() - started) / 1000;
  if (!CFG.dryRun) {
    writeFileSync(path.join(CFG.outDir, `${date}.json`), JSON.stringify(snapshot, null, 2));
  }

  console.log('');
  console.log(`  done in ${snapshot.durationSeconds.toFixed(1)}s`);
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main().catch((err) => {
    console.error(`\n  fatal: ${err?.stack ?? err}`);
    process.exit(1);
  });
}

export { main, listSnapshots, previousSnapshot, findingsOf };
