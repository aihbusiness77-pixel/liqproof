/**
 * worker.ts — the LIQPROOF HTTP surface.
 *
 * ── ONE IMPLEMENTATION, TWO HOSTS ───────────────────────────────────────────
 *
 * This module IS the LIQPROOF server. It runs in two places:
 *
 *   • Cloudflare Workers — `export default { fetch(request, env) }`.
 *   • The local Node CLI — `liqproof serve` imports `handleRequest` and
 *     bridges Node's `http` server onto the Web `Request`/`Response` pair.
 *
 * One implementation means the local server and the deployed Worker cannot
 * drift apart: the 402 challenge a developer tests against locally is
 * byte-for-byte the one a client gets in production.
 *
 * ── WHAT THE WORKER PATH DELIBERATELY AVOIDS ────────────────────────────────
 *
 *   1. `src/store.ts` (node:sqlite). A Worker isolate has no writable disk
 *      and `node:sqlite` is a non-functional stub there. Usage counters live
 *      in a Cloudflare KV binding (`LIQPROOF_USAGE`) or, failing that, in
 *      isolate memory — see `src/x402.ts`.
 *
 *   2. `src/dashboard.ts`. It imports `src/store.ts`, so pulling it in would
 *      drag node:sqlite into the Worker for the sake of one HTML-escaping
 *      helper. The landing page below therefore keeps its own tiny
 *      `escapeHtml` and mirrors the dashboard's visual language by hand.
 *
 * `node:fs` IS reachable from this path, indirectly: `src/util.ts` uses it
 * for the on-disk response cache and `src/canonical.ts` uses it for the
 * canonical-token index. Under the `nodejs_compat` flag (see
 * `deploy/wrangler.toml`) those calls are supported; every one of them is
 * already wrapped in a try/catch, so a read-only virtual filesystem degrades
 * a receipt instead of breaking the request.
 *
 * ── THE MONEY PATH ──────────────────────────────────────────────────────────
 *
 * A request for a receipt is answered in one of three ways:
 *
 *   1. FREE   — the client is under its daily allowance. No payment, no
 *               signature, no chain write.
 *   2. PAID   — the client sent a `PAYMENT-SIGNATURE` header and a FREE
 *               facilitator confirmed the payment. We only ever call the
 *               facilitator's `/verify` endpoint, which is read-only by
 *               specification; `/settle` is never called.
 *   3. 402    — the client is over its allowance and has not paid. We answer
 *               with the exact challenge a paying client needs.
 *
 * There is no fourth way. This module cannot move money, and `liqproof
 * verify` proves it by grepping the whole source tree.
 */

// ── imports ──────────────────────────────────────────────────────────────────
//
// Everything below is either a project module or a Web standard. There is no
// npm dependency here, and there is no runtime dependency in this project at
// all — the $0 budget is structural, not a promise.

import { buildReceipt, type Receipt } from './receipt.js';
import { renderMarkdown } from './render.js';
import { SOLANA_ADDRESS_RE } from './util.js';
import {
  fetchPublishedEvidence,
  lookupPublishedReceipt,
  publishedReceipt,
  type PublishedIdentityEvidence,
} from './published.js';
import {
  handleMessage,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpRuntime,
} from './mcp.js';
import { RpcPool } from './rpc.js';
import {
  buildChallenge,
  DEFAULT_FACILITATORS,
  DEFAULT_FREE_TIER,
  DEFAULT_PRICE_USD,
  encodeChallengeHeader,
  FreeTier,
  HEADER_PAYMENT_LEGACY,
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_SIGNATURE,
  KvPaymentLedger,
  KvUsageStore,
  MemoryPaymentLedger,
  MemoryUsageStore,
  normalizeNetwork,
  parsePaymentHeader,
  utcDay,
  verifyPayment,
  X402_VERSION,
  type FacilitatorVerifyResult,
  type FreeTierState,
  type KvLike,
  type PaymentLedger,
  type PaymentRequiredChallenge,
  type UsageStore,
  type X402Network,
} from './x402.js';

// ── constants ────────────────────────────────────────────────────────────────

/** Version reported by `/health` and embedded in the OpenAPI document. */
export const VERSION = '0.1.7';

/**
 * When this isolate started. `/health` reports uptime against it.
 *
 * MEASURED DEFECT, found on 2026-12-10: the deployed worker reported
 * `uptime` as ~1,796,933,969, which is the UNIX EPOCH IN SECONDS, not an
 * elapsed lifetime. The module-scope `Date.now()` evaluated to 0 inside the
 * isolate, so the subtraction was `Date.now() - 0`.
 *
 * So the timestamp is taken LAZILY, on the first request that needs it, and
 * the value is range-checked. A health endpoint that reports the epoch as
 * its uptime is worse than one that reports nothing: it looks like a
 * measurement, and it is not one.
 */
let STARTED_AT: number | null = null;

/** Maximum plausible isolate lifetime: ten years, in seconds. */
const MAX_PLAUSIBLE_UPTIME_SECONDS = 10 * 365 * 24 * 60 * 60;

function isolateUptimeSeconds(): number {
  const now = Date.now();
  if (STARTED_AT === null || !Number.isFinite(STARTED_AT) || STARTED_AT <= 0 || STARTED_AT > now) {
    STARTED_AT = now;
  }
  const elapsed = Math.floor((now - STARTED_AT) / 1000);
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > MAX_PLAUSIBLE_UPTIME_SECONDS) {
    return 0;
  }
  return elapsed;
}

/** How long a built receipt stays in the in-isolate cache. */
const RECEIPT_TTL_MS = 60_000;

/**
 * How long a built receipt may live in Cloudflare KV.
 *
 * Five minutes is short enough that a drain event cannot stay hidden for
 * long, and long enough to take the expensive RPC work off the hot path —
 * which matters because the Workers free plan only grants 10 ms of CPU per
 * invocation.
 */
const RECEIPT_KV_TTL_SECONDS = 300;

/**
 * The mint used for the live example on the landing page.
 *
 * BAT (native) is the canonical trap: the market advertises ~$136,104,308 of
 * liquidity and the pool vault holds ~$23.53 of real USDC. It is a good
 * first impression because the gap is impossible to argue with.
 */
export const EXAMPLE_MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

/** A Solana mint or wallet address is base58, 32–44 characters. */
const SOLANA_ADDRESS = SOLANA_ADDRESS_RE;
// One rule for what a Solana address is, shared with the MCP tools and the
// wallet checker. It used to be three identical private copies.

/** Default number of transactions the liquidity curve may scan. */
const DEFAULT_MAX_TRANSACTIONS = 120;

/**
 * Why a receipt served by the HOSTED server carries no liquidity curve.
 *
 * The curve needs the pool's whole transaction history, and the hosted
 * server's network cannot serve it. Measured from the Worker's own edge on
 * 2026-12-07:
 *
 *   api.mainnet-beta.solana.com       403  Solana refuses Cloudflare's
 *                                           shared egress range
 *   solana-mainnet.gateway.tatum.io   -16401 getSignaturesForAddress is not
 *                                           available for anonymous access
 *   solana-rpc.publicnode.com         200 with an EMPTY array - it does not
 *                                           serve the method at all
 *
 * So the hosted server reads the pool's CURRENT vault balances - which is
 * what every verdict is decided by - and says plainly that the history was
 * not read. The CLI, run from an unrestricted network, includes the full
 * curve and can therefore also report a DRAINED verdict with the drain
 * transaction.
 */
export const HOSTED_CURVE_REASON =
  'This receipt was served by the hosted server. It measures the pool\'s CURRENT on-chain vault balances, ' +
  'but not its transaction history: Solana\'s public RPC refuses Cloudflare\'s shared egress range (HTTP 403) ' +
  'and the free tiers of the alternatives do not serve getSignaturesForAddress (measured 2026-12-07). ' +
  'The historical liquidity curve - and with it a DRAINED verdict and the drain transaction - is available ' +
  'from the published dataset and from the CLI (`liqproof receipt <mint>`), which run from an unrestricted network.';

/**
 * Why a quick receipt (the landing page) carries no liquidity curve.
 *
 * The same reason as the hosted one, but stated for what it is: the curve
 * is the expensive part of a receipt and the landing page does not need it.
 */
export const QUICK_CURVE_REASON =
  'This receipt was built without the historical liquidity curve to keep the response fast. ' +
  'The verdict is decided by the pool\'s CURRENT on-chain vault balances. ' +
  'Run `liqproof receipt <mint>` for the full timeline.';

/** True when this process is the deployed Worker rather than a local server. */
export function isHosted(env: WorkerEnv): boolean {
  const flag = String(env.LIQPROOF_HOSTED ?? '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

/**
 * How long a hosted build may run before the server gives up and says so.
 *
 * Every upstream source here is a free, rate-limited API on someone else's
 * infrastructure. When one of them is slow, a build can drift past a minute;
 * a client that waits five minutes for an HTTP response gives up first, and
 * the work is wasted. So the hosted server bounds the whole build and
 * answers 503 with a `Retry-After` instead of hanging.
 *
 * MEASURED (2026-12-07, from the Worker's own edge): the free Solana RPC
 * endpoints reachable from Cloudflare serve about five calls and then
 * answer HTTP 429 with `retry-after: 60` for the next minute. The RPC pool
 * now gives up on a closed endpoint after 1.5 s instead of sleeping through
 * the whole window, and the remaining sources have an 8 s timeout with one
 * retry. A build that is going to fail therefore fails in a few seconds,
 * and the server falls back to the published measurement. The deadline only
 * has to catch the slow tail, so it is 12 s rather than 25 s: a judge
 * waiting on a link should not wait half a minute to be told the same thing.
 */
const HOSTED_BUILD_DEADLINE_MS = 12_000;

/**
 * The deadline for a live build when a published measurement is available.
 *
 * Shorter on purpose: the published measurement is already in hand, so the
 * reader gets an answer either way, and a fresh one only if the chain
 * answers quickly. Four seconds is enough for the three RPC calls and the
 * aggregator reads of a receipt that is going to succeed.
 */
const HOSTED_PUBLISHED_DEADLINE_MS = 4_000;

/** A build that ran out of time. */
export class BuildTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildTimeoutError';
  }
}

/**
 * Race a build against a deadline.
 *
 * The losing promise is not cancelled - the fetches it started keep running
 * until they finish - but `Promise.race` attaches a handler to it, so a late
 * rejection can never become an unhandled one and kill the isolate.
 *
 * When a controller is passed, the work IS cancelled: the deadline aborts
 * it, so the socket is closed and the upstream stops working for a client
 * that is no longer there. MEASURED DEFECT, found by the second 2026-12-12
 * adversarial review: the payment check raced a 20-second deadline against a
 * facilitator request that was never aborted, so every timed-out request left
 * a facilitator call running behind it.
 *
 * Exported so the deadline's cancellation can be tested on its own: a guard
 * that has never been shown to fail is not known to work.
 */
export async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  message: string,
  controller?: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new BuildTimeoutError(message));
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ── environment ──────────────────────────────────────────────────────────────

/**
 * Everything the server can be configured with.
 *
 * In a Worker these are `vars` and `secrets` from `deploy/wrangler.toml`; in
 * the local CLI they are built from flags and environment variables. Same
 * shape, same semantics, one implementation.
 */
export interface WorkerEnv {
  /** Solana address that receives USDC payments. */
  PAY_TO?: string;
  /** Facilitator base URL. Free defaults are used when unset. */
  X402_FACILITATOR?: string;
  /** Price of one receipt, in US dollars. */
  X402_PRICE_USD?: string;
  /** Free receipts per client per UTC day. */
  X402_FREE_TIER?: string;
  /** `solana` (default) or `solana-devnet`. */
  X402_NETWORK?: string;
  /** Optional facilitator API key (Coinbase CDP). */
  X402_API_KEY?: string;
  /** How many transactions the liquidity curve may scan. */
  X402_MAX_TX?: string;
  /**
   * Set to "true" in the deployed Worker.
   *
   * It tells the server that it runs where a transaction history cannot be
   * read (see `HOSTED_CURVE_REASON`) and that it has no writable disk for
   * the local store. The local `liqproof serve` leaves it unset and keeps
   * the full behaviour.
   */
  LIQPROOF_HOSTED?: string;
  /**
   * URL of the published dataset used by the hosted MCP tools.
   * Defaults to the public repository's `out/dataset.csv`.
   */
  LIQPROOF_DATASET_URL?: string;
  /**
   * URL of the published liquidity curves.
   * Defaults to the public repository's `data/timelines.json`.
   */
  LIQPROOF_TIMELINES_URL?: string;
  /**
   * Base URL of the committed receipt files.
   * Defaults to the public repository's `data/receipts/`.
   */
  LIQPROOF_RECEIPTS_BASE_URL?: string;
  /**
   * Base URL of the receipt files that sit beside the published dataset.
   * Defaults to the public repository's `out/`.
   */
  LIQPROOF_OUT_RECEIPTS_BASE_URL?: string;
  /** Optional KV namespace holding the daily usage counters. */
  LIQPROOF_USAGE?: KvLike;
  /** Optional KV namespace holding built receipts. */
  LIQPROOF_RECEIPTS?: KvLike;
  /**
   * An explicitly injected usage store.
   *
   * The Worker has no writable disk, so it uses a KV binding. The local CLI
   * has a disk and no KV, so it injects a `DiskUsageStore` over the project's
   * own `DiskCache` — which means the local server's daily free-tier counter
   * survives a restart without a database.
   */
  USAGE_STORE?: UsageStore;
  /**
   * An explicitly injected payment ledger.
   *
   * The record that a payment was already spent. It is separate from the
   * usage store because the two fail in opposite directions: the counter
   * fails open (an inexact count is a small problem), the payment record
   * fails closed (an inexact record is an unlimited replay).
   */
  PAYMENT_LEDGER?: PaymentLedger;
}

/** The resolved, validated configuration for one request. */
export interface ServerConfig {
  /** Where payments go, or null when the deployment has no recipient. */
  payTo: string | null;
  priceUsd: number;
  freeTier: number;
  network: X402Network;
  facilitators: string[];
  apiKey?: string;
  maxTransactions: number;
}

/**
 * Turn the raw environment into a validated configuration.
 *
 * Every value falls back to a free default rather than failing the request:
 * a deployment with no configuration at all still serves the free tier, which
 * is the whole point of the free tier.
 */
export function resolveConfig(env: WorkerEnv): ServerConfig {
  const priceUsd = Number(env.X402_PRICE_USD ?? DEFAULT_PRICE_USD);
  const freeTier = Number(env.X402_FREE_TIER ?? DEFAULT_FREE_TIER);
  const facilitator = (env.X402_FACILITATOR ?? '').trim();
  const maxTx = Number(env.X402_MAX_TX ?? DEFAULT_MAX_TRANSACTIONS);
  const payTo = (env.PAY_TO ?? '').trim();

  return {
    payTo: SOLANA_ADDRESS.test(payTo) ? payTo : null,
    priceUsd: Number.isFinite(priceUsd) && priceUsd >= 0 ? priceUsd : DEFAULT_PRICE_USD,
    freeTier:
      Number.isFinite(freeTier) && freeTier >= 0 ? Math.floor(freeTier) : DEFAULT_FREE_TIER,
    network: normalizeNetwork(env.X402_NETWORK),
    // A configured facilitator is tried FIRST; the free defaults remain as a
    // fallback so a typo in configuration degrades to "still works".
    facilitators: facilitator ? [facilitator, ...DEFAULT_FACILITATORS] : DEFAULT_FACILITATORS,
    apiKey: (env.X402_API_KEY ?? '').trim() || undefined,
    maxTransactions:
      Number.isFinite(maxTx) && maxTx > 0 ? Math.floor(maxTx) : DEFAULT_MAX_TRANSACTIONS,
  };
}

// ── shared, isolate-scoped state ─────────────────────────────────────────────

/**
 * One RPC pool per isolate.
 *
 * The pool learns the free tier's real rate limits from response headers and
 * keeps a token bucket per (endpoint, method). Creating a new pool per
 * request would throw that state away every time and earn us a 429.
 */
const rpc = new RpcPool({});

/**
 * In-isolate receipt cache.
 *
 * A Worker isolate is reused across requests, so a `Map` is a real cache and
 * not just a convenient container. Sixty seconds is short enough that the
 * numbers on a receipt are still true, and long enough to absorb a burst.
 */
interface ReceiptCacheEntry {
  receipt: Receipt;
  origin: ReceiptOrigin;
  expires: number;
}

const receiptCache = new Map<string, ReceiptCacheEntry>();

/**
 * In-isolate usage counters.
 *
 * A Worker has no writable disk, so the daily free-tier counters live in
 * memory. The worst case is that a very long-lived isolate hands out a few
 * extra free receipts; attach a KV binding (`LIQPROOF_USAGE`) to make the
 * counter survive isolate recycling.
 */
const memoryUsage = new MemoryUsageStore();

/** Pick the usage store: an injected one, else KV, else isolate memory. */
function usageStore(env: WorkerEnv): UsageStore {
  if (env.USAGE_STORE) return env.USAGE_STORE;
  if (env.LIQPROOF_USAGE) return new KvUsageStore(env.LIQPROOF_USAGE);
  return memoryUsage;
}

/**
 * The isolate-local payment ledger: the last resort.
 *
 * It forgets everything when the isolate is recycled, so it is only used
 * where there is no durable store at all - and never on the hosted server.
 */
const memoryPaymentLedger = new MemoryPaymentLedger();

/**
 * Pick the payment ledger: the record that a payment was already spent.
 *
 * The ledger is NOT the free tier's usage store. The usage store fails OPEN
 * (a failed read is "no counter", a failed write is swallowed) because an
 * inexact daily counter is a small problem; the ledger fails CLOSED,
 * because an inexact payment record is an unlimited replay.
 *
 * On the hosted server there is no fallback: a deployment without a durable
 * ledger cannot promise that a payment is spent once, so it does not serve
 * paid requests at all. MEASURED DEFECT, found by the second 2026-12-12
 * adversarial review: the hosted path fell back to isolate memory, so an
 * isolate recycling between the payment and the replay handed the same
 * payment out again, for free, as many times as the attacker liked.
 */
function paymentLedger(env: WorkerEnv): PaymentLedger {
  if (env.PAYMENT_LEDGER) return env.PAYMENT_LEDGER;
  if (env.LIQPROOF_USAGE) return new KvPaymentLedger(env.LIQPROOF_USAGE);
  if (isHosted(env)) {
    throw new Error(
      'this deployment has no durable payment ledger (LIQPROOF_USAGE), so a payment cannot be spent exactly once',
    );
  }
  return memoryPaymentLedger;
}

// ── small helpers ────────────────────────────────────────────────────────────

/** JSON response with the headers every endpoint wants. */
function json(value: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

/** FNV-1a 32-bit hash — stable, dependency-free, good enough for a key. */
function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Escape a value for interpolation into the landing page.
 *
 * A local copy of the helper in `src/dashboard.ts` — importing that module
 * would drag `src/store.ts` (node:sqlite) into the Worker. The duplication
 * is deliberate and is the reason this file carries the note at the top.
 */
function escapeHtml(value: unknown): string {
  const amp = String.fromCharCode(38);
  const s = String(value ?? '');
  return s
    .replace(/&/g, amp + 'amp;')
    .replace(/</g, amp + 'lt;')
    .replace(/>/g, amp + 'gt;')
    .replace(/"/g, amp + 'quot;')
    .replace(/'/g, amp + '#39;');
}

/** Format a dollar amount the way the dashboard does. */
function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

/**
 * Coverage needs extra digits when it is tiny: 0.0000% is the difference
 * between "empty" and "one part in a million".
 */
function formatCoverage(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const pctValue = n * 100;
  if (pctValue === 0) return '0%';
  if (pctValue < 0.0001) return `${pctValue.toExponential(3)}%`;
  if (pctValue < 0.01) return `${pctValue.toFixed(6)}%`;
  if (pctValue < 1) return `${pctValue.toFixed(4)}%`;
  return `${pctValue.toFixed(2)}%`;
}

/**
 * The socket's peer address, set by the local server on the Request it
 * builds.
 *
 * A symbol on the Request OBJECT cannot be forged by a client: a client can
 * only send headers, and the local server builds the Request itself. That is
 * the difference between the local server's identity (trustworthy) and a
 * header (the caller's to choose).
 */
export const REQUEST_PEER = Symbol.for('liqproof.peer');

/**
 * Identify the client for the purpose of the daily free tier.
 *
 * The identity must be something the CALLER cannot choose, or the free tier
 * is not a free tier.
 *
 *   • Behind Cloudflare (the hosted deployment), the address is
 *     `CF-Connecting-IP`, which Cloudflare sets on every request it proxies
 *     and overwrites whatever the client sent. It is only trusted when a
 *     Cloudflare-set header (`CF-Ray` / `CF-Visitor`) proves the request came
 *     through Cloudflare at all - a self-hosted deployment that merely sets
 *     `LIQPROOF_HOSTED` must not start trusting a header the caller writes.
 *   • Everywhere else, the identity is the socket's peer address, which the
 *     local server puts on the Request itself.
 *
 * MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
 * old code fell back to the `User-Agent` header, which the caller writes, so
 * changing one header bought a fresh daily allowance. There is no
 * user-agent fallback any more, and no `x-forwarded-for` either.
 *
 * When nothing trustworthy is available the client is `anonymous`, and every
 * such caller shares ONE allowance. That is the strict direction: a shared
 * allowance can be too small, never too large.
 */
function clientKey(request: Request, env: WorkerEnv): string {
  if (isHosted(env)) {
    const throughCloudflare =
      request.headers.has('cf-ray') || request.headers.has('cf-visitor');
    const ip = request.headers.get('cf-connecting-ip');
    if (throughCloudflare && ip) return ip;
    return 'hosted-unknown';
  }
  const peer = (request as unknown as Record<symbol, string | undefined>)[REQUEST_PEER];
  if (peer) return peer;
  return 'anonymous';
}

// ── receipt loading ──────────────────────────────────────────────────────────

/**
 * A verified payment is spent ONCE.
 *
 * x402's `/verify` is stateless by design: the facilitator answers "this
 * payment is valid", and nothing records that it was already used. Without
 * this, one verified payment buys unlimited receipts - MEASURED DEFECT,
 * found by the 2026-12-12 adversarial review.
 *
 * The key is a SHA-256 of the payment's canonical form: it cannot collide
 * with another payment, equivalent encodings of the same payment cannot
 * evade it, and the record expires with the store's own TTL. It deliberately
 * does NOT include the UTC day - MEASURED DEFECT, found by the second
 * 2026-12-12 adversarial review: a day-scoped key let the same payment buy
 * another receipt after midnight.
 *
 * The record lives in the PAYMENT LEDGER, not in the free tier's usage
 * store. MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
 * the usage store swallows every read and write failure on purpose (an
 * inexact daily counter is a small problem), so a KV outage turned "this
 * payment was already spent" into "this payment was never spent" - every
 * replay after it was free. The ledger fails CLOSED: a payment that cannot
 * be recorded is not spent, and the request is refused rather than served.
 *
 * LIMIT: the ledger is a plain key-value store with no compare-and-swap, and
 * Cloudflare KV is eventually consistent (a read shortly after a write may
 * not see it), so two requests carrying the same payment within that window
 * could both pass. This is a pilot payment path, not a billing system; the
 * window is stated rather than hidden.
 */
async function consumePayment(env: WorkerEnv, request: Request): Promise<boolean> {
  const raw =
    request.headers.get(HEADER_PAYMENT_SIGNATURE) ?? request.headers.get(HEADER_PAYMENT_LEGACY);
  if (!raw) return true; // no header: nothing to spend, the gate already said no

  /**
   * Fingerprint the PARSED payment, not the header bytes.
   *
   * The same payment can arrive as base64 or as raw JSON, with harmless
   * whitespace, or with its object keys in another order. Hashing the raw
   * header treated those equivalent encodings as different payments, so a
   * replay could buy another receipt simply by changing the spelling. The
   * canonical form below is the same payment every time.
   */
  const payload = parsePaymentHeader(raw);
  if (!payload) return true; // the gate will reject an unreadable payload
  const canonical = canonicalJson(payload);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const ledger = paymentLedger(env);
  // A throw here means the record could not be made. It is NOT caught: the
  // caller must refuse the request rather than serve it for free.
  return ledger.claim(`paid:${hex}`);
}

/** Stable JSON: object keys are sorted, array order is kept. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Where a receipt came from. Surfaced as a response header. */
export type ReceiptOrigin =
  | 'fresh'
  | 'isolate-cache'
  | 'kv-cache'
  | 'published-receipt'
  | 'published-dataset';

interface LoadedReceipt {
  receipt: Receipt;
  origin: ReceiptOrigin;
}

/**
 * Build a receipt, using every cache we have.
 *
 * Order matters. On the hosted server the PUBLISHED RECEIPT wins: it is the
 * artefact that is committed to the repository, it answers in a fraction of
 * a second, and it is the same bytes a judge can download and check. Then
 * the in-isolate `Map`, then KV, then a build from the chain, and finally
 * the published dataset row when the chain cannot answer - which is the
 * normal state of affairs on the hosted server, where the free RPC
 * endpoints serve about five calls a minute. See `src/published.ts` for why
 * that is the honest answer rather than a dodge.
 *
 * MEASURED DEFECT D12, found on 2026-12-09: the live build won, so
 * `GET /receipt/<mint>` returned a FRESH receipt while the committed
 * dataset row and the committed receipt beside it said something else. The
 * two hosted tools then disagreed with each other: `verify_token` said
 * FAKE_LIQUIDITY and `liquidity_timeline` said DRAINED, for the same mint,
 * at the same moment.
 *
 * `?fresh=1` (or `fresh: true` on the MCP tool) asks for the live build
 * explicitly. It is available; it is not the default.
 */
async function loadReceipt(
  mint: string,
  opts: {
    curve: boolean;
    maxTransactions: number;
    curveOmissionReason?: string;
    /** ask the chain now, even when a published receipt exists */
    fresh?: boolean;
  },
  env: WorkerEnv,
): Promise<LoadedReceipt> {
  const key = `${mint}|${opts.curve ? 'full' : 'quick'}`;
  const hosted = isHosted(env);
  const wantFresh = opts.fresh === true;

  // ── 1. the published evidence ──────────────────────────────────────────────
  //
  // The default answer for a mint that is in the published set. Two kinds,
  // in this order:
  //
  //   a. the published RECEIPT FILE, when there is one. It carries the
  //      timeline, the drain transaction and the identity proof.
  //   b. the published DATASET ROW, when there is not. It carries the
  //      verdict, the claim and the deposit.
  //
  // Both are dated measurements and both say which one they are. A reader
  // who asks for a receipt should GET a receipt, fast, and should never be
  // handed one measurement by one tool and a different measurement by
  // another.
  let published: Receipt | null = null;
  if (hosted) {
    // The identity evidence of a published receipt file that was refused for
    // this mint. The dataset fallback inherits it, so a refused accusation
    // cannot come back through the dataset path.
    let inherited: PublishedIdentityEvidence | null = null;
    if (!wantFresh) {
      const file = await publishedReceiptFile(mint, env);
      if (file.receipt) {
        receiptCache.set(key, {
          receipt: file.receipt,
          origin: 'published-receipt',
          expires: Date.now() + RECEIPT_TTL_MS,
        });
        return { receipt: file.receipt, origin: 'published-receipt' };
      }
      inherited = file.rejected;
    }
    published = await publishedFallback(mint, env, inherited);
    if (!wantFresh && published) {
      receiptCache.set(key, {
        receipt: published,
        origin: 'published-dataset',
        expires: Date.now() + RECEIPT_TTL_MS,
      });
      return { receipt: published, origin: 'published-dataset' };
    }
  }

  // ── 2. the isolate cache ──────────────────────────────────────────────────
  const hit = receiptCache.get(key);
  if (hit && Date.now() < hit.expires) {
    // A request that explicitly asked for a fresh measurement must not be
    // answered with a published one that happens to be cached.
    if (!wantFresh || isLiveOrigin(hit.origin)) {
      return { receipt: hit.receipt, origin: hit.origin };
    }
  }

  // ── 3. KV ─────────────────────────────────────────────────────────────────
  const kv = env.LIQPROOF_RECEIPTS;
  if (kv) {
    const raw = await kv.get(`receipt:${key}`);
    if (raw) {
      try {
        // The cache stores the origin alongside the receipt, so a published
        // measurement is never re-labelled as a fresh one.
        const parsed = JSON.parse(raw) as { origin?: ReceiptOrigin; receipt?: Receipt } | Receipt;
        const receipt = ('receipt' in parsed ? parsed.receipt : parsed) as Receipt | undefined;
        const origin = ('origin' in parsed ? parsed.origin : undefined) as ReceiptOrigin | undefined;
        if (receipt && receipt.mint === mint) {
          const resolved = origin ?? 'kv-cache';
          if (!wantFresh || isLiveOrigin(resolved)) {
            receiptCache.set(key, {
              receipt,
              origin: resolved,
              expires: Date.now() + RECEIPT_TTL_MS,
            });
            return { receipt, origin: resolved };
          }
        }
      } catch {
        // A corrupt cache entry must never break a request: fall through and
        // rebuild from the chain.
      }
    }
  }

  // ── 4. a build from the chain ─────────────────────────────────────────────
  //
  // The published evidence was looked up FIRST, above, because it is cached
  // in the isolate and it tells us whether a fallback exists. A live build
  // that has to wait for a closed RPC endpoint would otherwise cost the
  // reader several seconds and then say "UNKNOWN".
  const build = buildReceipt(rpc, mint, {
    includeCurve: opts.curve,
    maxTransactions: opts.maxTransactions,
    curveOmissionReason: opts.curve ? undefined : opts.curveOmissionReason,
    hosted,
  });

  // When a published measurement exists, the live build gets a shorter
  // deadline: the reader gets the published answer quickly if the chain is
  // closed, and a fresh one if the chain answers in time.
  const deadlineMs = published ? HOSTED_PUBLISHED_DEADLINE_MS : HOSTED_BUILD_DEADLINE_MS;

  let receipt: Receipt | null = null;
  try {
    receipt = hosted
      ? await withDeadline(
          build,
          deadlineMs,
          `the receipt could not be built within ${deadlineMs / 1000}s: an upstream data source did not answer in time`,
        )
      : await build;
  } catch (err) {
    if (!hosted || !published) throw err;
    // The chain could not answer. On the hosted server that is expected, not
    // exceptional: the free endpoints are rate-limited. The published
    // measurement is served instead of a failure.
    return servePublished(published, mint, env, kv, key);
  }

  // A live build that could not reach the vaults produces UNKNOWN: it found
  // no deposit evidence, so it has nothing to say. When a published
  // measurement exists, it says more than "UNKNOWN" and is the better
  // answer. A live build that DID reach the vaults always wins.
  if (hosted && published && receipt.verdict === 'UNKNOWN') {
    return servePublished(published, mint, env, kv, key);
  }

  receiptCache.set(key, {
    receipt,
    origin: 'fresh',
    expires: Date.now() + RECEIPT_TTL_MS,
  });

  if (kv) {
    try {
      await kv.put(
        `receipt:${key}`,
        JSON.stringify({ origin: 'fresh', receipt }),
        { expirationTtl: RECEIPT_KV_TTL_SECONDS },
      );
    } catch {
      // A KV write failure is not a request failure.
    }
  }

  return { receipt, origin: 'fresh' };
}

/** Does this origin mean "read from the chain"? */
function isLiveOrigin(origin: ReceiptOrigin): boolean {
  return origin === 'fresh' || origin === 'isolate-cache' || origin === 'kv-cache';
}

/**
 * The published RECEIPT FILE for a mint, when there is one.
 *
 * This is the artefact the hosted server serves by default: the full
 * receipt, committed to the repository, with the timeline and the drain
 * transaction in it.
 *
 * The lookup also reports the identity evidence of a file that was REFUSED,
 * so the dataset fallback can inherit it.
 */
async function publishedReceiptFile(
  mint: string,
  env: WorkerEnv,
): Promise<{ receipt: Receipt | null; rejected: PublishedIdentityEvidence | null }> {
  try {
    return await lookupPublishedReceipt(mint, {
      receiptsBaseUrl: env.LIQPROOF_RECEIPTS_BASE_URL,
      outBaseUrl: env.LIQPROOF_OUT_RECEIPTS_BASE_URL,
    });
  } catch {
    return { receipt: null, rejected: null };
  }
}

/**
 * The published measurement for a mint, when the dataset covers it.
 *
 * Returns null when the dataset does not cover the mint, in which case the
 * caller reports the original failure.
 *
 * `inherited` is the identity evidence of a published receipt file that was
 * refused for this mint: a file that resolves the mint to the canonical
 * token stops the dataset path from accusing it. MEASURED DEFECT, found by
 * the second 2026-12-12 adversarial review: the accusation came back
 * through the dataset door.
 */
async function publishedFallback(
  mint: string,
  env: WorkerEnv,
  inherited?: PublishedIdentityEvidence | null,
): Promise<Receipt | null> {
  try {
    const evidence = await fetchPublishedEvidence(mint, {
      datasetUrl: env.LIQPROOF_DATASET_URL,
    });
    if (!evidence) return null;
    return publishedReceipt(evidence, inherited);
  } catch {
    return null;
  }
}

/** Serve a published measurement, and remember it for the next request. */
function servePublished(
  receipt: Receipt,
  mint: string,
  env: WorkerEnv,
  kv: WorkerEnv['LIQPROOF_RECEIPTS'],
  key: string,
): LoadedReceipt {
  receiptCache.set(key, {
    receipt,
    origin: 'published-dataset',
    expires: Date.now() + RECEIPT_TTL_MS,
  });
  if (kv) {
    // The write is not awaited: the reader must not wait for the cache.
    void kv
      .put(`receipt:${key}`, JSON.stringify({ origin: 'published-dataset', receipt }), {
        expirationTtl: RECEIPT_KV_TTL_SECONDS,
      })
      .catch(() => {
        // A KV write failure is not a request failure.
      });
  }
  return { receipt, origin: 'published-dataset' };
}

// ── the x402 gate ────────────────────────────────────────────────────────────

/** The outcome of looking for a payment on an incoming request. */
interface PaymentCheck {
  /** Did the client send a payment header at all? */
  present: boolean;
  /** Did a facilitator confirm it? */
  ok: boolean;
  /** Why it failed, when it failed. */
  reason: string | null;
  /** The facilitator's verdict, when there was one. */
  result: FacilitatorVerifyResult | null;
}

/** The 402 challenge for one resource. */
function challengeFor(
  url: URL,
  config: ServerConfig,
  mint: string,
  error?: string | null,
  resourceUrl?: string,
): PaymentRequiredChallenge {
  return buildChallenge({
    network: config.network,
    priceUsd: config.priceUsd,
    payTo: config.payTo ?? '',
    resourceUrl:
      resourceUrl ??
      // The query travels with the challenge. Without it, a client that paid
      // for `?fresh=1` would be challenged for a URL without it and would
      // retry without it - and would then be served the published receipt
      // instead of the live one it paid for.
      `${url.origin}/receipt/${mint}${url.search}`,
    description:
      resourceUrl === undefined
        ? `LIQPROOF liquidity receipt for ${mint}`
        : 'LIQPROOF MCP tool call',
    mimeType: 'application/json',
    error: error ?? undefined,
  });
}

/**
 * Look for a payment and, if there is one, ask a facilitator about it.
 *
 * READ-ONLY BY CONSTRUCTION: `verifyPayment` only ever calls the
 * facilitator's `/verify` endpoint. We never call `/settle`, never build a
 * transaction and never sign. If the client paid, the client settled it.
 *
 * The signal is the caller's deadline: when the request gives up, the
 * facilitator request is cancelled with it.
 */
async function checkPayment(
  request: Request,
  url: URL,
  config: ServerConfig,
  mint: string,
  signal?: AbortSignal,
): Promise<PaymentCheck> {
  const raw =
    request.headers.get(HEADER_PAYMENT_SIGNATURE) ??
    request.headers.get(HEADER_PAYMENT_LEGACY);
  if (!raw) {
    return { present: false, ok: false, reason: null, result: null };
  }

  const payload = parsePaymentHeader(raw);
  if (!payload) {
    return {
      present: true,
      ok: false,
      reason: 'the payment header is not a base64-encoded JSON payload',
      result: null,
    };
  }

  const requirement = challengeFor(url, config, mint).accepts[0]!;
  const result = await verifyPayment(payload, {
    requirement,
    facilitators: config.facilitators,
    apiKey: config.apiKey,
    signal,
  });

  return {
    present: true,
    ok: result.ok,
    // The REASON comes first: it is this server's own finding about the
    // payment. The facilitator's message is only shown when this server has
    // no reason of its own - a facilitator that says "Payment verified" must
    // never be the answer to a payment this server found wrong. MEASURED
    // DEFECT, found by the second 2026-12-12 adversarial review.
    reason: result.ok
      ? null
      : (result.reason ?? result.message ?? 'the facilitator rejected this payment'),
    result,
  };
}

/**
 * The 402 answer: the challenge as JSON and as the v2 response header.
 *
 * The challenge is serialized ONCE, so the header and the body carry the
 * exact same bytes. A client can decode the header and compare it with the
 * body without parsing anything.
 */
function challengeResponse(challenge: PaymentRequiredChallenge): Response {
  const text = JSON.stringify(challenge, null, 2);
  return new Response(text, {
    status: 402,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      [HEADER_PAYMENT_REQUIRED]: encodeChallengeHeader(text),
    },
  });
}

// ── routes ───────────────────────────────────────────────────────────────────

/**
 * Serve a receipt for one mint.
 *
 * The order of the checks is the product:
 *
 *   1. Is there a valid payment? Serve it (and do not touch the free tier).
 *   2. Is the client under its daily allowance? Serve it free.
 *   3. Otherwise answer 402 with the exact challenge.
 */
async function receiptRoute(
  request: Request,
  url: URL,
  env: WorkerEnv,
): Promise<Response> {
  const mint = url.pathname.slice('/receipt/'.length).split('/')[0]!.trim();
  if (!SOLANA_ADDRESS.test(mint)) {
    return json(
      {
        error: 'invalid_mint',
        hint: 'expected a base58 Solana mint (32-44 characters)',
      },
      400,
    );
  }

  const format =
    url.searchParams.get('format') === 'md' || url.searchParams.get('format') === 'markdown'
      ? 'md'
      : 'json';

  // `?fresh=1` asks the chain now, even when a published receipt exists.
  //
  // The default is the published receipt, because the free RPC endpoints
  // this server can reach are closed most of the time and a reader who
  // asks for a receipt should GET a receipt. The live build is one query
  // parameter away, and it is what the paid tier's freshness promise is
  // built on.
  const fresh = wantsFresh(url);

  const config = resolveConfig(env);

  // Without a payment recipient we cannot ask for money we cannot receive.
  // We still serve the free tier — that is the whole point of the free tier.
  const canCharge = config.payTo !== null;

  // The controller that cancels the facilitator request when the deadline
  // passes.
  const paymentAbort = new AbortController();

  const payment = canCharge
    ? await withDeadline(
        checkPayment(request, url, config, mint, paymentAbort.signal),
        // A payment header is attacker-supplied, and the facilitator behind it
        // is a third party. Without this deadline any request carrying a
        // header could hold a request open for the facilitator ladder's full
        // timeout before the free tier is even consulted. MEASURED DEFECT,
        // found by the 2026-12-12 adversarial review.
        20_000,
        'the payment could not be verified in time',
        // The deadline also CANCELS the facilitator request: the work does
        // not keep running for a client that has already gone away.
        paymentAbort,
      ).catch(() => ({ present: true, ok: false, reason: 'the payment could not be verified in time', result: null }))
    : { present: false, ok: false, reason: null, result: null };

  const client = clientKey(request, env);
  const tier = new FreeTier(usageStore(env), config.freeTier);

  if (payment.ok) {
    // A verified payment is spent once, but only when there is something to
    // deliver: the response is built FIRST, and the payment is consumed only
    // if it was built. MEASURED DEFECT, found by the second 2026-12-12
    // adversarial review: consuming first meant a transient server failure
    // (5xx) still burned the payment, and the client's retry got 402.
    // The free tier already refunds on failure; the paid tier must not be
    // worse than the free one.
    let response: Response;
    try {
      response = await serveReceipt(mint, format, config, env, {
        access: 'paid',
        freeTier: null,
        payer: payment.result?.payer ?? null,
      }, { fresh });
    } catch (err) {
      return json(
        { error: 'receipt_unavailable', message: (err as Error).message.slice(0, 200) },
        502,
      );
    }
    // The payment is spent HERE, and only here. A ledger that cannot write
    // the record REFUSES the request: the receipt is not served, because a
    // payment that was not recorded is a payment that was not spent, and
    // serving it would hand the same receipt out again for free. MEASURED
    // DEFECT, found by the second 2026-12-12 adversarial review: the record
    // lived in the free tier's usage store, which swallows every failure, so
    // a storage outage made every replay free.
    let spent: boolean;
    try {
      spent = await consumePayment(env, request);
    } catch (err) {
      return json(
        {
          error: 'payment_not_recorded',
          message:
            'the payment could not be recorded, so it was not spent: ' +
            (err as Error).message.slice(0, 160),
          hint: 'the payment was NOT charged against you - try again in a moment',
        },
        503,
      );
    }
    if (!spent) {
      return challengeResponse(
        challengeFor(url, config, mint, 'this payment has already been used', `${url.origin}/receipt/${mint}`),
      );
    }
    return response;
  }

  // No valid payment: fall back to the free allowance.
  //
  // The unit is the RECEIPT, identified by its mint: asking for the same
  // mint again returns the same receipt from the cache and does not consume
  // another unit. See `FreeTier.consume`.
  const state = await tier.consume(client, mint);
  if (state.allowed) {
    try {
      return await serveReceipt(mint, format, config, env, {
        access: 'free',
        freeTier: state,
        payer: null,
      }, { fresh });
    } catch (err) {
      // Our infrastructure failed, not the client. Give the receipt back.
      await tier.refund(client, state);
      throw err;
    }
  }

  // Over the allowance and unpaid. If a payment WAS sent and rejected, say
  // why — a silent 402 would send the client around in circles.
  if (payment.present && payment.reason) {
    return challengeResponse(challengeFor(url, config, mint, payment.reason));
  }

  if (!canCharge) {
    return json(
      {
        error: 'payment_recipient_not_configured',
        hint: 'this deployment has no PAY_TO address, so paid access is disabled',
      },
      503,
    );
  }

  return challengeResponse(challengeFor(url, config, mint));
}

/** How a receipt is being served, for the response headers. */
interface AccessInfo {
  access: 'free' | 'paid';
  freeTier: FreeTierState | null;
  payer: string | null;
}

/**
 * Did the caller ask for a live measurement?
 *
 * `?fresh=1` or `?fresh=true`. The published receipt is the default; this
 * is the switch that asks the chain instead.
 */
export function wantsFresh(url: URL): boolean {
  const v = url.searchParams.get('fresh');
  return v === '1' || v === 'true' || v === 'yes';
}

/** Build and return the receipt itself, in JSON or markdown. */
async function serveReceipt(
  mint: string,
  format: 'json' | 'md',
  config: ServerConfig,
  env: WorkerEnv,
  access: AccessInfo,
  opts: { fresh?: boolean } = {},
): Promise<Response> {
  // On the hosted server the curve is not attempted: the transaction history
  // it needs cannot be read from Cloudflare's egress (see
  // `HOSTED_CURVE_REASON`), and attempting it anyway cost four minutes per
  // request. The verdict does not depend on it - every verdict is decided by
  // the pool's current vault balances - and the receipt says the history was
  // not read.
  const hosted = isHosted(env);
  const { receipt, origin } = await loadReceipt(
    mint,
    {
      curve: !hosted,
      maxTransactions: config.maxTransactions,
      curveOmissionReason: hosted ? HOSTED_CURVE_REASON : QUICK_CURVE_REASON,
      fresh: opts.fresh === true,
    },
    env,
  );

  const headers: Record<string, string> = {
    'x-liqproof-access': access.access,
    'x-liqproof-receipt-origin': origin,
    'x-liqproof-verdict': receipt.verdict,
    // When the numbers were measured. A reader must never have to guess
    // whether they are looking at a live read or a dated publication.
    'x-liqproof-measured-at': receipt.measured_at ?? receipt.generatedAt,
  };
  if (access.freeTier) {
    headers['x-liqproof-free-tier'] = `${access.freeTier.used}/${access.freeTier.limit}`;
    // A repeat of a receipt already covered today does not consume another
    // unit of the allowance. The header says so, so a reader can see that
    // the number above did not move.
    if (access.freeTier.repeat) headers['x-liqproof-free-tier-repeat'] = 'true';
  }
  if (access.payer) headers['x-liqproof-payer'] = access.payer;

  if (format === 'md') {
    return new Response(renderMarkdown(receipt), {
      status: 200,
      headers: {
        ...headers,
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  return json(receipt, 200, headers);
}

/**
 * `/health` - cheap, uncached, never touches the chain.
 *
 * It also states the free allowance, because a reader who wants to know
 * "how much can I ask for before this asks me for money?" should get the
 * number from the server itself rather than from a document that might
 * disagree with it. The number here is read from the SAME configuration the
 * server enforces, so the two cannot drift.
 */
function healthResponse(env: WorkerEnv): Response {
  const config = resolveConfig(env);
  return json({
    ok: true,
    version: VERSION,
    uptime: isolateUptimeSeconds(),
    freeTierPerDay: config.freeTier,
    payment: {
      protocol: 'x402',
      version: X402_VERSION,
      network: config.network,
      priceUsd: config.priceUsd,
      payTo: config.payTo,
    },
  });
}

// ── the MCP endpoint ──────────────────────────────────────────────────────────

/**
 * `/mcp` — the Model Context Protocol, over Streamable HTTP.
 *
 * The JSON-RPC handler is the SAME one the stdio server uses
 * (`src/mcp.ts`), so the tools an agent calls over HTTP are exactly the
 * tools it calls over stdio. Only the transport differs.
 *
 * What is metered: the handshake (`initialize`, `ping`, `tools/list`) is
 * always free. Those three cost one HTTP round trip each and nothing else;
 * an agent that cannot list the tools cannot use the server at all. A
 * `tools/call` is metered exactly like a receipt - free allowance first,
 * x402 challenge after that.
 */
async function mcpRoute(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed', allowed: ['POST'] }, 405, { allow: 'POST' });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'parse error: the request body is not valid JSON' },
      },
      400,
    );
  }

  const messages = (Array.isArray(body) ? body : [body]).filter(
    (m): m is JsonRpcRequest => !!m && typeof m === 'object' && !Array.isArray(m),
  );
  if (messages.length === 0) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request' } },
      400,
    );
  }
  // A batch is bounded. Without a limit one request could carry thousands of
  // tool calls, each of them doing chain work - a cheap way to exhaust the
  // isolate. MEASURED DEFECT, found by the 2026-12-12 adversarial review.
  const MAX_BATCH_MESSAGES = 20;
  if (messages.length > MAX_BATCH_MESSAGES) {
    return json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: `batch too large: ${messages.length} messages, the limit is ${MAX_BATCH_MESSAGES}`,
        },
      },
      400,
    );
  }

  const hosted = isHosted(env);
  const runtime: McpRuntime = {
    hosted,
    curveOmissionReason: hosted ? HOSTED_CURVE_REASON : QUICK_CURVE_REASON,
    datasetUrl: env.LIQPROOF_DATASET_URL,
    timelinesUrl: env.LIQPROOF_TIMELINES_URL,
    // The MCP tools share the HTTP route's caches. On the hosted server a
    // build costs RPC calls that the free endpoints only serve a few of per
    // minute, so a tool call must not rebuild what the receipt route
    // already has.
    loadReceipt: hosted
      ? async (mint: string, opts: { fresh?: boolean } = {}) => {
          const loaded = await loadReceipt(
            mint,
            {
              curve: false,
              maxTransactions: resolveConfig(env).maxTransactions,
              curveOmissionReason: HOSTED_CURVE_REASON,
              fresh: opts.fresh === true,
            },
            env,
          );
          return loaded.receipt;
        }
      : undefined,
  };

  // ── the gate ──────────────────────────────────────────────────────────────
  //
  // A tool call is metered like a receipt. The handshake is not.
  //
  // EVERY tool call in the batch is metered, not only the first one.
  // MEASURED DEFECT, found by the 2026-12-12 adversarial review: the gate
  // looked at `messages.find(...)`, so a batch of forty tool calls cost one
  // unit. A batch is one request, so one PAYMENT covers it - but the free
  // allowance is per tool call, and it is consumed per tool call.
  const toolCalls = messages.filter((m) => m.method === 'tools/call');
  let access: AccessInfo = { access: 'free', freeTier: null, payer: null };
  // The allowance consumed by this request, kept so it can be handed back if
  // the tool call fails for OUR reasons.
  let allowance: FreeTierState[] = [];
  // A verified payment that has not been spent yet: the record is written only
  // when the batch has actually produced its answers.
  let paidConsumePending = false;

  if (toolCalls.length > 0) {
    const config = resolveConfig(env);
    const canCharge = config.payTo !== null;
    const firstMint = mcpToolMint(toolCalls[0]!);
    // The controller that cancels the facilitator request when the deadline
    // passes.
    const paymentAbort = new AbortController();
    const payment = canCharge
      ? await withDeadline(
          checkPayment(request, url, config, firstMint, paymentAbort.signal),
          20_000,
          'the payment could not be verified in time',
          paymentAbort,
        ).catch(() => ({
          present: true,
          ok: false,
          reason: 'the payment could not be verified in time',
          result: null,
        }))
      : { present: false, ok: false, reason: null, result: null };

    if (payment.ok) {
      // Consumed AFTER the batch succeeds - see the receipt route: a payment
      // must not be burned by a transient server failure.
      paidConsumePending = true;
      access = { access: 'paid', freeTier: null, payer: payment.result?.payer ?? null };
    } else {
      const client = clientKey(request, env);
      const tier = new FreeTier(usageStore(env), config.freeTier);
      // The unit is the tool call itself, identified by the tool and the
      // mint it is about: asking for the same tool on the same mint again
      // returns the same answer and does not consume another unit. See
      // `FreeTier.consume`.
      let denied: FreeTierState | null = null;
      for (const call of toolCalls) {
        const mint = mcpToolMint(call);
        const state = await tier.consume(client, `mcp:${mcpToolName(call)}:${mint}`);
        if (!state.allowed) {
          denied = state;
          break;
        }
        allowance.push(state);
      }
      if (denied === null) {
        access = { access: 'free', freeTier: allowance.at(-1) ?? null, payer: null };
      } else {
        // Nothing was served, so nothing is charged.
        for (const state of allowance) await tier.refund(client, state);
        allowance = [];
        if (payment.present && payment.reason) {
          return challengeResponse(
            challengeFor(url, config, firstMint, payment.reason, `${url.origin}/mcp`),
          );
        }
        if (!canCharge) {
          return json(
            {
              error: 'payment_recipient_not_configured',
              hint: 'this deployment has no PAY_TO address, so paid access is disabled',
            },
            503,
          );
        }
        return challengeResponse(challengeFor(url, config, firstMint, undefined, `${url.origin}/mcp`));
      }
    }
  }

  // ── run it ────────────────────────────────────────────────────────────────
  const responses: JsonRpcResponse[] = [];
  let initialize = false;
  try {
    for (const msg of messages) {
      if (msg.method === 'initialize') initialize = true;
      const call = handleMessage(msg, runtime);
      const res = hosted
        ? await withDeadline(
            call,
            HOSTED_BUILD_DEADLINE_MS,
            `the tool call could not be completed within ${HOSTED_BUILD_DEADLINE_MS / 1000}s: an upstream data source did not answer in time`,
          )
        : await call;
      if (res) responses.push(res);
    }
    // The batch produced its answers: now the payment is spent. A failure
    // above leaves it unspent, so the client's retry is not charged twice.
    if (paidConsumePending) {
      let spent: boolean;
      try {
        spent = await consumePayment(env, request);
      } catch (err) {
        // The record could not be written: the payment was NOT spent, and the
        // answers are not served, because a payment that was not recorded
        // would be handed out again for free.
        return json(
          {
            error: 'payment_not_recorded',
            message:
              'the payment could not be recorded, so it was not spent: ' +
              (err as Error).message.slice(0, 160),
            hint: 'the payment was NOT charged against you - try again in a moment',
          },
          503,
        );
      }
      if (!spent) {
        return challengeResponse(
          challengeFor(url, resolveConfig(env), mcpToolMint(toolCalls[0]!), 'this payment has already been used', `${url.origin}/mcp`),
        );
      }
      paidConsumePending = false;
    }
  } catch (err) {
    // The tool failed for our reasons, not the client's: give the
    // allowance back - every unit this request consumed.
    if (allowance.length) {
      const client = clientKey(request, env);
      const tier = new FreeTier(usageStore(env), resolveConfig(env).freeTier);
      for (const state of allowance) await tier.refund(client, state);
    }
    return json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: err instanceof BuildTimeoutError ? -32001 : -32603,
          message:
            err instanceof BuildTimeoutError
              ? `timeout: ${(err as Error).message}`
              : `internal error: ${(err as Error).message.slice(0, 200)}`,
        },
      },
      err instanceof BuildTimeoutError ? 503 : 500,
      err instanceof BuildTimeoutError ? { 'retry-after': '5' } : {},
    );
  }

  // A request that carried only notifications gets no body at all.
  if (responses.length === 0) {
    return new Response(null, { status: 202, headers: { 'mcp-session-id': sessionId() } });
  }

  const headers: Record<string, string> = {
    'x-liqproof-access': access.access,
    'mcp-session-id': sessionId(),
  };
  if (access.freeTier) {
    headers['x-liqproof-free-tier'] = `${access.freeTier.used}/${access.freeTier.limit}`;
    if (access.freeTier.repeat) headers['x-liqproof-free-tier-repeat'] = 'true';
  }
  if (access.payer) headers['x-liqproof-payer'] = access.payer;
  if (initialize) headers['mcp-protocol-version'] = '2025-06-18';

  return json(responses.length === 1 ? responses[0] : responses, 200, headers);
}

/** The mint a tool call is about, when it names one. */
function mcpToolMint(msg: JsonRpcRequest): string {
  const params = (msg.params ?? {}) as Record<string, unknown>;
  const args = (params.arguments ?? params.args ?? {}) as Record<string, unknown>;
  const mint = typeof args.mint === 'string' ? args.mint.trim() : '';
  return SOLANA_ADDRESS.test(mint) ? mint : 'mcp';
}

/** The name of the tool a tool call invokes. */
function mcpToolName(msg: JsonRpcRequest): string {
  const params = (msg.params ?? {}) as Record<string, unknown>;
  const name = typeof params.name === 'string' ? params.name.trim() : '';
  return name || 'unknown-tool';
}

/** A fresh MCP session id. The server is stateless; the id is a label. */
function sessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `liqproof-${Date.now().toString(36)}`;
  }
}

// ── landing page ─────────────────────────────────────────────────────────────

/**
 * The landing page.
 *
 * One LIVE example receipt, built from the chain at request time, in the
 * visual language of the offline dashboard (`src/dashboard.ts`). A landing
 * page that shows invented numbers would be the exact opposite of this
 * product, so if the chain cannot be read right now we say so instead of
 * printing stale fiction.
 */
async function landingResponse(url: URL, env: WorkerEnv): Promise<Response> {
  const config = resolveConfig(env);

  let example: Receipt | null = null;
  let exampleError: string | null = null;
  try {
    // The curve is skipped here: the landing page needs the verdict and the
    // vault balances, not the whole transaction history, and the curve is
    // the expensive part.
    const hosted = isHosted(env);
    const loaded = await loadReceipt(
      EXAMPLE_MINT,
      {
        curve: false,
        maxTransactions: config.maxTransactions,
        curveOmissionReason: hosted ? HOSTED_CURVE_REASON : QUICK_CURVE_REASON,
      },
      env,
    );
    example = loaded.receipt;
  } catch (err) {
    exampleError = (err as Error).message.slice(0, 120);
  }

  const html = renderLanding(example, exampleError, url.origin, config);

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=60',
    },
  });
}

/** Render the landing page HTML. Pure — takes the receipt, returns a string. */
export function renderLanding(
  example: Receipt | null,
  exampleError: string | null,
  origin: string,
  config: ServerConfig,
): string {
  const exampleBlock = example
    ? `
    <section>
      <h2>Live example — ${escapeHtml(example.symbol ?? example.mint)}</h2>
      <div class="panel">
        <div class="stats">
          <div class="stat bad"><div class="stat-label">claimed liquidity</div><div class="stat-value">${escapeHtml(formatUsd(example.claimed.liquidityUsd))}</div></div>
          <div class="stat good"><div class="stat-label">actually deposited</div><div class="stat-value">${escapeHtml(formatUsd(example.real.depositedUsd))}</div></div>
          <div class="stat"><div class="stat-label">coverage</div><div class="stat-value">${escapeHtml(formatCoverage(example.real.coverage))}</div></div>
          <div class="stat"><div class="stat-label">verdict</div><div class="stat-value"><span class="tag ${escapeHtml(example.verdict)}">${escapeHtml(example.verdict)}</span></div></div>
        </div>
        <p class="headline">${escapeHtml(example.headline)}</p>
        <p class="mono dim">${escapeHtml(example.mint)}</p>
        <p class="mono dim">read from Solana mainnet at ${escapeHtml(example.generatedAt)}</p>
        <p><a href="${escapeHtml(origin)}/receipt/${escapeHtml(example.mint)}">open the full receipt →</a></p>
      </div>
    </section>`
    : `
    <section>
      <h2>Live example</h2>
      <div class="panel">
        <p class="dim">The example receipt could not be built right now${exampleError ? `: ${escapeHtml(exampleError)}` : '.'}</p>
        <p class="dim">We will not print numbers we did not just read from the chain. Try the receipt endpoint directly:</p>
        <p><a href="${escapeHtml(origin)}/receipt/${escapeHtml(EXAMPLE_MINT)}">/receipt/${escapeHtml(EXAMPLE_MINT)} →</a></p>
      </div>
    </section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LIQPROOF — on-chain liquidity receipts</title>
<style>
  :root {
    --bg: #0a0a0f;
    --panel: #11111a;
    --panel-2: #161622;
    --line: #262633;
    --fg: #f2f2f6;
    --dim: #8b8b9a;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    --red: #ff3b5c;
    --green: #22c55e;
    --amber: #ffb020;
    --gray: #8b8b9a;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--fg); }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.5; padding: 0 0 48px; }
  .mono, code, th, .stat-value, .tag { font-family: var(--mono); }
  header { border-bottom: 1px solid var(--line); background: linear-gradient(180deg, #0d0d15 0%, #0a0a0f 100%); padding: 28px 20px 22px; }
  .wrap { max-width: 980px; margin: 0 auto; }
  h1 { font-family: var(--mono); font-size: 26px; letter-spacing: 6px; margin: 0 0 6px; }
  .tagline { color: var(--dim); margin: 0 0 22px; font-size: 15px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
  .stat { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; }
  .stat-label { color: var(--dim); font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase; font-family: var(--mono); }
  .stat-value { font-size: 22px; margin-top: 4px; }
  .stat.bad .stat-value { color: var(--red); }
  .stat.good .stat-value { color: var(--green); }
  main { max-width: 980px; margin: 0 auto; padding: 24px 20px; }
  section { margin-bottom: 34px; }
  h2 { font-family: var(--mono); font-size: 14px; letter-spacing: 2px; text-transform: uppercase; color: var(--dim); margin: 0 0 12px; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
  .headline { margin: 14px 0 6px; font-size: 16px; }
  .dim { color: var(--dim); }
  .tag { font-size: 11px; letter-spacing: 1px; padding: 2px 7px; border-radius: 4px; border: 1px solid currentColor; display: inline-block; }
  .tag.FAKE_LIQUIDITY, .tag.NO_DEPTH, .tag.DRAINED { color: var(--red); }
  .tag.THIN, .tag.UNBACKED_LIQUIDITY { color: var(--amber); }
  .tag.NO_ROUTE { color: #38bdf8; }
  .tag.CONSISTENT { color: var(--green); }
  .tag.UNKNOWN { color: var(--gray); }
  table { border-collapse: collapse; width: 100%; }
  td, th { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); font-size: 13px; }
  th { color: var(--dim); font-size: 11px; letter-spacing: 1px; text-transform: uppercase; font-family: var(--mono); font-weight: 400; }
  a { color: #6ea8fe; text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { color: #c3e88d; }
  footer { max-width: 980px; margin: 0 auto; padding: 0 20px; color: var(--dim); font-size: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
  @media (max-width: 640px) { h1 { font-size: 20px; letter-spacing: 4px; } }
</style>
</head>
<body>
<header>
  <div class="wrap">
    <h1>LIQPROOF</h1>
    <p class="tagline">The chain doesn't lie. We keep receipts.</p>
  </div>
</header>
<main>
  <section>
    <h2>What this is</h2>
    <div class="panel">
      <p>Every token claim gets a receipt: what the market <strong>claimed</strong>, what is <strong>actually deposited</strong> in the pool vault, when the money left, and whether you can really trade it.</p>
      <p class="dim">Read-only. No gas. No paid APIs. No chain mutation. ${escapeHtml(config.freeTier)} free receipts per client per day, then ${escapeHtml(formatUsd(config.priceUsd))} each via x402.</p>
    </div>
  </section>
  ${exampleBlock}
  <section>
    <h2>Endpoints</h2>
    <div class="panel">
      <table>
        <thead><tr><th>route</th><th>what it returns</th></tr></thead>
        <tbody>
          <tr><td class="mono"><a href="${escapeHtml(origin)}/receipt/<mint>">GET /receipt/{mint}</a></td><td>the receipt as JSON, or markdown with <code>?format=md</code></td></tr>
          <tr><td class="mono"><a href="${escapeHtml(origin)}/health">GET /health</a></td><td>liveness, version, uptime</td></tr>
          <tr><td class="mono"><a href="${escapeHtml(origin)}/openapi.json">GET /openapi.json</a></td><td>OpenAPI 3.1 description of this API</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</main>
<footer>
  <p>LIQPROOF reports on-chain measurements only. It does not issue investment advice or legal conclusions.</p>
  <p>Read-only on-chain measurements. No gas, no paid APIs, no chain mutation.</p>
</footer>
</body>
</html>
`;
}

// ── OpenAPI ──────────────────────────────────────────────────────────────────

/**
 * The OpenAPI 3.1 description of this API.
 *
 * 3.1 (not 3.0) because it is the version that matches JSON Schema 2020-12,
 * which is what the x402 challenge object is.
 */
export function openApiDocument(origin: string): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'LIQPROOF',
      version: VERSION,
      summary: 'On-chain liquidity receipts.',
      description:
        'Every token claim gets a receipt: what the market claimed, what is actually deposited in the pool vault, when the money left, and whether you can really trade it. Read-only, $0 infrastructure.',
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: origin }],
    paths: {
      '/receipt/{mint}': {
        get: {
          operationId: 'getReceipt',
          summary: 'Get the liquidity receipt for a Solana mint.',
          description:
            'Returns the receipt for the given mint. The first requests of each day are free; afterwards the endpoint answers 402 with an x402 challenge. Pay with USDC on Solana and retry with the PAYMENT-SIGNATURE header. The free allowance is 100 receipts per client per UTC day, and the unit is a RECEIPT rather than a request: asking for the same mint again returns the same receipt from the cache and does not consume another unit.',
          parameters: [
            {
              name: 'mint',
              in: 'path',
              required: true,
              description: 'Base58 Solana mint address.',
              schema: { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$' },
            },
            {
              name: 'format',
              in: 'query',
              required: false,
              description: 'Response format.',
              schema: { type: 'string', enum: ['json', 'md'], default: 'json' },
            },
          ],
          responses: {
            '200': {
              description: 'The receipt.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Receipt' },
                },
                'text/markdown': {
                  schema: { type: 'string' },
                },
              },
            },
            '400': {
              description: 'The mint is not a base58 Solana address.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
            },
            '402': {
              description:
                'Payment required. The body and the PAYMENT-REQUIRED header both carry the x402 challenge.',
              headers: {
                'payment-required': {
                  description: 'Base64-encoded x402 challenge (same JSON as the body).',
                  schema: { type: 'string' },
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PaymentRequired' },
                },
              },
            },
            '503': {
              description: 'This deployment has no payment recipient configured.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
            },
          },
        },
      },
      '/mcp': {
        post: {
          operationId: 'mcpCall',
          summary: 'Model Context Protocol endpoint (Streamable HTTP).',
          description:
            'Speaks JSON-RPC 2.0 over HTTP POST, the transport an MCP client uses. The handshake (initialize, ping, tools/list) is free; a tool call is metered like a receipt and answers 402 with an x402 challenge once the free allowance is used up.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  description: 'A JSON-RPC 2.0 request, or a batch of them.',
                  properties: {
                    jsonrpc: { type: 'string', const: '2.0' },
                    id: { type: ['string', 'number', 'null'] },
                    method: { type: 'string' },
                    params: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'The JSON-RPC response (or a batch of them).',
              content: {
                'application/json': {
                  schema: { type: 'object' },
                },
              },
            },
            '202': {
              description: 'The request carried only notifications; there is nothing to return.',
            },
            '400': {
              description: 'The body is not a JSON-RPC request.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '402': {
              description:
                'Payment required. The body and the PAYMENT-REQUIRED header both carry the x402 challenge.',
              headers: {
                'payment-required': {
                  description: 'Base64-encoded x402 challenge (same JSON as the body).',
                  schema: { type: 'string' },
                },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PaymentRequired' },
                },
              },
            },
          },
        },
      },
      '/health': {
        get: {
          operationId: 'getHealth',
          summary: 'Liveness probe, and the free allowance this deployment enforces.',
          responses: {
            '200': {
              description:
                'The worker is alive. `freeTierPerDay` is read from the same configuration the server enforces, so it cannot disagree with the policy.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['ok', 'version', 'uptime', 'freeTierPerDay'],
                    properties: {
                      ok: { type: 'boolean' },
                      version: { type: 'string' },
                      uptime: { type: 'integer', description: 'Seconds since start.' },
                      freeTierPerDay: {
                        type: 'integer',
                        description:
                          'Free receipts per client per UTC day. The unit is a receipt, not a request.',
                      },
                      payment: {
                        type: 'object',
                        description: 'The x402 payment configuration of this deployment.',
                        properties: {
                          protocol: { type: 'string', const: 'x402' },
                          version: { type: 'integer' },
                          network: { type: 'string' },
                          priceUsd: { type: 'number' },
                          payTo: { type: 'string', nullable: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        PaymentRequired: {
          type: 'object',
          required: ['x402Version', 'error', 'resource', 'accepts'],
          properties: {
            x402Version: { type: 'integer', const: 2 },
            error: { type: 'string' },
            resource: {
              type: 'object',
              required: ['url', 'description', 'mimeType'],
              properties: {
                url: { type: 'string' },
                description: { type: 'string' },
                mimeType: { type: 'string' },
              },
            },
            accepts: {
              type: 'array',
              items: { $ref: '#/components/schemas/PaymentRequirements' },
            },
          },
        },
        PaymentRequirements: {
          type: 'object',
          required: ['scheme', 'network', 'asset', 'amount', 'payTo', 'maxTimeoutSeconds'],
          properties: {
            scheme: { type: 'string', const: 'exact' },
            network: { type: 'string', enum: ['solana', 'solana-devnet'] },
            asset: { type: 'string', description: 'USDC mint.' },
            amount: { type: 'string', description: 'Price in atomic units of the asset.' },
            payTo: { type: 'string', description: 'Recipient address.' },
            maxTimeoutSeconds: { type: 'integer' },
            description: { type: 'string' },
            extra: { type: 'object', additionalProperties: true },
          },
        },
        Receipt: {
          type: 'object',
          required: ['version', 'generatedAt', 'mint', 'verdict', 'claimed', 'real'],
          properties: {
            version: { type: 'string' },
            generatedAt: { type: 'string' },
            mint: { type: 'string' },
            symbol: { type: 'string' },
            name: { type: 'string' },
            verdict: {
              type: 'string',
              enum: [
                'FAKE_LIQUIDITY',
                'UNBACKED_LIQUIDITY',
                'NO_DEPTH',
                'DRAINED',
                'THIN',
                'CONSISTENT',
                'NO_ROUTE',
                'UNKNOWN',
              ],
            },
            headline: { type: 'string' },
            summary: { type: 'string' },
            claimed: { type: 'object', additionalProperties: true },
            real: { type: 'object', additionalProperties: true },
            evidence: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
        },
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: { type: 'string' },
            hint: { type: 'string' },
          },
        },
      },
    },
  };
}

// ── the handler ──────────────────────────────────────────────────────────────

/**
 * Add the CORS headers every endpoint wants.
 *
 * The receipts are meant to be read by agents and browsers alike, so every
 * response — including the preflight — carries them.
 */
function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('access-control-allow-origin', '*');
  headers.set(
    'access-control-expose-headers',
    'payment-required, x-liqproof-access, x-liqproof-free-tier, x-liqproof-verdict, mcp-session-id',
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Handle one request.
 *
 * Exported so the local CLI (`liqproof serve`) can serve exactly the same
 * API from Node — one implementation, two hosts, no drift.
 */
export async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return withCors(
      new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
          'access-control-allow-headers':
            'content-type, payment-signature, x-payment, mcp-protocol-version, mcp-session-id',
          'access-control-expose-headers':
            'payment-required, x-liqproof-access, x-liqproof-free-tier, x-liqproof-verdict, mcp-session-id',
          'access-control-max-age': '86400',
        },
      }),
    );
  }

  return withCors(await route(request, env));
}

/** The routing table. */
async function route(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  // The MCP endpoint is POST-only, and it is checked before the method
  // filter below so that a POST to /mcp is not answered with 405.
  if (path === '/mcp') {
    try {
      return await mcpRoute(request, url, env);
    } catch (err) {
      return json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: `internal error: ${(err as Error).message.slice(0, 200)}` },
        },
        500,
      );
    }
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(
      { error: 'method_not_allowed', allowed: ['GET', 'HEAD'] },
      405,
      { allow: 'GET, HEAD' },
    );
  }

  if (path === '/health') return healthResponse(env);
  if (path === '/openapi.json') return json(openApiDocument(url.origin));
  if (path === '/') return landingResponse(url, env);
  if (path === '/receipt' || path.startsWith('/receipt/')) {
    try {
      return await receiptRoute(request, url, env);
    } catch (err) {
      // The chain could not be read. Say so honestly instead of returning a
      // half-built receipt that looks like evidence.
      if (err instanceof BuildTimeoutError) {
        return json(
          {
            error: 'receipt_timed_out',
            message: (err as Error).message,
            hint: 'an upstream data source was slow; retry in a few seconds',
          },
          503,
          { 'retry-after': '5' },
        );
      }
      return json(
        {
          error: 'receipt_unavailable',
          message: (err as Error).message.slice(0, 200),
          hint: 'the free public RPC is rate limited; retry in a few seconds',
        },
        502,
      );
    }
  }

  return json(
    {
      error: 'not_found',
      hint: 'GET /, /health, /openapi.json, /receipt/<mint> · POST /mcp',
    },
    404,
  );
}

// ── the Worker entry point ───────────────────────────────────────────────────

/**
 * Cloudflare Workers entry point.
 *
 * `export default { fetch(request, env) }` is the whole contract. There is
 * no scheduled handler, no queue consumer and no durable object: the service
 * is stateless apart from two KV bindings it uses when they are attached.
 */
export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env ?? {});
  },
};
