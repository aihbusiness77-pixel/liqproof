/**
 * Shared helpers: resilient HTTP JSON fetching, TTL cache, formatting.
 * Everything here is deliberately dependency-free so the $0 budget is
 * structurally guaranteed (no paid SDK, no paid API client).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Is this process running in the hosted (Cloudflare Worker) environment?
 *
 * The hosted environment differs from a workstation in ways that are
 * MEASURED, not assumed (2026-12-07, from the Worker's own edge):
 *
 *   - the free RPC endpoints refuse Cloudflare's egress range outright,
 *   - the indexed RPC methods are paywalled at every endpoint that answers,
 *   - the endpoint that answers fastest starts returning 429 after about
 *     eight sequential calls,
 *   - one Worker invocation may make at most 50 subrequests.
 *
 * So the engine reads this ONE flag and adjusts: fewer endpoints, no
 * round-robin, no indexed methods, one receipt build inside a short
 * deadline. Every module asks this question the same way, so the behaviour
 * cannot drift between them.
 *
 * The flag is read from the environment, which is how a Cloudflare Worker
 * receives its `vars` and `secrets` under `nodejs_compat`. The local CLI
 * leaves it unset and keeps the full, patient behaviour.
 */
export function hostedEnvironment(): boolean {
  const flag = String(process.env.LIQPROOF_HOSTED ?? '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

export interface FetchJsonOptions {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly url: string,
    /**
     * The server's own "come back in N seconds", in milliseconds.
     *
     * MEASURED (2026-12-07, from the Worker's own edge): the free Tatum
     * endpoint answers HTTP 429 with `retry-after: 60` once its burst of
     * about five calls is used up. Honouring that header is the difference
     * between waiting for the window to open and hammering the endpoint
     * with requests that are certain to fail.
     */
    public readonly retryAfterMs: number = 0,
  ) {
    super(`HTTP ${status} for ${url}`);
    this.name = 'HttpError';
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GET/POST JSON with timeout + exponential backoff on 429/5xx.
 * Retry-After is honoured when present.
 */
export async function fetchJson<T = unknown>(url: string, opts: FetchJsonOptions = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const retries = opts.retries ?? 3;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'liqproof/0.1 (+read-only on-chain receipts)',
          ...(opts.headers ?? {}),
        },
        body: opts.body,
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        const err = new HttpError(res.status, text.slice(0, 500), url);
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          const retryAfter = Number(res.headers.get('retry-after') ?? 0);
          await sleep(retryAfter > 0 ? retryAfter * 1000 : 600 * 2 ** attempt);
          lastErr = err;
          continue;
        }
        throw err;
      }

      try {
        return JSON.parse(text) as T;
      } catch {
        throw new Error(`invalid JSON from ${url}: ${text.slice(0, 200)}`);
      }
    } catch (err) {
      lastErr = err;
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err;
      if (attempt === retries) break;
      await sleep(600 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Tiny in-memory TTL cache — avoids burning free-tier rate limits. */
export class TtlCache<T> {
  private store = new Map<string, { value: T; expires: number }>();

  constructor(private readonly ttlMs: number) {}

  get(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (Date.now() > hit.expires) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { value, expires: Date.now() + this.ttlMs });
  }

  async wrap(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = await fn();
    this.set(key, value);
    return value;
  }
}

/**
 * Disk-backed TTL cache.
 *
 * The free aggregator tiers rate-limit hard — we measured GeckoTerminal
 * answering 429 for a whole run, which silently degraded a receipt to a
 * smaller pool and produced a misleading headline. Persisting responses to
 * disk means a rate-limited run can still serve the last known good claim,
 * and a re-run costs no API calls at all.
 *
 * Storage: `.liqproof/cache/<sha1-of-key>.json`, one file per entry, so the
 * cache is inspectable, greppable and safe to delete.
 */
export class DiskCache<T> {
  private dir: string;
  private mem = new TtlCache<T>(60_000);

  constructor(
    private readonly ttlMs: number,
    dir = '.liqproof/cache',
  ) {
    this.dir = dir;
  }

  private pathFor(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const hash = hash32(key);
    return `${this.dir}/${safe}-${hash}.json`;
  }

  get(key: string): T | undefined {
    const hit = this.mem.get(key);
    if (hit !== undefined) return hit;
    const parsed = this.readEntry(key);
    if (!parsed) return undefined;
    if (Date.now() > parsed.expires) return undefined;
    this.mem.set(key, parsed.value);
    return parsed.value;
  }

  /**
   * Read an entry even if it has expired.
   *
   * This is the fallback that keeps a receipt honest when an aggregator
   * rate-limits us: a claim that was true 10 minutes ago is far better than
   * no claim at all, and we label the receipt with the age of the data.
   */
  getStale(key: string): { value: T; expires: number } | undefined {
    return this.readEntry(key);
  }

  private readEntry(key: string): { value: T; expires: number } | undefined {
    try {
      const raw = readFileSync(this.pathFor(key), 'utf8');
      const parsed = JSON.parse(raw) as { value: T; expires: number };
      return parsed;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: T): void {
    this.mem.set(key, value);
    try {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(
        this.pathFor(key),
        JSON.stringify({ value, expires: Date.now() + this.ttlMs }),
      );
    } catch {
      /* a read-only filesystem must never break the run */
    }
  }

  /**
   * Write an entry, and RAISE when the write failed.
   *
   * The same write as `set`, without the blanket catch. A counter can afford
   * to lose one count; a payment record cannot: a record that was not written
   * is a payment that was not spent, and the caller has to know that. MEASURED
   * DEFECT, found by the second 2026-12-12 adversarial review: the spent
   * payment was kept in a store that swallowed every write failure, so a
   * read-only disk turned every replay into a free receipt.
   */
  setOrThrow(key: string, value: T): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(
      this.pathFor(key),
      JSON.stringify({ value, expires: Date.now() + this.ttlMs }),
    );
    this.mem.set(key, value);
  }

  async wrap(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = await fn();
    this.set(key, value);
    return value;
  }
}

/** FNV-1a 32-bit hash — stable, dependency-free, good enough for a filename. */
function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  if (abs === 0) return '$0.00';
  return `$${n.toPrecision(3)}`;
}

export function num(n: number | null | undefined, digits = 6): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return n.toExponential(3);
  if (abs < 0.000001) return n.toExponential(3);
  if (abs < 1) {
    // Dust is still evidence. "0.001018 tokens" is a measurement; "0" is a
    // rounding error that hides exactly the balance we are reporting on.
    return String(Number(n.toPrecision(Math.min(digits + 2, 8))));
  }
  return n.toFixed(digits).replace(/\.?0+$/, '');
}

/**
 * The three states the impact field can be in, decided ONCE.
 *
 * Every surface that shows the field asks this function, so the receipt, the
 * terminal, the dashboard and the harness can never disagree about it.
 */
export type ImpactKind = 'absent' | 'maximum' | 'value';

/**
 * Classify the impact field a quote API reported.
 *
 *   'absent'  - the quote reported no impact at all (or failed). Nothing was
 *                measured, so nothing is printed.
 *   'maximum' - the value is at (or above) the field's maximum. The number is
 *                printed together with the fact that it is the maximum.
 *   'value'   - an ordinary value, printed as a percentage.
 */
export function impactKind(v: number | null | undefined): ImpactKind {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'absent';
  if (v >= 1) return 'maximum';
  return 'value';
}

/**
 * Format the impact field the way it can honestly be stated.
 *
 * `priceImpactPct` is the ratio a quote API reports for a route. LIQPROOF
 * never reads it as a verdict on its own, and it never asserts what the
 * field means - see the evidence gating in src/receipt.ts.
 *
 * Two display rules follow, and both exist because an artifact that
 * contradicts its own evidence is worth nothing:
 *
 *   1. When the quote reported no impact, we print that it reported none.
 *      "100%" for a quote that never arrived would be an invention.
 *   2. When the value is exactly the field's maximum (1), we print the
 *      value and the fact that it is the maximum - never "a 100% price
 *      impact". The depth figures in every LIQPROOF artifact are read
 *      from the chain; the router's field does not get to overrule them
 *      on paper.
 *
 * `digits` is the precision the calling surface has always used for this
 * number, so nothing else about the rendering moves.
 */
export function impactText(v: number | null | undefined, digits = 0): string {
  const kind = impactKind(v);
  if (kind === 'absent') return 'not reported';
  if (kind === 'maximum') return `${v!.toFixed(3)} (the field's maximum)`;
  const p = v! * 100;
  if (digits <= 0) return `${p.toFixed(0)}%`;
  if (p > 0 && p < 0.1) return `${p.toPrecision(3)}%`;
  return `${p.toFixed(digits)}%`;
}

/**
 * The same three states, in a form that fits a column.
 *
 * Used by the falsifiability harness, whose table is already wide. It is the
 * SAME decision as `impactText` - it asks `impactKind` - so the two can never
 * drift apart.
 */
export function impactTag(v: number | null | undefined): string {
  const kind = impactKind(v);
  if (kind === 'absent') return 'not reported';
  if (kind === 'maximum') return 'max';
  return `${(v! * 100).toFixed(1)}%`;
}

export function isoTime(ts: number | undefined | null): string {
  if (!ts) return 'unknown';
  return new Date(ts * 1000).toISOString().replace('.000Z', 'Z');
}

export function short(sig: string, head = 6, tail = 6): string {
  if (!sig) return '';
  if (sig.length <= head + tail + 1) return sig;
  return `${sig.slice(0, head)}…${sig.slice(-tail)}`;
}

/**
 * Format an overstatement ratio.
 *
 * These ratios get astronomically large — the drained "BCH" pool measures
 * 1.93 × 10¹⁵ — and printing "1,932,062,055,886,225×" is both unreadable
 * and less honest than "1932.06T×", because a wall of digits implies a
 * precision the measurement does not have.
 */
export function ratio(n: number): string {
  if (!Number.isFinite(n)) return '∞';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T×`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B×`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M×`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(2)}K×`;
  if (abs >= 100) return `${n.toFixed(0)}×`;
  return `${n.toFixed(2)}×`;
}

// ── tiny ANSI palette (disabled when NO_COLOR is set) ────────────────────────

/**
 * A Solana address: base58, 32 to 44 characters.
 *
 * One rule, used by every surface that accepts an address from a caller.
 * MEASURED DEFECT, found by the 2026-12-12 adversarial review: the MCP tools
 * passed the mint argument straight into RPC calls, aggregator URLs and a
 * `${base}/${mint}.json` fetch without checking it was an address at all.
 */
export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function isSolanaAddress(value: unknown): boolean {
  return typeof value === 'string' && SOLANA_ADDRESS_RE.test(value);
}
//
// FORCE_COLOR=1 forces the colours on even when stdout is not a TTY (piping
// to a file, a CI log, a screen recording). It is the de-facto convention
// used by curl, npm and every other CLI that ships coloured output, and it
// is what makes `liqproof receipt … > receipt.txt` keep its formatting.
const useColor =
  !process.env.NO_COLOR && (process.stdout.isTTY || process.env.FORCE_COLOR === '1');
export const c = {
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  blue: (s: string) => (useColor ? `\x1b[34m${s}\x1b[0m` : s),
  magenta: (s: string) => (useColor ? `\x1b[35m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  gray: (s: string) => (useColor ? `\x1b[90m${s}\x1b[0m` : s),
};
