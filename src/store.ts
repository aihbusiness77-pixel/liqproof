/**
 * store.ts — local "hunting pool" using node:sqlite (built into Node 22).
 * Zero native dependencies, zero hosted database, zero cost.
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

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
  private db: DatabaseSync;

  constructor(path = '.liqproof/liqproof.db') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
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

  saveReceipt(mint: string, generatedAt: string, verdict: string, payload: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO receipts (mint, generated_at, verdict, payload) VALUES (?, ?, ?, ?)`,
      )
      .run(mint, generatedAt, verdict, payload);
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
