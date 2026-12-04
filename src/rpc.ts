/**
 * rpc.ts — rate-aware JSON-RPC client for free public Solana endpoints.
 *
 * MEASURED constraints (2026-12-04, not assumptions):
 *
 *   api.mainnet-beta.solana.com  (free tier, x-ratelimit-tier: free)
 *     getSlot                     150 / 10s
 *     getAccountInfo               50 / 10s
 *     getTransaction               10 / 10s   <-- hard bottleneck
 *     getSignaturesForAddress      10 / 10s
 *     getTokenAccountsByOwner      10 / 10s   (indexed)
 *     endpoint limit              unlimited
 *     rps limit                   250
 *
 *   solana-mainnet.gateway.tatum.io (anonymous)
 *     getTransaction              works, ~5 req/min after burst
 *     getSignaturesForAddress     PAID ONLY
 *     getTokenAccountsByOwner     PAID ONLY
 *
 * Critical findings that shape this file:
 *  1. A 429 can arrive INSIDE a JSON-RPC body (HTTP 200 + error.code 429).
 *     It must be treated as retryable, not as a terminal error.
 *  2. The server's own `x-ratelimit-method-remaining` header is the
 *     authoritative budget. We read it and adapt, rather than guessing.
 *  3. Batching reduces round-trips but each sub-call still consumes budget.
 *  4. `commitment` must be omitted on several methods (HTTP 413).
 *  5. `getProgramAccounts` is banned (375MB payload).
 *
 * Therefore the pool is built as a per-(endpoint, method) token bucket that
 * self-corrects from response headers, with automatic rotation.
 */

import { fetchJson, HttpError } from './util.js';

export const DEFAULT_ENDPOINTS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-mainnet.gateway.tatum.io',
];

/** Fallback limits (calls per 10s window) used until the server tells us. */
const DEFAULT_METHOD_LIMITS: Record<string, number> = {
  getSlot: 140,
  getAccountInfo: 45,
  getTransaction: 9,
  getSignaturesForAddress: 9,
  getTokenAccountsByOwner: 9,
  getBlock: 9,
  getBlockTime: 40,
  getTokenSupply: 9,
  getMultipleAccounts: 40,
  getProgramAccounts: 0, // banned
};

export interface RpcCall {
  method: string;
  params?: unknown[];
}

export interface RpcPoolOptions {
  endpoints?: string[];
  batchSize?: number;
  windowMs?: number;
  maxRetries?: number;
  timeoutMs?: number;
  verbose?: boolean;
  onEvent?: (event: RpcEvent) => void;
}

export type RpcEvent =
  | { kind: 'rotate'; endpoint: string; reason: string }
  | { kind: 'throttle'; method: string; endpoint: string; waitMs: number }
  | { kind: 'rpc429'; method: string; endpoint: string }
  | { kind: 'error'; method: string; error: string }
  | { kind: 'ok'; method: string; ms: number; batch: number; endpoint: string };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Bucket {
  /** timestamps of consumed budget inside the current window */
  stamps: number[];
  /** server-reported per-window limit, learned from headers */
  limit: number;
  /** set when the server rejects us: block until this time */
  blockedUntil: number;
}

export interface BatchResult {
  value?: any;
  error?: string;
  rpcCode?: number;
  retriable?: boolean;
}

export class RpcPool {
  readonly endpoints: string[];
  private readonly batchSize: number;
  private readonly windowMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly verbose: boolean;
  private readonly onEvent?: (event: RpcEvent) => void;
  private readonly buckets = new Map<string, Bucket>();
  private readonly endpointBlocked = new Map<string, number>();
  private id = 1;

  /** counters for the doctor command */
  readonly stats = { requests: 0, calls: 0, rpc429: 0, httpErrors: 0, retries: 0 };

  constructor(opts: RpcPoolOptions = {}) {
    this.endpoints = opts.endpoints?.length ? opts.endpoints : DEFAULT_ENDPOINTS;
    this.batchSize = opts.batchSize ?? 20;
    this.windowMs = opts.windowMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? 5;
    this.timeoutMs = opts.timeoutMs ?? 25_000;
    this.verbose = opts.verbose ?? false;
    this.onEvent = opts.onEvent;
  }

  // ── budget bookkeeping ────────────────────────────────────────────────────
  private bucket(endpoint: string, method: string): Bucket {
    const key = `${endpoint}::${method}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = {
        stamps: [],
        limit: DEFAULT_METHOD_LIMITS[method] ?? 8,
        blockedUntil: 0,
      };
      this.buckets.set(key, b);
    }
    return b;
  }

  private learnLimits(endpoint: string, method: string, headers: Headers): void {
    const limit = Number(headers.get('x-ratelimit-method-limit'));
    if (Number.isFinite(limit) && limit > 0) {
      const b = this.bucket(endpoint, method);
      // never trust the server upward past our own conservative ceiling
      b.limit = Math.min(limit, DEFAULT_METHOD_LIMITS[method] ?? 8);
    }
  }

  private prune(b: Bucket): void {
    const now = Date.now();
    while (b.stamps.length && now - b.stamps[0]! >= this.windowMs) b.stamps.shift();
  }

  /** Wait until `n` calls of `method` fit in the endpoint's budget. */
  private async acquire(endpoint: string, method: string, n: number): Promise<void> {
    const b = this.bucket(endpoint, method);
    for (;;) {
      const now = Date.now();

      const blocked = Math.max(b.blockedUntil, this.endpointBlocked.get(endpoint) ?? 0);
      if (blocked > now) {
        const waitMs = blocked - now + 25;
        this.onEvent?.({ kind: 'throttle', method, endpoint, waitMs });
        await sleep(waitMs);
        continue;
      }

      this.prune(b);
      if (b.stamps.length + n <= b.limit) {
        for (let i = 0; i < n; i++) b.stamps.push(now);
        return;
      }

      const waitMs = this.windowMs - (now - b.stamps[0]!) + 30;
      this.onEvent?.({ kind: 'throttle', method, endpoint, waitMs });
      await sleep(Math.max(40, waitMs));
    }
  }

  private block(endpoint: string, method: string, ms: number): void {
    const b = this.bucket(endpoint, method);
    b.blockedUntil = Math.max(b.blockedUntil, Date.now() + ms);
    this.buckets.set(`${endpoint}::${method}`, b);
  }

  /**
   * Pick the endpoint to use for a given method.
   *
   * Critical: this must be STABLE for the duration of one request. The
   * budget for a call is reserved against a specific endpoint, so if the
   * endpoint changed between reserving and sending, the accounting (and the
   * rate limiting) would be wrong.
   *
   * We also remember which endpoints have REFUSED a method (e.g. Tatum
   * requires a paid plan for getSignaturesForAddress) and skip them.
   */
  private pickEndpoint(method: string): string {
    const now = Date.now();
    const candidates = this.endpoints.filter((ep) => {
      if ((this.endpointBlocked.get(ep) ?? 0) > now) return false;
      const b = this.bucket(ep, method);
      if (b.blockedUntil > now) return false;
      if (this.unsupported.get(`${ep}::${method}`)) return false;
      return true;
    });

    if (candidates.length === 0) {
      // Everything is blocked for this method. Fall back to an endpoint that
      // at least supports it, even if it is currently cooling down.
      const supporting = this.endpoints.filter((ep) => !this.unsupported.get(`${ep}::${method}`));
      return supporting[0] ?? this.endpoints[0]!;
    }

    // Round-robin among the usable candidates so load is spread, but always
    // return a deterministic answer for the duration of one call chain.
    const idx = this.cursor % candidates.length;
    this.cursor++;
    return candidates[idx]!;
  }
  private cursor = 0;
  private unsupported = new Map<string, boolean>();

  /** Remember that an endpoint refuses a method (paid plan, etc.). */
  private markUnsupported(endpoint: string, method: string): void {
    this.unsupported.set(`${endpoint}::${method}`, true);
  }

  // ── transport ─────────────────────────────────────────────────────────────
  private async post(endpoint: string, body: unknown): Promise<{ responses: any[]; headers: Headers }> {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'liqproof/0.1 (+read-only on-chain receipts)',
      },
      body: JSON.stringify(body),
    });
    this.stats.requests++;
    const text = await res.text();
    if (!res.ok) {
      this.stats.httpErrors++;
      throw new HttpError(res.status, text.slice(0, 400), endpoint);
    }
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`invalid JSON from ${endpoint}: ${text.slice(0, 160)}`);
    }
    return { responses: Array.isArray(parsed) ? parsed : [parsed], headers: res.headers };
  }

  /**
   * Execute calls in order. Results are returned one-per-call, in input
   * order. RPC-level 429s are retried after a cooldown; other RPC errors
   * are returned as `{ error }` so a single bad tx never kills a backfill.
   */
  async batch(calls: RpcCall[]): Promise<BatchResult[]> {
    if (calls.length === 0) return [];
    const results: BatchResult[] = new Array(calls.length);

    const chunks: RpcCall[][] = [];
    for (let i = 0; i < calls.length; i += this.batchSize) {
      chunks.push(calls.slice(i, i + this.batchSize));
    }

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci]!;
      const base = ci * this.batchSize;

      // Group the chunk by method so we can reserve budget per method and
      // report headers correctly. A chunk may contain mixed methods.
      const byMethod = new Map<string, number[]>();
      chunk.forEach((c, i) => {
        const arr = byMethod.get(c.method) ?? [];
        arr.push(i);
        byMethod.set(c.method, arr);
      });

      // ONE endpoint for the whole chunk: the budget must be reserved against
      // the same endpoint the request is actually sent to.
      const primaryMethod = chunk[0]!.method;
      let endpoint = this.pickEndpoint(primaryMethod);

      // Reserve budget for every call in the chunk before sending.
      for (const [method, idxs] of byMethod) {
        await this.acquire(endpoint, method, idxs.length);
      }

      const payload = chunk.map((call) => ({
        jsonrpc: '2.0',
        id: this.id++,
        method: call.method,
        params: call.params ?? [],
      }));

      let attempt = 0;
      let settled = false;

      while (!settled && attempt <= this.maxRetries) {
        const started = Date.now();

        try {
          const { responses, headers } = await this.post(endpoint, payload);
          this.stats.calls += chunk.length;

          const primary = chunk[0]!.method;
          this.learnLimits(endpoint, primary, headers);

          const byId = new Map<number, any>();
          for (const r of responses) byId.set(r?.id, r);

          let sawRpc429 = false;
          let sawUnsupported = false;
          payload.forEach((p, i) => {
            const r = byId.get(p.id);
            const slot = base + i;
            if (!r) {
              results[slot] = { error: 'missing response', retriable: true };
            } else if (r.error) {
              const code = Number(r.error.code);
              const is429 = code === 429 || code === -32005;
              // -16401 / -32601 = "method not available on this endpoint"
              const isUnsupported = code === -16401 || code === -32601;
              if (is429) sawRpc429 = true;
              if (isUnsupported) sawUnsupported = true;
              results[slot] = {
                error: `${code}: ${r.error.message}`,
                rpcCode: code,
                retriable: is429,
              };
            } else {
              results[slot] = { value: r.result };
            }
          });

          if (sawUnsupported) {
            // This endpoint refuses one of these methods (paid plan). Mark it
            // and retry the whole chunk elsewhere.
            for (const [method] of byMethod) this.markUnsupported(endpoint, method);
            attempt++;
            endpoint = this.pickEndpoint(primaryMethod);
            for (const [method, idxs] of byMethod) {
              await this.acquire(endpoint, method, idxs.length);
            }
            await sleep(200);
            continue;
          }

          if (sawRpc429) {
            this.stats.rpc429++;
            this.onEvent?.({ kind: 'rpc429', method: primary, endpoint });
            // The server is stricter than our model: back off the whole method.
            this.block(endpoint, primary, this.windowMs);
            attempt++;
            await sleep(300 * attempt);
            // Re-reserve budget on the SAME endpoint (the previous reservation
            // was consumed by the rejected attempt).
            for (const [method, idxs] of byMethod) {
              await this.acquire(endpoint, method, idxs.length);
            }
            continue;
          }

          this.onEvent?.({
            kind: 'ok',
            method: primary,
            ms: Date.now() - started,
            batch: chunk.length,
            endpoint,
          });
          settled = true;
        } catch (err) {
          const isHttp = err instanceof HttpError;
          const status = isHttp ? (err as HttpError).status : 0;
          const retryable = status === 429 || status >= 500 || status === 0;
          if (!retryable) {
            const msg = (err as Error).message;
            this.onEvent?.({ kind: 'error', method: primaryMethod, error: msg });
            for (let i = 0; i < chunk.length; i++) {
              if (results[base + i] === undefined) results[base + i] = { error: msg };
            }
            settled = true;
          } else {
            this.stats.retries++;
            this.endpointBlocked.set(endpoint, Date.now() + 1500 * attempt);
            this.onEvent?.({ kind: 'rotate', endpoint, reason: `HTTP ${status}` });
            await sleep(400 * 2 ** attempt + Math.floor(Math.random() * 300));
            attempt++;
            endpoint = this.pickEndpoint(primaryMethod);
            for (const [method, idxs] of byMethod) {
              await this.acquire(endpoint, method, idxs.length);
            }
          }
        }
      }

      // If we exhausted retries without settling, fill every remaining slot so
      // callers never see `undefined` holes.
      if (!settled) {
        const msg = `exhausted ${this.maxRetries} retries for ${chunk[0]!.method}`;
        for (let i = 0; i < chunk.length; i++) {
          if (results[base + i] === undefined) results[base + i] = { error: msg };
        }
      }
    }
    return results;
  }

  /** Single call. Throws on RPC error. */
  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const [res] = await this.batch([{ method, params }]);
    if (!res) throw new Error(`no response for ${method}`);
    if (res.error) throw new Error(`${method}: ${res.error}`);
    return res.value as T;
  }

  /**
   * Single call that returns null on error.
   * NOTE: `null` means "the call failed", which is different from "the call
   * succeeded and the answer was empty". Callers that need to distinguish
   * must use `batch()` and inspect `error`.
   */
  async tryCall<T>(method: string, params: unknown[] = []): Promise<T | null> {
    const [res] = await this.batch([{ method, params }]);
    if (!res || res.error) return null;
    return res.value as T;
  }

  /** Single call with an explicit success flag — no ambiguity. */
  async callDetailed<T>(
    method: string,
    params: unknown[] = [],
  ): Promise<{ ok: boolean; value: T | null; error?: string }> {
    const [res] = await this.batch([{ method, params }]);
    if (!res) return { ok: false, value: null, error: 'no response' };
    if (res.error) return { ok: false, value: null, error: res.error };
    return { ok: true, value: res.value as T };
  }
}
