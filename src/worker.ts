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
  KvUsageStore,
  MemoryUsageStore,
  normalizeNetwork,
  parsePaymentHeader,
  verifyPayment,
  type FacilitatorVerifyResult,
  type KvLike,
  type PaymentRequiredChallenge,
  type UsageStore,
  type X402Network,
} from './x402.js';

// ── constants ────────────────────────────────────────────────────────────────

/** Version reported by `/health` and embedded in the OpenAPI document. */
export const VERSION = '0.1.0';

/** When this isolate started. `/health` reports uptime against it. */
const STARTED_AT = Date.now();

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
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Default number of transactions the liquidity curve may scan. */
const DEFAULT_MAX_TRANSACTIONS = 120;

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
 * Identify the client for the purpose of the daily free tier.
 *
 * Cloudflare puts the real client address in `CF-Connecting-IP`; the local
 * Node server has neither, so the user agent stands in. Either way the key
 * is opaque and nobody has to trust a header we did not ask for.
 */
function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip =
    request.headers.get('cf-connecting-ip') ?? (forwarded ? forwarded.split(',')[0]?.trim() : null);
  if (ip) return ip;
  const agent = request.headers.get('user-agent');
  if (agent) return 'ua-' + hash32(agent);
  return 'anonymous';
}

// ── receipt loading ──────────────────────────────────────────────────────────

/** Where a receipt came from. Surfaced as a response header. */
export type ReceiptOrigin = 'fresh' | 'isolate-cache' | 'kv-cache';

interface LoadedReceipt {
  receipt: Receipt;
  origin: ReceiptOrigin;
}

/**
 * Build a receipt, using every cache we have.
 *
 * Order matters. The in-isolate `Map` is the fastest and the freshest; KV
 * is slower but survives isolate recycling; only when both miss do we spend
 * RPC calls and CPU to build the receipt from scratch.
 */
async function loadReceipt(
  mint: string,
  opts: { curve: boolean; maxTransactions: number },
  env: WorkerEnv,
): Promise<LoadedReceipt> {
  const key = `${mint}|${opts.curve ? 'full' : 'quick'}`;

  const hit = receiptCache.get(key);
  if (hit && Date.now() < hit.expires) {
    return { receipt: hit.receipt, origin: 'isolate-cache' };
  }

  const kv = env.LIQPROOF_RECEIPTS;
  if (kv) {
    const raw = await kv.get(`receipt:${key}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Receipt;
        if (parsed && parsed.mint === mint) {
          receiptCache.set(key, { receipt: parsed, expires: Date.now() + RECEIPT_TTL_MS });
          return { receipt: parsed, origin: 'kv-cache' };
        }
      } catch {
        // A corrupt cache entry must never break a request: fall through and
        // rebuild from the chain.
      }
    }
  }

  const receipt = await buildReceipt(rpc, mint, {
    includeCurve: opts.curve,
    maxTransactions: opts.maxTransactions,
  });

  receiptCache.set(key, { receipt, expires: Date.now() + RECEIPT_TTL_MS });

  if (kv) {
    try {
      await kv.put(`receipt:${key}`, JSON.stringify(receipt), {
        expirationTtl: RECEIPT_KV_TTL_SECONDS,
      });
    } catch {
      // A KV write failure is not a request failure.
    }
  }

  return { receipt, origin: 'fresh' };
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
): PaymentRequiredChallenge {
  return buildChallenge({
    network: config.network,
    priceUsd: config.priceUsd,
    payTo: config.payTo ?? '',
    resourceUrl: `${url.origin}/receipt/${mint}`,
    description: `LIQPROOF liquidity receipt for ${mint}`,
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
 */
async function checkPayment(
  request: Request,
  url: URL,
  config: ServerConfig,
  mint: string,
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
  });

  return {
    present: true,
    ok: result.ok,
    reason: result.ok
      ? null
      : (result.message ?? result.reason ?? 'the facilitator rejected this payment'),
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

  const config = resolveConfig(env);

  // Without a payment recipient we cannot ask for money we cannot receive.
  // We still serve the free tier — that is the whole point of the free tier.
  const canCharge = config.payTo !== null;

  const payment = canCharge
    ? await checkPayment(request, url, config, mint)
    : { present: false, ok: false, reason: null, result: null };

  const client = clientKey(request);
  const tier = new FreeTier(usageStore(env), config.freeTier);

  if (payment.ok) {
    return serveReceipt(mint, format, config, env, {
      access: 'paid',
      freeTier: null,
      payer: payment.result?.payer ?? null,
    });
  }

  // No valid payment: fall back to the free allowance.
  const state = await tier.consume(client);
  if (state.allowed) {
    try {
      return await serveReceipt(mint, format, config, env, {
        access: 'free',
        freeTier: state,
        payer: null,
      });
    } catch (err) {
      // Our infrastructure failed, not the client. Give the receipt back.
      await tier.refund(client);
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
  freeTier: { used: number; limit: number; day: string } | null;
  payer: string | null;
}

/** Build and return the receipt itself, in JSON or markdown. */
async function serveReceipt(
  mint: string,
  format: 'json' | 'md',
  config: ServerConfig,
  env: WorkerEnv,
  access: AccessInfo,
): Promise<Response> {
  const { receipt, origin } = await loadReceipt(
    mint,
    { curve: true, maxTransactions: config.maxTransactions },
    env,
  );

  const headers: Record<string, string> = {
    'x-liqproof-access': access.access,
    'x-liqproof-receipt-origin': origin,
    'x-liqproof-verdict': receipt.verdict,
  };
  if (access.freeTier) {
    headers['x-liqproof-free-tier'] = `${access.freeTier.used}/${access.freeTier.limit}`;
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

/** `/health` — cheap, uncached, never touches the chain. */
function healthResponse(): Response {
  return json({
    ok: true,
    version: VERSION,
    uptime: Math.floor((Date.now() - STARTED_AT) / 1000),
  });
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
    const loaded = await loadReceipt(
      EXAMPLE_MINT,
      { curve: false, maxTransactions: config.maxTransactions },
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
            'Returns the receipt for the given mint. The first requests of each day are free; afterwards the endpoint answers 402 with an x402 challenge. Pay with USDC on Solana and retry with the PAYMENT-SIGNATURE header.',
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
      '/health': {
        get: {
          operationId: 'getHealth',
          summary: 'Liveness probe.',
          responses: {
            '200': {
              description: 'The worker is alive.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['ok', 'version', 'uptime'],
                    properties: {
                      ok: { type: 'boolean' },
                      version: { type: 'string' },
                      uptime: { type: 'integer', description: 'Seconds since start.' },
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
    'payment-required, x-liqproof-access, x-liqproof-free-tier, x-liqproof-verdict',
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
          'access-control-allow-methods': 'GET, HEAD, OPTIONS',
          'access-control-allow-headers': 'content-type, payment-signature, x-payment',
          'access-control-max-age': '86400',
        },
      }),
    );
  }

  return withCors(await route(request, env));
}

/** The routing table. */
async function route(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(
      { error: 'method_not_allowed', allowed: ['GET', 'HEAD'] },
      405,
      { allow: 'GET, HEAD' },
    );
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/health') return healthResponse();
  if (path === '/openapi.json') return json(openApiDocument(url.origin));
  if (path === '/') return landingResponse(url, env);
  if (path === '/receipt' || path.startsWith('/receipt/')) {
    try {
      return await receiptRoute(request, url, env);
    } catch (err) {
      // The chain could not be read. Say so honestly instead of returning a
      // half-built receipt that looks like evidence.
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
      hint: 'GET /, /health, /openapi.json, /receipt/<mint>',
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
