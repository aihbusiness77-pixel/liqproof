/**
 * store.ts — local "hunting pool" using node:sqlite (built into Node 22).
 * Zero native dependencies, zero hosted database, zero cost.
 */

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

/**
 * `node:sqlite` is loaded LAZILY, on the first Store, through createRequire.
 *
 * A static `import` would link the builtin during the module-linking phase,
 * which happens before any module body runs - so Node's "SQLite is an
 * experimental feature" notice could not be caught by warnings.ts, and it
 * would be printed on every single command, including `liqproof verify`.
 * Loading it on demand means the notice only ever happens when a store is
 * actually opened, and by then the filter is already in place.
 */
let sqliteCtor: typeof import('node:sqlite').DatabaseSync | null = null;

function databaseSync(): typeof import('node:sqlite').DatabaseSync {
  if (!sqliteCtor) {
    const require = createRequire(import.meta.url);
    sqliteCtor = require('node:sqlite').DatabaseSync as typeof DatabaseSyncType;
  }
  return sqliteCtor;
}

/**
 * Is a local SQLite store available in this Node build?
 *
 * `node:sqlite` landed in Node 22.5. On an older Node the builtin does not
 * exist at all, and `require('node:sqlite')` throws
 * ERR_UNKNOWN_BUILTIN_MODULE.
 *
 * WHY THIS IS ASKED BEFORE EVERY STORE IS OPENED
 *
 * The store is a convenience - a local cache of receipts - not the product.
 * The product is the receipt, and `liqproof receipt <mint>` must produce one
 * on any supported Node. If the store is opened eagerly, a judge on Node 20
 * gets a raw stack trace instead of the finding, and the one command the
 * demo video shows is exactly the one that fails.
 *
 * So the store is optional: when it cannot be opened, the receipt is still
 * built and printed, and the caller is told the local cache was skipped.
 * Nothing is lost that the receipt itself does not already contain.
 */
export function sqliteAvailable(): boolean {
  try {
    databaseSync();
    return true;
  } catch {
    return false;
  }
}

/**
 * A store, or null when this Node build has no `node:sqlite`.
 *
 * Callers must handle null. The receipt path does, by simply not caching.
 */
export function openStoreIfPossible(path = '.liqproof/liqproof.db'): Store | null {
  if (!sqliteAvailable()) return null;
  try {
    return new Store(path);
  } catch {
    return null;
  }
}

/**
 * The verdicts that name the TOKEN.
 *
 * FAKE_LIQUIDITY says "this token's liquidity is fake"; DRAINED says "this
 * token's pool was emptied"; NO_DEPTH says "this token cannot be traded".
 * All three can be read as an accusation against a real project, so all
 * three are protected by exactly one rule: a CANONICAL mint never carries
 * one. It gets UNBACKED_LIQUIDITY, which is a statement about a POOL.
 *
 * THIN, NO_ROUTE and CONSISTENT are measurements, not accusations, and are
 * deliberately NOT in this set.
 */
const ACCUSATORY_VERDICTS = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

/** Local money formatter — the store must not depend on the receipt engine. */
function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return '$0';
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  return `$${n.toFixed(2)}`;
}

export interface TokenRow {
  mint: string;
  symbol?: string;
  first_seen: number;
  last_seen: number;
  verdict?: string;
  claimed_usd?: number;
  deposited_usd?: number;
  coverage?: number;
  price_impact?: number;
}

/** One row of the `receipts` table. */
export interface ReceiptRow {
  mint: string;
  generated_at: string;
  verdict: string;
  payload: string;
}

export interface EventRow {
  id: number;
  mint: string;
  pool: string;
  slot: number;
  ts: number | null;
  signature: string;
  kind: string;
  delta_usd: number;
  deposited_usd: number;
}

export class Store {
  private db: DatabaseSyncType;

  constructor(path = '.liqproof/liqproof.db') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    const DatabaseSync = databaseSync();
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tokens (
        mint          TEXT PRIMARY KEY,
        symbol        TEXT,
        first_seen    INTEGER NOT NULL,
        last_seen     INTEGER NOT NULL,
        verdict       TEXT,
        claimed_usd   REAL,
        deposited_usd REAL,
        coverage      REAL,
        price_impact  REAL
      );

      CREATE TABLE IF NOT EXISTS pools (
        address       TEXT PRIMARY KEY,
        mint          TEXT,
        dex           TEXT,
        claimed_usd   REAL,
        deposited_usd REAL,
        first_seen    INTEGER,
        last_seen     INTEGER
      );

      CREATE TABLE IF NOT EXISTS events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        mint          TEXT NOT NULL,
        pool          TEXT NOT NULL,
        slot          INTEGER NOT NULL,
        ts            INTEGER,
        signature     TEXT NOT NULL,
        kind          TEXT NOT NULL,
        delta_usd     REAL NOT NULL,
        deposited_usd REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS receipts (
        mint          TEXT NOT NULL,
        generated_at  TEXT NOT NULL,
        verdict       TEXT NOT NULL,
        payload       TEXT NOT NULL,
        PRIMARY KEY (mint, generated_at)
      );

      CREATE INDEX IF NOT EXISTS idx_events_mint ON events(mint);
      CREATE INDEX IF NOT EXISTS idx_tokens_verdict ON tokens(verdict);
      CREATE INDEX IF NOT EXISTS idx_tokens_seen ON tokens(first_seen);
    `);
  }

  upsertToken(row: TokenRow): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `INSERT INTO tokens (mint, symbol, first_seen, last_seen, verdict, claimed_usd, deposited_usd, coverage, price_impact)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(mint) DO UPDATE SET
           symbol        = COALESCE(excluded.symbol, tokens.symbol),
           last_seen     = excluded.last_seen,
           verdict       = COALESCE(excluded.verdict, tokens.verdict),
           claimed_usd   = COALESCE(excluded.claimed_usd, tokens.claimed_usd),
           deposited_usd = COALESCE(excluded.deposited_usd, tokens.deposited_usd),
           coverage      = COALESCE(excluded.coverage, tokens.coverage),
           price_impact  = COALESCE(excluded.price_impact, tokens.price_impact)`,
      )
      .run(
        row.mint,
        row.symbol ?? null,
        row.first_seen ?? now,
        row.last_seen ?? now,
        row.verdict ?? null,
        row.claimed_usd ?? null,
        row.deposited_usd ?? null,
        row.coverage ?? null,
        row.price_impact ?? null,
      );
  }

  upsertPool(
    address: string,
    mint: string,
    dex: string,
    claimedUsd: number,
    depositedUsd: number,
  ): void {
    const now = Math.floor(Date.now() / 1000);
    this.db
      .prepare(
        `INSERT INTO pools (address, mint, dex, claimed_usd, deposited_usd, first_seen, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(address) DO UPDATE SET
           mint          = excluded.mint,
           dex           = excluded.dex,
           claimed_usd   = excluded.claimed_usd,
           deposited_usd = excluded.deposited_usd,
           last_seen     = excluded.last_seen`,
      )
      .run(address, mint, dex, claimedUsd, depositedUsd, now, now);
  }

  insertEvent(e: Omit<EventRow, 'id'>): void {
    this.db
      .prepare(
        `INSERT INTO events (mint, pool, slot, ts, signature, kind, delta_usd, deposited_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.mint, e.pool, e.slot, e.ts, e.signature, e.kind, e.delta_usd, e.deposited_usd);
  }

  /**
   * THE CANONICAL GUARD — applied at STORE time, for every writer.
   *
   * WHY HERE AND NOT ONLY IN THE RECEIPT BUILDER
   *
   * The receipt builder resolves the canonical index and refuses to accuse a
   * canonical mint. That is the first line of defence. It used to be the
   * ONLY line, and the second defence lived inside one mining script
   * (`scripts/backfill.mjs`), which meant every other writer — the CLI
   * `scan`, the MCP server, the verification scripts — could write an
   * accusatory verdict for a real project. It did: the canonical USDB mint
   * (9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD) reached the published
   * dataset as NO_DEPTH on a $500M claim.
   *
   * So the guard is now a property of the STORE, not of a caller. Whatever
   * a writer passes in, a receipt that says "this mint is canonical" can
   * never be stored with an accusatory verdict. The receipt's own identity
   * block carries the canonical resolution, so this check needs no network
   * access and no new dependency — it is a pure function of the payload.
   *
   * The same check re-reads the payload of every stored receipt, so a row
   * written by an older build is repaired rather than trusted.
   */
  private guardCanonical(
    verdict: string,
    payload: string,
  ): { verdict: string; payload: string; protectedMint: boolean } {
    let parsed: {
      verdict?: string;
      headline?: string;
      summary?: string;
      flags?: string[];
      identity?: { canonical?: Record<string, unknown> };
      claimed?: { liquidityUsd?: number };
      real?: { depositedUsd?: number };
    };
    try {
      parsed = JSON.parse(payload);
    } catch {
      // A payload we cannot parse is left exactly as it is. The store does
      // not destroy data it does not understand.
      return { verdict, payload, protectedMint: false };
    }

    const identity = parsed.identity ?? {};
    const canonical = identity.canonical ?? {};
    const flags = Array.isArray(parsed.flags) ? parsed.flags : [];
    const isCanonical =
      canonical.isCanonical === true ||
      canonical.status === 'canonical' ||
      flags.includes('CANONICAL');

    if (!isCanonical || !ACCUSATORY_VERDICTS.has(verdict)) {
      return { verdict, payload, protectedMint: false };
    }

    const claimed = Number(parsed.claimed?.liquidityUsd ?? 0);
    const deposited = Number(parsed.real?.depositedUsd ?? 0);

    parsed.verdict = 'UNBACKED_LIQUIDITY';
    parsed.headline =
      `${fmtUsd(claimed)} advertised, ${fmtUsd(deposited)} deposited` +
      ' — a finding about this pool, not about the token.';
    parsed.summary =
      `claimed ${fmtUsd(claimed)} vs deposited ${fmtUsd(deposited)}` +
      ' · canonical token — pool finding only, never an accusation';
    parsed.flags = [...new Set([...flags, 'CANONICAL_PROTECTED'])];
    parsed.identity = {
      ...identity,
      canonical: {
        ...canonical,
        status: 'canonical',
        isCanonical: true,
        confidence: 'confirmed',
      },
    };

    return {
      verdict: 'UNBACKED_LIQUIDITY',
      payload: JSON.stringify(parsed),
      protectedMint: true,
    };
  }

  /**
   * Store a receipt — guarded.
   *
   * The verdict that lands in the database is the guarded one, and the
   * denormalised `tokens` row is kept in step with it, because the dashboard
   * and the CSV export read `tokens.verdict`. A row that drifts from its
   * receipt is exactly how an unguarded verdict reaches the published
   * dataset, so it cannot drift.
   */
  saveReceipt(mint: string, generatedAt: string, verdict: string, payload: string): void {
    const guarded = this.guardCanonical(verdict, payload);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO receipts (mint, generated_at, verdict, payload) VALUES (?, ?, ?, ?)`,
      )
      .run(mint, generatedAt, guarded.verdict, guarded.payload);

    if (guarded.protectedMint) {
      this.db.prepare(`UPDATE tokens SET verdict = ? WHERE mint = ?`).run(guarded.verdict, mint);
    }
  }

  /**
   * Re-apply the canonical guard to every receipt already in the store.
   *
   * Used to repair rows written by older builds (or by a writer that bypassed
   * the guard). It never touches a receipt whose verdict is already safe,
   * and it never invents a verdict — it only downgrades an accusatory one
   * for a mint that its own payload says is canonical.
   */
  repairCanonicalRows(): { receipts: number; tokens: number } {
    const rows = this.db
      .prepare('SELECT mint, generated_at, verdict, payload FROM receipts')
      .all() as unknown as ReceiptRow[];

    let repairedReceipts = 0;
    for (const r of rows) {
      const guarded = this.guardCanonical(r.verdict, r.payload);
      if (guarded.verdict === r.verdict && guarded.payload === r.payload) continue;
      this.db
        .prepare(
          'UPDATE receipts SET verdict = ?, payload = ? WHERE mint = ? AND generated_at = ?',
        )
        .run(guarded.verdict, guarded.payload, r.mint, r.generated_at);
      repairedReceipts++;
    }

    // The tokens table is denormalised; repair it from the receipts it owns.
    const latestByMint = new Map<string, ReceiptRow>();
    for (const r of this.latestReceipts()) latestByMint.set(r.mint, r);

    let repairedTokens = 0;
    for (const t of this.allTokens()) {
      if (!ACCUSATORY_VERDICTS.has(t.verdict ?? '')) continue;
      const latest = latestByMint.get(t.mint);
      if (!latest) continue;
      const guarded = this.guardCanonical(t.verdict ?? '', latest.payload);
      if (guarded.verdict === t.verdict) continue;
      this.db.prepare('UPDATE tokens SET verdict = ? WHERE mint = ?').run(guarded.verdict, t.mint);
      repairedTokens++;
    }

    return { receipts: repairedReceipts, tokens: repairedTokens };
  }

  getToken(mint: string): TokenRow | undefined {
    return this.db.prepare('SELECT * FROM tokens WHERE mint = ?').get(mint) as TokenRow | undefined;
  }

  allTokens(): TokenRow[] {
    return this.db.prepare('SELECT * FROM tokens ORDER BY last_seen DESC').all() as unknown as TokenRow[];
  }

  /**
   * The most recent stored receipt for every mint.
   * Used by the dashboard to recover fields that are not denormalised into
   * the `tokens` table (e.g. the self-denominated percentage).
   */
  latestReceipts(): ReceiptRow[] {
    return this.db
      .prepare(
        `SELECT r.mint, r.generated_at, r.verdict, r.payload
           FROM receipts r
           JOIN (
             SELECT mint, MAX(generated_at) AS latest
               FROM receipts
              GROUP BY mint
           ) m ON m.mint = r.mint AND m.latest = r.generated_at
          ORDER BY r.generated_at DESC`,
      )
      .all() as unknown as ReceiptRow[];
  }

  eventsFor(mint: string, limit = 200): EventRow[] {
    return this.db
      .prepare('SELECT * FROM events WHERE mint = ? ORDER BY slot DESC LIMIT ?')
      .all(mint, limit) as unknown as EventRow[];
  }

  counts(): { tokens: number; events: number; receipts: number } {
    const t = this.db.prepare('SELECT COUNT(*) AS n FROM tokens').get() as { n: number };
    const e = this.db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number };
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM receipts').get() as { n: number };
    return { tokens: t.n, events: e.n, receipts: r.n };
  }

  /** Survival statistics: what fraction of tokens still have real liquidity. */
  survival(): {
    total: number;
    byVerdict: Record<string, number>;
    fake: number;
    consistent: number;
    coverageAvg: number;
  } {
    const rows = this.allTokens();
    const byVerdict: Record<string, number> = {};
    let coverageSum = 0;
    let coverageN = 0;
    for (const r of rows) {
      const v = r.verdict ?? 'UNKNOWN';
      byVerdict[v] = (byVerdict[v] ?? 0) + 1;
      if (typeof r.coverage === 'number' && Number.isFinite(r.coverage)) {
        coverageSum += r.coverage;
        coverageN++;
      }
    }
    return {
      total: rows.length,
      byVerdict,
      fake: (byVerdict.FAKE_LIQUIDITY ?? 0) + (byVerdict.NO_DEPTH ?? 0) + (byVerdict.DRAINED ?? 0),
      consistent: byVerdict.CONSISTENT ?? 0,
      coverageAvg: coverageN ? coverageSum / coverageN : 0,
    };
  }

  close(): void {
    this.db.close();
  }
}
