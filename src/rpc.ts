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

import { fetchJson, HttpError, hostedEnvironment } from './util.js';

/**
 * The free public Solana endpoints, in the order they are tried.
 *
 * `api.mainnet-beta.solana.com` is the canonical one, and it works from a
 * normal machine. It does NOT work from a Cloudflare Worker: the endpoint
 * answers HTTP 403 with "Your IP or provider is blocked from this endpoint",
 * because a Worker egresses from shared Cloudflare IP addresses and Solana
 * blocks that range. Measured from the Worker's own edge on 2026-12-07:
 *
 *   api.mainnet-beta.solana.com             403  blocked for Cloudflare IPs
 *   solana-mainnet.gateway.tatum.io         200  works
 *   solana-rpc.publicnode.com               200  works
 *   rpc.ankr.com/solana                     403  needs a key
 *   solana.api.onfinality.io/public         429  needs a key
 *   endpoints.omniatech.io/...              521  origin down
 *   solana.drpc.org                         400  paid plan
 *
 * So the Worker needs at least two working endpoints, and the pool has to
 * treat a 403 as "this endpoint refuses us" rather than as a permanent
 * failure - otherwise every call that lands on the first endpoint is simply
 * lost.
 *
 * Tatum is kept first among the fallbacks because it was measured working
 * from the Worker, and publicnode second because it was measured working
 * too. Two independent providers means one of them going down does not take
 * the receipt with it.
 */
export const DEFAULT_ENDPOINTS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-mainnet.gateway.tatum.io',
  'https://solana-rpc.publicnode.com',
];

/**
 * The endpoints that actually answer from a Cloudflare Worker's egress.
 *
 * `api.mainnet-beta.solana.com` is left out on purpose: it refuses every
 * request from Cloudflare's shared IP range with HTTP 403, so including it
 * costs one wasted round trip per method AND starts a 60-second block on the
 * pool. Two working endpoints are enough: Tatum first (it was measured
 * serving every method a receipt needs except the two paid ones), publicnode
 * second.
 */
export const HOSTED_ENDPOINTS = [
  'https://solana-mainnet.gateway.tatum.io',
  'https://solana-rpc.publicnode.com',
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
  /**
   * how long an endpoint is benched after it answers 429
   */
  blockMs?: number;
  /**
   * How long a call may wait for a rate-limited endpoint.
   *
   * Defaults to 1.5 s in the hosted environment and 60 s on a workstation.
   */
  maxWaitMs?: number;
  /**
   * How long the circuit stays open after every endpoint closed at once.
   *
   * Defaults to 5 s in the hosted environment and 0 on a workstation.
   */
  circuitMs?: number;
  /**
   * Stick to the first endpoint that answers instead of round-robining.
   *
   * Defaults to true in the hosted environment. See `pickEndpoint`.
   */
  sticky?: boolean;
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
  /**
   * The endpoint that served this call.
   *
   * It is recorded because a caller sometimes needs to know WHICH provider
   * answered before it can ask an INDEPENDENT second provider. The
   * cross-check in `src/curve.ts` is that caller: an empty answer from one
   * provider is only evidence if a DIFFERENT provider agrees.
   */
  endpoint?: string;
}

export class RpcPool {
  readonly endpoints: string[];
  private readonly batchSize: number;
  private readonly windowMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly blockMs: number;
  private readonly maxWaitMs: number;
  private readonly sticky: boolean;
  private readonly verbose: boolean;
  private readonly onEvent?: (event: RpcEvent) => void;
  private readonly buckets = new Map<string, Bucket>();
  private readonly endpointBlocked = new Map<string, number>();
  private id = 1;

  /** counters for the doctor command */
  readonly stats = { requests: 0, calls: 0, rpc429: 0, httpErrors: 0, retries: 0 };

  constructor(opts: RpcPoolOptions = {}) {
    // In the hosted environment the free endpoints behave differently enough
    // that the default settings are wrong: one of them refuses Cloudflare
    // outright, and the others answer slowly enough that a patient retry
    // ladder would blow the request deadline. So the hosted pool uses the
    // endpoints that work there, fewer retries, a shorter HTTP timeout and a
    // shorter bench after a 429.
    const hosted = hostedEnvironment();
    this.endpoints = opts.endpoints?.length
      ? opts.endpoints
      : hosted
        ? HOSTED_ENDPOINTS
        : DEFAULT_ENDPOINTS;
    this.batchSize = opts.batchSize ?? 20;
    this.windowMs = opts.windowMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? (hosted ? 3 : 5);
    this.timeoutMs = opts.timeoutMs ?? (hosted ? 8_000 : 25_000);
    this.blockMs = opts.blockMs ?? (hosted ? 2_000 : this.windowMs);
    // How long a call may wait for a rate-limited endpoint before the pool
    // gives up and reports the refusal instead.
    //
    // MEASURED (2026-12-07, from the Worker's own edge): the free endpoint
    // answers HTTP 429 with `retry-after: 60` and keeps refusing for the
    // whole minute. A hosted receipt has a 25-second deadline, so waiting a
    // minute for the window to open guarantees the request times out. The
    // hosted pool therefore gives up quickly and says WHY, and the caller
    // can serve a cached or published answer instead.
    this.maxWaitMs = opts.maxWaitMs ?? (hosted ? 1_500 : 60_000);
    // How long the pool keeps the circuit open after every endpoint closed
    // at once. Long enough to cover the rest of one receipt build, short
    // enough that the next request still finds the endpoints fresh.
    this.circuitMs = opts.circuitMs ?? (hosted ? 5_000 : 0);
    // Sticking to one working endpoint is right where the free tiers are
    // unevenly fast (measured: one endpoint answers in 50 ms, the other
    // takes 3 s when it is rate limited) and wrong where three independent
    // providers should share the load.
    this.sticky = opts.sticky ?? hosted;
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

  /**
   * Wait until `n` calls of `method` fit in the endpoint's budget.
   *
   * Returns false when the wait would be too long to be worth it, which is
   * the normal answer in the hosted environment: the free endpoints answer
   * HTTP 429 with `retry-after: 60`, and a request that waits a minute for
   * the window to open has already missed the deadline it was serving.
   *
   * The answer says WHY, because the three failures need three different
   * answers from the caller:
   *
   *   • 'rate-limited' - every endpoint is busy; the chunk waits or fails.
   *   • 'oversized'    - the chunk asks for more calls than the window
   *                      allows; the caller SPLITS it and tries again.
   *   • 'banned'       - the limiter allows no calls of this method at all.
   */
  private async acquire(
    endpoint: string,
    method: string,
    n: number,
  ): Promise<{ ok: true } | { ok: false; reason: 'rate-limited' | 'oversized' | 'banned' }> {
    const b = this.bucket(endpoint, method);

    // A method the limiter allows NO calls of is never sent. MEASURED DEFECT,
    // found by the second 2026-12-12 adversarial review: `getProgramAccounts`
    // has a limit of zero ("banned"), the old code clamped the reservation to
    // zero, and the chunk went out with NOTHING reserved.
    if (b.limit <= 0) return { ok: false, reason: 'banned' };

    // A chunk can ask for more calls than the whole window allows. Without
    // this check the loop below can never take a slot, the stamp list stays
    // EMPTY, and the wait computed from `stamps[0]` is NaN - which is `false`
    // for every comparison and `0` for setTimeout, so `batch()` spins forever.
    // MEASURED DEFECT, found by the 2026-12-12 adversarial review.
    //
    // The old code CLAMPED the reservation to the limit and sent the chunk
    // whole: the limiter reserved 9 while 10 calls went out. MEASURED DEFECT,
    // found by the second 2026-12-12 adversarial review. Now the chunk is
    // SPLIT by the caller instead, so the pool never sends more calls of a
    // method than it reserved.
    if (n > b.limit) return { ok: false, reason: 'oversized' };

    for (;;) {
      const now = Date.now();

      const blocked = Math.max(b.blockedUntil, this.endpointBlocked.get(endpoint) ?? 0);
      if (blocked > now) {
        const waitMs = blocked - now + 25;
        if (waitMs > this.maxWaitMs) return { ok: false, reason: 'rate-limited' };
        this.onEvent?.({ kind: 'throttle', method, endpoint, waitMs });
        await sleep(waitMs);
        continue;
      }

      this.prune(b);
      if (b.stamps.length + n <= b.limit) {
        for (let i = 0; i < n; i++) b.stamps.push(now);
        return { ok: true };
      }

      // When the list is empty nothing can be pruned, so wait one short step
      // and re-check rather than computing a wait from a stamp that is not
      // there.
      const oldest = b.stamps[0];
      const waitMs = oldest === undefined ? 40 : this.windowMs - (now - oldest) + 30;
      if (waitMs > this.maxWaitMs) return { ok: false, reason: 'rate-limited' };
      this.onEvent?.({ kind: 'throttle', method, endpoint, waitMs });
      await sleep(Math.max(40, waitMs));
    }
  }

  /**
   * The circuit breaker.
   *
   * When every endpoint is closed at once, the pool opens the circuit for a
   * moment and every later call fails immediately instead of waiting out
   * the same window again.
   *
   * MEASURED (2026-12-07, from the Worker's own edge): a hosted receipt
   * needs three RPC calls. With the endpoints closed, each call used to
   * wait out the maximum wait before giving up, so the build spent four
   * seconds discovering what the first call had already proved. With the
   * circuit open, the first call pays the wait and the other two are
   * answered immediately.
   */
  private circuitOpenUntil = 0;

  /** How long the circuit stays open after every endpoint closed at once. */
  private readonly circuitMs: number;

  private circuitOpen(reason: string): void {
    this.circuitOpenUntil = Date.now() + this.circuitMs;
    this.onEvent?.({ kind: 'error', method: 'pool', error: reason });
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
   *
   * MEASURED (2026-12-07, from the Worker's own edge): round-robin across
   * the two reachable endpoints is actively harmful. The two are not
   * equally fast:
   *
   *   solana-mainnet.gateway.tatum.io   ~50 ms per call, then HTTP 429
   *                                      after about eight sequential calls
   *   solana-rpc.publicnode.com         ~30 ms when it works, but a
   *                                      rate-limited answer (-32005)
   *                                      arrives after about THREE
   *                                      SECONDS
   *
   * Alternating between them therefore turned a four-call receipt into a
   * 43-second one: every other call waited three seconds on publicnode and
   * then rotated back to Tatum, which had by then exhausted its burst.
   *
   * So the hosted pool STICKS to the first endpoint that answers and only
   * moves on when that endpoint actually refuses (401/403/429). The
   * workstation pool keeps the round-robin, where spreading the load across
   * three independent providers is the right thing to do.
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

    if (this.stickyEndpoint) {
      // Stay on the endpoint that is already working.
      const current = candidates.find((ep) => ep === this.stickyEndpoint);
      if (current) return current;
      this.stickyEndpoint = undefined;
    }

    // Round-robin among the usable candidates so load is spread, but always
    // return a deterministic answer for the duration of one call chain.
    const idx = this.cursor % candidates.length;
    this.cursor++;
    const chosen = candidates[idx]!;
    if (this.sticky) this.stickyEndpoint = chosen;
    return chosen;
  }
  private cursor = 0;
  /**
   * The endpoint this pool has settled on.
   *
   * Set on the first successful call and kept until that endpoint refuses.
   */
  private stickyEndpoint?: string;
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
      // MEASURED DEFECT, found by the 2026-12-12 adversarial review: the
      // timeout was documented and stored, and never applied. A server that
      // accepts the connection and never answers hung the caller forever -
      // the Worker's deadline rejected the outer promise, but the socket and
      // the pending fetch stayed alive, and the CLI has no deadline at all.
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    this.stats.requests++;
    const text = await res.text();
    if (!res.ok) {
      this.stats.httpErrors++;
      // The server tells us when to come back. MEASURED (2026-12-07, from
      // the Worker's own edge): the free Tatum endpoint answers HTTP 429
      // with `retry-after: 60` once its burst of about five calls is used
      // up, and keeps answering 429 for the whole minute after that.
      const retryAfter = Number(res.headers.get('retry-after') ?? 0);
      throw new HttpError(
        res.status,
        text.slice(0, 400),
        endpoint,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0,
      );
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
   *
   * The pool NEVER sends more calls of a method than it reserved budget for.
   * MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
   * reservation was clamped to the limit while the chunk was sent whole, so
   * the limiter measured 9 calls while 10 went out.
   */
  async batch(calls: RpcCall[]): Promise<BatchResult[]> {
    if (calls.length === 0) return [];
    const results: BatchResult[] = new Array(calls.length);

    // A call the limiter allows NO calls of is never sent.
    //
    // MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
    // `getProgramAccounts` has a limit of zero ("banned"), the reservation
    // was clamped to zero, and the chunk went out with NOTHING reserved.
    const allowed: Array<{ call: RpcCall; index: number }> = [];
    for (let i = 0; i < calls.length; i++) {
      const call = calls[i]!;
      const limit = DEFAULT_METHOD_LIMITS[call.method] ?? 8;
      if (limit <= 0) {
        results[i] = {
          error: `${call.method} was not attempted: this server's rate limiter allows no calls of that method`,
          retriable: false,
        };
        continue;
      }
      allowed.push({ call, index: i });
    }
    if (allowed.length === 0) return results;

    // The chunks. Each one carries the call AND the result slot that call
    // belongs to, because a chunk can be split and re-queued below and a
    // running offset would not survive that.
    const queue: Array<Array<{ call: RpcCall; index: number }>> = [];
    {
      // A chunk never holds more of one method than its window allows.
      let cur: Array<{ call: RpcCall; index: number }> = [];
      const perMethod = new Map<string, number>();
      for (const entry of allowed) {
        const cap = Math.min(this.batchSize, DEFAULT_METHOD_LIMITS[entry.call.method] ?? 8);
        const used = perMethod.get(entry.call.method) ?? 0;
        if (cur.length >= this.batchSize || used >= cap) {
          queue.push(cur);
          cur = [];
          perMethod.clear();
        }
        cur.push(entry);
        perMethod.set(entry.call.method, used + 1);
      }
      if (cur.length) queue.push(cur);
    }

    while (queue.length) {
      const chunk = queue.shift()!;

      // The circuit is open: every endpoint was closed a moment ago, and
      // nothing has changed since. Say so immediately.
      if (Date.now() < this.circuitOpenUntil) {
        const msg =
          `every RPC endpoint is rate-limited right now (the free tiers answer HTTP 429 ` +
          `with retry-after: 60); ${chunk[0]!.call.method} was not attempted`;
        for (const entry of chunk) {
          results[entry.index] = { error: msg, retriable: true };
        }
        continue;
      }

      // Group the chunk by method so we can reserve budget per method and
      // report headers correctly. A chunk may contain mixed methods.
      const byMethod = new Map<string, number[]>();
      chunk.forEach((entry, i) => {
        const arr = byMethod.get(entry.call.method) ?? [];
        arr.push(i);
        byMethod.set(entry.call.method, arr);
      });

      // ONE endpoint for the whole chunk: the budget must be reserved against
      // the same endpoint the request is actually sent to.
      const primaryMethod = chunk[0]!.call.method;
      let endpoint = this.pickEndpoint(primaryMethod);

      // Reserve budget for every call in the chunk before sending.
      //
      // If no endpoint has budget right now, the chunk is failed HERE rather
      // than queued behind a rate limit: in the hosted environment the wait
      // would be longer than the request's own deadline.
      let reserved = true;
      let refusal: 'rate-limited' | 'oversized' | 'banned' = 'rate-limited';
      for (const [method, idxs] of byMethod) {
        const answer = await this.acquire(endpoint, method, idxs.length);
        if (!answer.ok) {
          reserved = false;
          refusal = answer.reason;
          break;
        }
      }
      if (!reserved) {
        // The chunk asks for more calls of a method than the endpoint's
        // window allows. It is SPLIT, not clamped: the pool must not send
        // calls it did not reserve.
        //
        // A chunk that does not fit in what is LEFT of the window is split
        // too: the part that fits is sent, and the rest is reported. A
        // chunk of one call that does not fit is the end of it.
        if ((refusal === 'oversized' || refusal === 'rate-limited') && chunk.length > 1) {
          const mid = Math.ceil(chunk.length / 2);
          queue.unshift(chunk.slice(mid), chunk.slice(0, mid));
          continue;
        }
        const msg =
          refusal === 'banned'
            ? `${primaryMethod} was not attempted: this server's rate limiter allows no calls of that method`
            : `every RPC endpoint is rate-limited right now (the free tiers answer HTTP 429 ` +
              `with retry-after: 60); ${primaryMethod} was not attempted`;
        this.onEvent?.({ kind: 'error', method: primaryMethod, error: msg });
        for (const entry of chunk) {
          results[entry.index] = { error: msg, retriable: true };
        }
        // Every endpoint is closed: open the circuit so the rest of this
        // build fails immediately instead of waiting the same window again.
        this.circuitOpen(msg);
        continue;
      }

      const payload = chunk.map((entry) => ({
        jsonrpc: '2.0',
        id: this.id++,
        method: entry.call.method,
        params: entry.call.params ?? [],
      }));

      let attempt = 0;
      let settled = false;

      while (!settled && attempt <= this.maxRetries) {
        const started = Date.now();

        try {
          const { responses, headers } = await this.post(endpoint, payload);
          this.stats.calls += chunk.length;

          const primary = chunk[0]!.call.method;
          this.learnLimits(endpoint, primary, headers);

          const byId = new Map<number, any>();
          for (const r of responses) byId.set(r?.id, r);

          let sawRpc429 = false;
          let sawUnsupported = false;
          payload.forEach((p, i) => {
            const r = byId.get(p.id);
            const slot = chunk[i]!.index;
            if (!r) {
              results[slot] = { error: 'missing response', retriable: true, endpoint };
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
                endpoint,
              };
            } else {
              results[slot] = { value: r.result, endpoint };
            }
          });

          if (sawUnsupported) {
            // This endpoint refuses one of these methods (paid plan). Mark it
            // and retry the whole chunk elsewhere.
            for (const [method] of byMethod) this.markUnsupported(endpoint, method);
            attempt++;
            endpoint = this.pickEndpoint(primaryMethod);
            let ok = true;
            for (const [method, idxs] of byMethod) {
              const answer = await this.acquire(endpoint, method, idxs.length);
              if (!answer.ok) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
            await sleep(200);
            continue;
          }

          if (sawRpc429) {
            this.stats.rpc429++;
            this.onEvent?.({ kind: 'rpc429', method: primary, endpoint });
            // The server is stricter than our model: back off the whole method.
            this.block(endpoint, primary, this.blockMs);
            attempt++;
            // Rotate to a DIFFERENT endpoint instead of sleeping here.
            //
            // MEASURED (2026-12-07, from the Worker's own edge): the old
            // behaviour - sleep 300 * attempt ms, then re-reserve on the
            // SAME endpoint - spent 43 seconds on a receipt that needs four
            // calls. Every retry re-hit an endpoint that had already said
            // "no", and the exponential sleep grew with each attempt.
            //
            // A 429 is not "try again in a moment", it is "this endpoint is
            // done for now": the other provider is the answer. So the
            // endpoint is benched and the call is re-sent elsewhere, with
            // only a token pause to let the rotation settle.
            await sleep(this.sticky ? 50 : 300 * attempt);
            endpoint = this.pickEndpoint(primaryMethod);
            // Re-reserve budget (the previous reservation was consumed by the
            // rejected attempt).
            let ok = true;
            for (const [method, idxs] of byMethod) {
              const answer = await this.acquire(endpoint, method, idxs.length);
              if (!answer.ok) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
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
          // 401 and 403 are not transient. They mean "this endpoint refuses
          // us" - a blocked Cloudflare egress range, a missing key, a paid
          // plan. Retrying the same endpoint cannot help, and treating it as
          // a terminal failure loses the call entirely.
          //
          // Measured from the Worker edge: api.mainnet-beta.solana.com
          // answers 403 for every request from Cloudflare's shared IPs.
          // Before this was handled, every RPC call that landed on that
          // endpoint was dropped on the floor instead of being retried
          // against an endpoint that would answer.
          const refused = status === 401 || status === 403;
          if (!retryable && !refused) {
            const msg = (err as Error).message;
            this.onEvent?.({ kind: 'error', method: primaryMethod, error: msg });
            for (const entry of chunk) {
              if (results[entry.index] === undefined) results[entry.index] = { error: msg };
            }
            settled = true;
          } else {
            this.stats.retries++;
            // A refusal is about the endpoint, not about this method, so it
            // blocks the endpoint for every method - and for long enough
            // that the next calls do not land on it either.
            //
            // The server's own `retry-after` wins. MEASURED (2026-12-07, from
            // the Worker's own edge): the free endpoint answers HTTP 429 with
            // `retry-after: 60` and keeps refusing for the whole minute, so
            // a 1.5-second bench just means the next call walks straight
            // back into the same wall.
            const serverWindow = isHttp ? (err as HttpError).retryAfterMs : 0;
            const blockMs = refused
              ? 60_000
              : serverWindow > 0
                ? serverWindow
                : 1500 * attempt;
            this.endpointBlocked.set(endpoint, Date.now() + blockMs);
            this.onEvent?.({
              kind: 'rotate',
              endpoint,
              reason: `HTTP ${status}`,
            });
            // Rotate quickly. The endpoint is already benched above, so the
            // sleep only exists to avoid an instant re-hit; it must not grow
            // with the attempt count.
            //
            // MEASURED (2026-12-07, from the Worker's own edge): the old
            // backoff - 400 * 2**attempt ms plus jitter - was the single
            // biggest cost in a hosted receipt build. A receipt that needs
            // four RPC calls spent 43 seconds and 22 requests (13 of them
            // 429s) because of it. The receipt is built from the chain, not
            // from the backoff schedule.
            await sleep(this.sticky ? 50 : 400 + Math.floor(Math.random() * 300));
            attempt++;
            // The endpoint that just failed is no longer the sticky one.
            if (this.stickyEndpoint === endpoint) this.stickyEndpoint = undefined;
            endpoint = this.pickEndpoint(primaryMethod);
            let ok = true;
            for (const [method, idxs] of byMethod) {
              const answer = await this.acquire(endpoint, method, idxs.length);
              if (!answer.ok) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
          }
        }
      }

      // If we exhausted retries without settling, fill every remaining slot so
      // callers never see `undefined` holes.
      if (!settled) {
        const msg = `exhausted ${this.maxRetries} retries for ${chunk[0]!.call.method}`;
        for (const entry of chunk) {
          if (results[entry.index] === undefined) {
            results[entry.index] = { error: msg, retriable: true };
          }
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

  /**
   * Single call with an explicit success flag — no ambiguity.
   *
   * The endpoint that answered is returned too, because a caller that wants
   * a SECOND OPINION needs to know which provider to avoid asking twice.
   */
  async callDetailed<T>(
    method: string,
    params: unknown[] = [],
  ): Promise<{ ok: boolean; value: T | null; error?: string; endpoint?: string }> {
    const [res] = await this.batch([{ method, params }]);
    if (!res) return { ok: false, value: null, error: 'no response' };
    if (res.error) {
      return { ok: false, value: null, error: res.error, endpoint: res.endpoint };
    }
    return { ok: true, value: res.value as T, endpoint: res.endpoint };
  }

  /**
   * A call to ONE named endpoint.
   *
   * WHY THIS EXISTS
   *
   * On the free tiers, one method has a special property: it answers
   * SUCCESSFULLY with an empty result instead of refusing.
   * `getSignaturesForAddress` is that method.
   *
   * MEASURED on 2026-12-08, from this machine:
   *
   *   solana-rpc.publicnode.com   answered `[]` for a pool that
   *                               demonstrably had history, and answered
   *                               three real signatures for the SAME
   *                               address on the SAME day
   *   solana-mainnet.gateway.tatum.io
   *                               refused outright (-16401, "not available
   *                               for anonymous access")
   *   api.mainnet-beta.solana.com answered with real signatures
   *
   * So an empty array is NOT evidence that a pool has no history. It is
   * evidence that ONE provider did not serve the question.
   *
   * `batch()` cannot answer that question: it picks one endpoint for the
   * whole chunk and rotates only on an ERROR, never on a successful-but-
   * empty answer. So this method exists to put the question to a named
   * endpoint and report exactly what that endpoint said.
   *
   * It never throws: a caller asking a second provider must get an answer
   * even when the answer is "this one did not answer either".
   */
  async callOn<T>(
    endpoint: string,
    method: string,
    params: unknown[] = [],
  ): Promise<{ ok: boolean; value: T | null; error?: string }> {
    if (!(await this.acquire(endpoint, method, 1))) {
      return { ok: false, value: null, error: 'rate limited' };
    }
    const payload = [{ jsonrpc: '2.0', id: this.id++, method, params }];
    try {
      const { responses, headers } = await this.post(endpoint, payload);
      this.stats.calls += 1;
      this.learnLimits(endpoint, method, headers);
      const r = responses[0];
      if (!r) return { ok: false, value: null, error: 'missing response' };
      if (r.error) {
        const code = Number(r.error.code);
        // -16401 / -32601 = "this endpoint does not serve this method".
        if (code === -16401 || code === -32601) {
          this.markUnsupported(endpoint, method);
        }
        return { ok: false, value: null, error: `${code}: ${r.error.message}` };
      }
      return { ok: true, value: r.result as T };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, value: null, error: msg };
    }
  }

  /**
   * The endpoints of this pool, minus the one just used.
   *
   * Used for the second opinion: an empty answer from one provider is only
   * meaningful when a second, independent provider has been asked.
   */
  otherEndpoints(exclude: string): string[] {
    return this.endpoints.filter((ep) => ep !== exclude);
  }
}
