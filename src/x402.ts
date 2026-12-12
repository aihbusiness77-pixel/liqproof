/**
 * x402.ts — HTTP 402 (Payment Required) payment middleware for LIQPROOF.
 *
 * ── WHAT THIS IS ────────────────────────────────────────────────────────────
 *
 * x402 is an open standard for machine-to-machine payments over plain HTTP:
 * the server answers `402 Payment Required` with the price, the network, the
 * asset and the recipient; the client pays; the client retries with proof of
 * payment. We implement the **v2** shape (protocol version 2, CAIP-2 aware
 * network identifiers, `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` headers).
 *
 * ── WHAT THIS IS NOT (and this is the whole point) ─────────────────────────
 *
 * THIS MODULE DOES NOT SIGN ANYTHING AND DOES NOT BROADCAST ANYTHING.
 *
 * The zero-capital thesis of LIQPROOF is that a *verifier* needs no money and
 * no authority: it reads public chain state and publishes a receipt. So the
 * only privileged operation we ever perform on behalf of a payer is
 * **verification**: we ask a free facilitator whether the payment the CLIENT
 * already made is real, and we publish the receipt if it is.
 *
 * We deliberately do NOT call the facilitator's `/settle` endpoint. Settling
 * means committing state (and, on most facilitators, broadcasting a
 * transaction) — which would drag a chain-write path into a product whose
 * entire value proposition is that it cannot move money. The client settles
 * its own payment; the server only reads the proof.
 *
 * There is no wallet, no key material, no signing helper and no transaction
 * builder anywhere in this file. `liqproof verify` greps the whole source
 * tree for those paths and must keep passing.
 *
 * ── WHY THE FREE TIER EXISTS ────────────────────────────────────────────────
 *
 * A paid tool that nobody can evaluate is a dead tool. The first N receipts
 * per day are served WITHOUT payment (N = 100 by default, `DEFAULT_FREE_TIER`)
 * so a prospective buyer can read real receipts before spending anything.
 * After that the server answers 402 with the exact challenge a client needs
 * to pay.
 *
 * Usage is tracked through a tiny `UsageStore` interface so the same code
 * serves three runtimes:
 *
 *   • Node CLI  → `DiskUsageStore` over the project's `DiskCache` (survives
 *                 restarts, no database, no server, no cost).
 *   • Worker    → `MemoryUsageStore` (a Worker isolate has no writable disk)
 *                 or a Cloudflare KV binding when one is attached.
 *
 * ── ZERO DEPENDENCIES ───────────────────────────────────────────────────────
 *
 * This file imports nothing from Node's standard library and nothing from
 * npm. `fetch`, `TextEncoder`/`TextDecoder` and `btoa`/`atob` are Web
 * standards available in Node 22, in Cloudflare Workers and in every browser.
 */

// NOTE: this module deliberately imports NOTHING from Node's standard library
// and nothing from npm, so the Cloudflare Worker can import it without
// dragging a writable filesystem into an isolate that has none. The
// disk-backed usage store is wired in by the CLI (`liqproof serve`), which
// owns the Node side of the project.

// ── protocol constants ───────────────────────────────────────────────────────

/** x402 protocol version implemented here. */
export const X402_VERSION = 2;

/** Response header carrying the base64-encoded challenge (x402 v2). */
export const HEADER_PAYMENT_REQUIRED = 'payment-required';

/** Request header carrying the base64-encoded payment payload (x402 v2). */
export const HEADER_PAYMENT_SIGNATURE = 'payment-signature';

/** Request header used by x402 v1 clients — accepted for compatibility. */
export const HEADER_PAYMENT_LEGACY = 'x-payment';

/** USDC (mainnet) mint. */
export const USDC_MINT_MAINNET = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** USDC (devnet) mint. */
export const USDC_MINT_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

/** USDC has 6 decimals, so $0.25 is 250000 atomic units. */
export const USDC_DECIMALS = 6;

/** Networks we can charge on. */
export type X402Network = 'solana' | 'solana-devnet';

/** USDC mint per network. */
export const NETWORK_USDC_MINT: Record<X402Network, string> = {
  solana: USDC_MINT_MAINNET,
  'solana-devnet': USDC_MINT_DEVNET,
};

/**
 * CAIP-2 identifiers for the same networks.
 *
 * We keep the human-readable `solana` / `solana-devnet` names in the
 * `network` field (that is what our own docs, our CLI and our clients use),
 * and publish the CAIP-2 form alongside it in `extra` so a facilitator that
 * validates CAIP-2 identifiers can match the payment it is asked to verify.
 */
export const NETWORK_CAIP2: Record<X402Network, string> = {
  solana: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'solana-devnet': 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
};

/**
 * Free facilitators, in the order we try them.
 *
 *  1. dexter.cash  — free, no account, no key, Solana + 10 EVM networks.
 *  2. x402.dexter.cash — the same service under its SDK-facing hostname.
 *  3. x402.org     — the reference testnet facilitator.
 *
 * Coinbase's CDP facilitator is supported too but needs a (free-tier) CDP API
 * key, so it is opt-in via configuration rather than part of the default
 * chain — see `CDP_FACILITATOR`.
 */
export const DEFAULT_FACILITATORS: string[] = [
  'https://dexter.cash/facilitator',
  'https://x402.dexter.cash',
  'https://x402.org/facilitator',
];

/** Coinbase CDP facilitator — opt-in, requires an API key. */
export const CDP_FACILITATOR = 'https://api.cdp.coinbase.com/platform/v2/x402';

/** Default price of one receipt, in US dollars. */
export const DEFAULT_PRICE_USD = 0.25;

/**
 * Default number of free receipts per day, per client.
 *
 * A RECEIPT, not a request: asking for the same mint again returns the same
 * receipt and does not consume another unit of the allowance. See
 * `FreeTier.consume`.
 *
 * Why 100 and not 25: clients are identified by their network address, and
 * a network address is often shared. A hackathon judging panel, a
 * conference hall or a corporate NAT put every visitor behind one address,
 * and 25 requests is nothing for a panel that clicks through several
 * submissions. At 100 DISTINCT receipts the allowance still has an edge -
 * a commercial abuser has to ask for a hundred different tokens - while a
 * reader who is merely evaluating the product never meets a paywall.
 *
 * The number is published in `server.json` (the MCP Registry manifest) and
 * in the documentation. It must always be the number the server enforces:
 * a manifest that promises more than the server delivers is a lie.
 */
export const DEFAULT_FREE_TIER = 100;

// ── types ────────────────────────────────────────────────────────────────────

/**
 * One acceptable way to pay for the resource.
 *
 * Field names follow the x402 v2 `PaymentRequirements` object. `description`
 * is our addition: it is what a human (or an agent reading the challenge)
 * sees next to the price.
 */
export interface PaymentRequirement {
  /** Payment scheme. Only the exact scheme is implemented. */
  scheme: 'exact';
  /** Network the payment must settle on. */
  network: X402Network;
  /** Token mint (Solana) the payment must be denominated in. */
  asset: string;
  /** Price in atomic units of `asset`, as a decimal string. */
  amount: string;
  /** Where the payment goes. */
  payTo: string;
  /** How long the client has to pay, in seconds. */
  maxTimeoutSeconds: number;
  /** Human-readable description of what is being bought. */
  description: string;
  /** Scheme-specific extras (asset name/version, CAIP-2 network id, …). */
  extra?: Record<string, unknown>;
}

/** Description of the protected resource. */
export interface ResourceInfo {
  url: string;
  description: string;
  mimeType: string;
}

/**
 * The challenge we hand back with HTTP 402.
 *
 * This is the x402 v2 `PaymentRequired` object. It travels twice: as JSON in
 * the response body (easy to read, easy to `jq`) and base64-encoded in the
 * `PAYMENT-REQUIRED` header (the canonical v2 wire location).
 */
export interface PaymentRequiredChallenge {
  /** Always 2. */
  x402Version: number;
  /** Why payment is required. */
  error: string;
  /** The resource being protected. */
  resource: ResourceInfo;
  /** One entry per acceptable payment method. */
  accepts: PaymentRequirement[];
}

/** The payload a paying client sends back to us. */
export interface PaymentPayload {
  x402Version?: number;
  scheme?: string;
  network?: string;
  payload?: unknown;
  resource?: { url?: string; description?: string; mimeType?: string };
  accepted?: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

/** Outcome of a facilitator verification. */
export interface FacilitatorVerifyResult {
  /** Did the facilitator accept the payment? */
  ok: boolean;
  /** Amount that was verified, in atomic units (null when invalid). */
  amount: string | null;
  /** Address that paid, when the facilitator tells us. */
  payer: string | null;
  /** Machine-readable failure reason. */
  reason: string | null;
  /** Human-readable failure explanation. */
  message: string | null;
  /** Which facilitator answered. */
  facilitator: string | null;
}

/** Options for `verifyPayment`. */
export interface VerifyOptions {
  /** The requirement the payment is supposed to satisfy. */
  requirement: PaymentRequirement;
  /** Facilitator base URLs, tried in order. */
  facilitators?: string[];
  /** Optional API key (Coinbase CDP). */
  apiKey?: string;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Injectable fetch, for tests. */
  fetchImpl?: typeof fetch;
  /**
   * An external abort signal.
   *
   * The caller's own deadline travels through it, so a request that has
   * already given up does not leave a facilitator call running in the
   * background. MEASURED DEFECT, found by the second 2026-12-12 adversarial
   * review: the deadline rejected the outer promise while the fetch it was
   * waiting for kept running - the socket stayed open and the facilitator
   * kept working for a client that was no longer there.
   */
  signal?: AbortSignal;
}

/** Result of a free-tier check. */
export interface FreeTierState {
  /** May the request proceed without payment? */
  allowed: boolean;
  /** Distinct receipts already served to this client today (including this one). */
  used: number;
  /** Daily allowance. */
  limit: number;
  /** UTC day the counter belongs to, `YYYY-MM-DD`. */
  day: string;
  /** What the request was about: a mint address, or a tool call. */
  resource: string | null;
  /** Did this request consume a unit of the allowance? */
  charged: boolean;
  /** Was this exact resource already covered today? */
  repeat: boolean;
}

/**
 * A tiny key/value store for daily counters.
 *
 * `DiskCache` (see `src/util.ts`) satisfies the synchronous half of this
 * interface; Cloudflare KV satisfies the asynchronous half. We keep the
 * interface deliberately small so both fit.
 *
 * The value is a STRING rather than a number, because one counter now has to
 * carry two facts: how many receipts were served, and WHICH receipts they
 * were. See `encodeAllowance`.
 */
export interface UsageStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/** The synchronous shape of the project's `DiskCache<string>`. */
export interface DiskCacheLike {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

/**
 * The synchronous shape the payment ledger needs: a write that can FAIL.
 *
 * `DiskCache.set` swallows a failed write on purpose ("a read-only
 * filesystem must never break the run"), which is right for a counter and
 * wrong for a payment record: a payment whose record could not be written
 * was never spent.
 */
export interface DurableCacheLike {
  get(key: string): string | undefined;
  setOrThrow(key: string, value: string): void;
}

/** The asynchronous shape of a Cloudflare KV namespace binding. */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
}

/**
 * How long a daily usage counter stays in KV.
 *
 * Two days is enough for the counter to survive the day it belongs to (the
 * counter is keyed by UTC day, so a stale one is never read again) while
 * letting Cloudflare expire it on its own instead of us paying to delete it.
 */
const KV_USAGE_TTL_SECONDS = 2 * 24 * 60 * 60;

// ── pure helpers ─────────────────────────────────────────────────────────────

/**
 * Convert a dollar price into USDC atomic units.
 *
 * Pure on purpose: it is the one place where a rounding mistake would mean
 * charging the wrong amount, so it is trivially testable.
 */
export function priceUsdToAtomic(priceUsd: number): string {
  if (!Number.isFinite(priceUsd) || priceUsd < 0) {
    throw new Error(`invalid price: ${priceUsd}`);
  }
  return String(Math.round(priceUsd * 10 ** USDC_DECIMALS));
}

/** Convert USDC atomic units back into dollars (for display only). */
export function atomicToUsd(amount: string | number): number {
  const n = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(n)) return 0;
  return n / 10 ** USDC_DECIMALS;
}

/** Base64-encode a UTF-8 string using only Web-standard APIs. */
export function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** Decode a base64 string back into UTF-8 text. */
export function base64Decode(text: string): string {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** UTC day bucket, `YYYY-MM-DD`. Usage counters roll over at 00:00 UTC. */
export function utcDay(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Key used for a client's daily free-tier counter. */
export function freeTierKey(clientKey: string, day: string): string {
  return `x402:free:${day}:${clientKey}`;
}

/**
 * The stored shape of a daily allowance counter.
 *
 * ONE value per client per day, holding the count AND the list of receipts
 * already covered. Two facts, one key, one write.
 *
 * WHY THE LIST MATTERS
 *
 * The allowance is counted per RECEIPT, not per request. Asking for the
 * same mint again returns the same receipt from the cache - the reader gets
 * the same evidence either way - so charging them for it a second time
 * would be dishonest. It would also let one client exhaust the allowance of
 * everyone behind the same network address, because a shared address is
 * counted as one client.
 */
export interface AllowanceRecord {
  /** How many distinct receipts were served today. */
  used: number;
  /** The resources already covered today. */
  resources: string[];
}

/** Version of the counter format. Bump it when the shape changes. */
const ALLOWANCE_VERSION = 1;

/** Encode a counter for storage. */
export function encodeAllowance(used: number, resources: string[]): string {
  return JSON.stringify({ v: ALLOWANCE_VERSION, n: used, r: resources });
}

/**
 * Read a stored counter.
 *
 * A value written by an older version of this server was a bare number. It
 * is read as a count with no resources attached: the count is still true,
 * and the receipts it covered are simply not remembered, so those receipts
 * are charged once more. A value that cannot be parsed at all is treated as
 * "nothing served today" rather than as an error - a corrupt counter must
 * never take the server down, and an empty counter is the safe direction to
 * fail in.
 */
export function decodeAllowance(raw: string | undefined | null): AllowanceRecord {
  if (raw === undefined || raw === null) return { used: 0, resources: [] };
  const trimmed = raw.trim();
  if (trimmed === '') return { used: 0, resources: [] };

  // The legacy format: a bare number.
  const legacy = Number(trimmed);
  if (Number.isFinite(legacy)) {
    return { used: Math.max(0, Math.floor(legacy)), resources: [] };
  }

  try {
    const parsed = JSON.parse(trimmed) as { v?: unknown; n?: unknown; r?: unknown };
    const used =
      typeof parsed.n === 'number' && Number.isFinite(parsed.n)
        ? Math.max(0, Math.floor(parsed.n))
        : 0;
    const resources = Array.isArray(parsed.r)
      ? parsed.r.filter((r): r is string => typeof r === 'string')
      : [];
    return { used, resources };
  } catch {
    return { used: 0, resources: [] };
  }
}

/** Normalise a network string, defaulting to mainnet Solana. */
export function normalizeNetwork(value: string | undefined | null): X402Network {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'solana-devnet' || v === 'devnet' || v === 'solana:devnet') return 'solana-devnet';
  return 'solana';
}

/**
 * Build the 402 challenge for a resource.
 *
 * Pure: same inputs, same challenge, every time. The 402 body is a receipt
 * for the receipt.
 */
export function buildChallenge(opts: {
  network?: X402Network;
  priceUsd?: number;
  payTo: string;
  resourceUrl: string;
  description: string;
  mimeType?: string;
  error?: string;
  maxTimeoutSeconds?: number;
}): PaymentRequiredChallenge {
  const network = opts.network ?? 'solana';
  const priceUsd = opts.priceUsd ?? DEFAULT_PRICE_USD;
  const asset = NETWORK_USDC_MINT[network];
  const requirement: PaymentRequirement = {
    scheme: 'exact',
    network,
    asset,
    amount: priceUsdToAtomic(priceUsd),
    payTo: opts.payTo,
    maxTimeoutSeconds: opts.maxTimeoutSeconds ?? 300,
    description: opts.description,
    extra: {
      name: 'USDC',
      version: '2',
      decimals: USDC_DECIMALS,
      networkCaip2: NETWORK_CAIP2[network],
    },
  };
  return {
    x402Version: X402_VERSION,
    error: opts.error ?? 'PAYMENT-SIGNATURE header is required',
    resource: {
      url: opts.resourceUrl,
      description: opts.description,
      mimeType: opts.mimeType ?? 'application/json',
    },
    accepts: [requirement],
  };
}

/** The challenge in the exact shape the facilitator expects. */
export function toFacilitatorRequirement(requirement: PaymentRequirement): Record<string, unknown> {
  return {
    scheme: requirement.scheme,
    network: requirement.network,
    amount: requirement.amount,
    asset: requirement.asset,
    payTo: requirement.payTo,
    maxTimeoutSeconds: requirement.maxTimeoutSeconds,
    extra: requirement.extra ?? {},
  };
}

/**
 * Base64 encoding of the challenge, for the `PAYMENT-REQUIRED` header.
 *
 * Accepts either the challenge object or an already-serialized JSON string.
 * The string form exists so a server can serialize the challenge ONCE and
 * put the very same bytes in the body and in the header — a client can then
 * decode the header and compare it with the body without parsing either.
 */
export function encodeChallengeHeader(challenge: PaymentRequiredChallenge | string): string {
  const text = typeof challenge === 'string' ? challenge : JSON.stringify(challenge);
  return base64Encode(text);
}

/**
 * Parse the payment payload a client sent us.
 *
 * Accepts both the v2 `PAYMENT-SIGNATURE` header and the legacy `X-PAYMENT`
 * header, base64-encoded JSON in either case. Returns null when the header is
 * absent or unreadable — never throws, because a malformed header is a
 * client error and must turn into a 402, not a 500.
 */
export function parsePaymentHeader(raw: string | null | undefined): PaymentPayload | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let json = trimmed;
  try {
    json = base64Decode(trimmed);
  } catch {
    // Not base64 — maybe the client sent raw JSON. Try that before giving up.
  }
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as PaymentPayload;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ask a facilitator whether a payment is real.
 *
 * READ-ONLY BY CONSTRUCTION: this only ever calls the facilitator's `/verify`
 * endpoint, which the x402 specification defines as read-only ("validates
 * payment state but MUST NOT commit payment state or write onchain state").
 * We never call `/settle`, never build a transaction and never sign.
 *
 * Facilitators are tried in order; the first one that answers wins. A
 * facilitator that says "invalid" is authoritative — we report that verdict
 * rather than asking somebody else, because a second opinion on an invalid
 * payment is just a way to lose money.
 */
export async function verifyPayment(
  payload: PaymentPayload,
  opts: VerifyOptions,
): Promise<FacilitatorVerifyResult> {
  const facilitators = opts.facilitators?.length ? opts.facilitators : DEFAULT_FACILITATORS;
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  let lastReason = 'facilitator_unavailable';

  for (const base of facilitators) {
    const url = `${base.replace(/\/+$/, '')}/verify`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // The caller's deadline rides on the same controller: when the caller
    // gives up, this request is cancelled too.
    const external = opts.signal;
    const onExternalAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...facilitatorAuthHeaders(base, opts.apiKey),
        },
        body: JSON.stringify({
          x402Version: X402_VERSION,
          paymentPayload: payload,
          paymentRequirements: toFacilitatorRequirement(opts.requirement),
        }),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        // 4xx means "this facilitator will not answer that" — try the next.
        // 5xx might be transient — also try the next.
        lastReason = `facilitator_http_${res.status}`;
        continue;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        lastReason = 'facilitator_invalid_json';
        continue;
      }

      const ok = parsed.isValid === true || parsed.success === true;
      // The facilitator's own numbers are used when it reports them, and
      // NOTHING is invented when it does not: the old code filled in the
      // REQUIRED amount when the answer had none, which made an unverified
      // amount look verified. MEASURED DEFECT, found by the 2026-12-12
      // adversarial review.
      //
      // A number is accepted as well as a string (a facilitator may answer
      // `amount: 1` in JSON), because a check that silently skips the value
      // it was written to check is worse than no check at all.
      const rawAmount = parsed.amount ?? parsed.settledAmount ?? parsed.paidAmount;
      const amount = rawAmount === undefined || rawAmount === null ? null : String(rawAmount);
      const payTo = firstString(parsed, ['payTo', 'recipient', 'to', 'merchant']);
      const asset = firstString(parsed, ['asset', 'mint', 'currency']);

      // A facilitator's `isValid` is not the whole answer: the payment must
      // be AT LEAST the price, TO the address, IN the token. Each check is
      // made only when the facilitator reports the field - an absent field
      // is not evidence of a wrong value, and it is not evidence of a right
      // one either, so it is recorded as unchecked.
      const problems: string[] = [];
      const atomic = (s: string) => /^\d+$/.test(s);
      if (ok && amount !== null && !atomic(amount)) {
        problems.push(`the verified amount is not an integer amount: ${amount}`);
      } else if (ok && amount !== null && atomic(opts.requirement.amount) && BigInt(amount) < BigInt(opts.requirement.amount)) {
        problems.push(`the verified amount ${amount} is below the required ${opts.requirement.amount}`);
      }
      if (ok && payTo !== null && payTo !== opts.requirement.payTo) {
        problems.push(`the verified payee ${payTo} is not the required ${opts.requirement.payTo}`);
      }
      // Only compared when it IS a mint address: a facilitator that reports
      // the token's SYMBOL is not reporting a wrong asset.
      if (
        ok &&
        asset !== null &&
        /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(asset) &&
        asset !== opts.requirement.asset
      ) {
        problems.push(`the verified asset ${asset} is not the required ${opts.requirement.asset}`);
      }
      /**
       * A LOCAL problem outranks the facilitator's own words.
       *
       * MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
       * a facilitator that answers `{isValid: true, message: "Payment
       * verified"}` while its payee is not ours was reported to the client
       * with the message "Payment verified" - the client was told its payment
       * was good, and the reason it was refused was lost. When this server
       * has found the problem, the facilitator's message is dropped: it is
       * the facilitator's opinion about a payment this server has already
       * found wrong.
       */
      const localProblem = problems.length > 0;
      return {
        ok: ok && !localProblem,
        amount,
        payer: firstString(parsed, ['payer', 'from', 'payerAddress']),
        reason: localProblem
          ? problems.join('; ')
          : ok
            ? null
            : firstString(parsed, ['invalidReason', 'errorReason', 'reason']),
        message: localProblem
          ? null
          : ok
            ? null
            : firstString(parsed, ['invalidMessage', 'errorMessage', 'message']),
        facilitator: base,
      };
    } catch (err) {
      // The caller gave up: stop asking the other facilitators.
      if (external?.aborted) {
        return {
          ok: false,
          amount: null,
          payer: null,
          reason: 'the payment verification was cancelled',
          message: null,
          facilitator: base,
        };
      }
      lastReason = `facilitator_error:${(err as Error).message.slice(0, 120)}`;
      continue;
    } finally {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    ok: false,
    amount: null,
    payer: null,
    reason: lastReason,
    message: 'no facilitator could verify this payment',
    facilitator: null,
  };
}

/** Auth headers for a facilitator, if any are needed. */
function facilitatorAuthHeaders(base: string, apiKey?: string): Record<string, string> {
  if (!apiKey) return {};
  // CDP uses a bearer token on the v2 endpoints and `x-cdp-api-key` on the
  // older ones; sending both is harmless and keeps one code path.
  return {
    authorization: `Bearer ${apiKey}`,
    'x-cdp-api-key': apiKey,
  };
}

/** First string-valued key from a list of candidate keys. */
function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return null;
}

// ── usage stores ─────────────────────────────────────────────────────────────

/**
 * The record that a payment was already spent.
 *
 * A payment is a bearer instrument: whoever holds it can present it. The
 * facilitator's `/verify` is stateless by design - it answers "is this
 * payment real?" and nothing else - so nothing stops the same payment from
 * being presented twice unless THIS server keeps the record.
 *
 * FAIL-CLOSED, and that is the whole point of the interface: `claim()`
 * THROWS when the record could not be made. A ledger that cannot remember
 * must not hand out the receipt. MEASURED DEFECT, found by the second
 * 2026-12-12 adversarial review: the spent-payment record was kept in the
 * free tier's usage store, which swallows every read and write failure on
 * purpose (an inexact daily counter is a small problem), so a KV outage
 * turned "this payment was already spent" into "this payment was never
 * spent" - and every replay after it was free.
 */
export interface PaymentLedger {
  /**
   * Claim this payment.
   *
   * Returns true when the payment had NOT been spent before (and is now
   * recorded), false when it had. Throws when the record could not be made.
   */
  claim(key: string): Promise<boolean>;
}

/**
 * Isolate-local payment ledger.
 *
 * The last resort: it works inside one isolate and forgets everything when
 * the isolate is recycled. It is only used where no durable store exists,
 * and the server says so rather than pretending a payment was spent for
 * good.
 */
export class MemoryPaymentLedger implements PaymentLedger {
  private readonly spent = new Set<string>();

  async claim(key: string): Promise<boolean> {
    if (this.spent.has(key)) return false;
    this.spent.add(key);
    return true;
  }
}

/**
 * Cloudflare KV-backed payment ledger.
 *
 * Unlike `KvUsageStore` this one is FAIL-CLOSED: a failed read or a failed
 * write is an ERROR, not an empty counter. A payment that cannot be recorded
 * is not spent, and the request is refused rather than served for free.
 *
 * LIMIT (stated, not hidden): KV has no compare-and-swap and is eventually
 * consistent, so two requests carrying the same payment at the same instant
 * can both pass. That window is milliseconds wide and needs a real payment.
 */
export class KvPaymentLedger implements PaymentLedger {
  constructor(
    private readonly kv: KvLike,
    private readonly ttlSeconds: number = KV_PAYMENT_TTL_SECONDS,
  ) {}

  async claim(key: string): Promise<boolean> {
    // No try/catch: a failure here MUST reach the caller.
    const raw = await this.kv.get(key);
    if (raw !== null && raw !== undefined) return false;
    await this.kv.put(key, '1', { expirationTtl: this.ttlSeconds });
    return true;
  }
}

/**
 * Disk-backed payment ledger, for the local server.
 *
 * The write is checked: `setOrThrow` raises when the file could not be
 * written, so a read-only disk refuses the payment instead of forgetting it.
 */
export class DiskPaymentLedger implements PaymentLedger {
  constructor(private readonly cache: DurableCacheLike) {}

  async claim(key: string): Promise<boolean> {
    const raw = this.cache.get(key);
    if (raw !== undefined && raw !== null) return false;
    this.cache.setOrThrow(key, '1');
    return true;
  }
}

/**
 * How long a spent-payment record stays in KV.
 *
 * A week is longer than any payment this server accepts is meant to live,
 * and it lets Cloudflare expire the record instead of us paying to delete
 * it. The record is the ONLY thing standing between a captured payment and
 * an unlimited replay, so it is not allowed to evaporate with the daily
 * counter's two-day TTL.
 */
const KV_PAYMENT_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * In-memory daily counters.
 *
 * Used by the Worker: a Worker isolate has no writable disk, so the counter
 * lives for the lifetime of the isolate. That is a *lower* bound on the free
 * tier, never a higher one — a paid request is still paid, and the worst
 * case is that a very long-lived isolate hands out a few extra free
 * receipts. Attach a KV binding (see `KvUsageStore`) if you want the counter
 * to survive isolate recycling.
 */
export class MemoryUsageStore implements UsageStore {
  private readonly map = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.map.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
}

/**
 * Disk-backed daily counters, on top of the project's `DiskCache`.
 *
 * The cache is one JSON file per key under `.liqproof/cache`, so it is
 * inspectable, greppable, safe to delete and — crucially — free. No
 * database, no server, no account.
 *
 * The `DiskCache` instance is injected rather than created here so this
 * module stays free of Node-only imports: the Worker never imports it.
 */
export class DiskUsageStore implements UsageStore {
  constructor(private readonly cache: DiskCacheLike) {}

  async get(key: string): Promise<string | undefined> {
    return this.cache.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.cache.set(key, value);
  }
}

/**
 * Cloudflare KV-backed daily counters.
 *
 * KV is free at our scale (we write a handful of counters per day) and it
 * survives isolate recycling, which is what a public Worker needs.
 *
 * BOTH OPERATIONS ARE FAIL-OPEN, and that is deliberate:
 *
 *   • A failed READ is treated as "no counter". The reader is served.
 *   • A failed WRITE is swallowed. The counter drifts by one, which makes
 *     the allowance slightly MORE generous, never less.
 *
 * The reason is the free tier's own limits: Cloudflare allows 1,000 writes
 * a day and one write per second to the same key, and when either limit is
 * reached the operation fails with an error. Refusing a reader's request
 * because our own bookkeeping hit a quota would be the wrong trade - an
 * inexact counter is a much smaller problem than a server that answers
 * "500" to someone who just wants a receipt.
 */
export class KvUsageStore implements UsageStore {
  constructor(private readonly kv: KvLike) {}

  async get(key: string): Promise<string | undefined> {
    try {
      const raw = await this.kv.get(key);
      return raw === null || raw === undefined ? undefined : raw;
    } catch {
      return undefined;
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      await this.kv.put(key, value, { expirationTtl: KV_USAGE_TTL_SECONDS });
    } catch {
      // See the class comment: an inexact counter beats a failed request.
    }
  }
}

/**
 * The daily free tier.
 *
 * `consume()` is atomic enough for our purpose: read the counter, and if the
 * client is still under the limit, write `used + 1`. Two concurrent requests
 * from the same client could both read `used = 24` and both write `25`; the
 * cost of that race is one free receipt, which is not worth a lock.
 *
 * THE UNIT IS A RECEIPT, NOT A REQUEST
 *
 * `resource` identifies what the request is about - a mint address for the
 * receipt route, a tool call for the MCP route. A request for a resource
 * that was already covered today is served WITHOUT consuming another unit:
 *
 *   • it returns the same evidence the client already has, so charging for
 *     it again would be dishonest;
 *   • clients are identified by network address, and a network address is
 *     often shared. Counting requests instead of receipts lets one reader
 *     exhaust the allowance of everyone behind the same address.
 *
 * A failure to STORE the counter is not a failure of the request: the
 * receipt is served and the allowance is allowed to drift by one. The
 * alternative - refusing a reader because our own bookkeeping failed -
 * would be worse than an inexact counter.
 */
export class FreeTier {
  constructor(
    private readonly store: UsageStore,
    private readonly limit: number = DEFAULT_FREE_TIER,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Take one receipt out of the client's daily allowance.
   *
   * Returns the state of the allowance, including whether this request was
   * charged and whether it was a repeat of a receipt already covered today.
   */
  async consume(clientKey: string, resource?: string | null): Promise<FreeTierState> {
    const day = utcDay(this.now());
    const key = freeTierKey(clientKey, day);
    const record = decodeAllowance(await this.read(key));

    // Already covered today: the same receipt, the same evidence, no charge.
    if (resource && record.resources.includes(resource)) {
      return {
        allowed: true,
        used: record.used,
        limit: this.limit,
        day,
        resource,
        charged: false,
        repeat: true,
      };
    }

    if (record.used >= this.limit) {
      return {
        allowed: false,
        used: record.used,
        limit: this.limit,
        day,
        resource: resource ?? null,
        charged: false,
        repeat: false,
      };
    }

    const resources = resource ? [...record.resources, resource] : record.resources;
    const used = record.used + 1;
    await this.write(key, encodeAllowance(used, resources));

    return {
      allowed: true,
      used,
      limit: this.limit,
      day,
      resource: resource ?? null,
      charged: true,
      repeat: false,
    };
  }

  /** Read the counter without consuming it. */
  async peek(clientKey: string): Promise<FreeTierState> {
    const day = utcDay(this.now());
    const record = decodeAllowance(await this.read(freeTierKey(clientKey, day)));
    return {
      allowed: record.used < this.limit,
      used: record.used,
      limit: this.limit,
      day,
      resource: null,
      charged: false,
      repeat: false,
    };
  }

  /**
   * Hand one receipt back to the daily allowance.
   *
   * Used when the receipt could not actually be produced — a rate-limited RPC,
   * an aggregator outage. A client must not lose one of their free receipts
   * because OUR infrastructure was briefly unavailable.
   *
   * Only a receipt that was actually CHARGED is handed back. A repeat
   * request was never charged, so refunding it would remove a receipt the
   * client had already been given.
   */
  async refund(clientKey: string, state: FreeTierState): Promise<void> {
    if (!state.charged || !state.resource) return;
    const day = utcDay(this.now());
    const key = freeTierKey(clientKey, day);
    const record = decodeAllowance(await this.read(key));
    if (!record.resources.includes(state.resource)) return;
    const resources = record.resources.filter((r) => r !== state.resource);
    const used = Math.max(0, record.used - 1);
    await this.write(key, encodeAllowance(used, resources));
  }

  /** Read a counter, treating any failure as "no counter". */
  private async read(key: string): Promise<string | undefined> {
    try {
      return await this.store.get(key);
    } catch {
      return undefined;
    }
  }

  /** Write a counter, treating any failure as "the counter drifted". */
  private async write(key: string, value: string): Promise<void> {
    try {
      await this.store.set(key, value);
    } catch {
      // See the class comment: an inexact counter beats a failed request.
    }
  }
}

// ── self-check ───────────────────────────────────────────────────────────────

/**
 * Pure-function self-check for the x402 module.
 *
 * Run with `liqproof x402 --selftest`. It touches no network and no disk, so
 * it is safe to run anywhere — including in CI on a machine that has never
 * seen a Solana RPC.
 */
export function x402SelfTest(): string[] {
  const failures: string[] = [];

  // price → atomic units
  if (priceUsdToAtomic(0.25) !== '250000') failures.push('priceUsdToAtomic(0.25) !== 250000');
  if (priceUsdToAtomic(2) !== '2000000') failures.push('priceUsdToAtomic(2) !== 2000000');
  if (priceUsdToAtomic(25) !== '25000000') failures.push('priceUsdToAtomic(25) !== 25000000');
  if (atomicToUsd('250000') !== 0.25) failures.push('atomicToUsd(250000) !== 0.25');

  // base64 round-trip
  const sample = 'LIQPROOF — receipts ✓';
  if (base64Decode(base64Encode(sample)) !== sample) failures.push('base64 round-trip failed');

  // challenge shape
  const challenge = buildChallenge({
    payTo: 'So11111111111111111111111111111111111111112',
    resourceUrl: 'https://liqproof.example.workers.dev/receipt/ABC',
    description: 'one liquidity receipt',
  });
  if (challenge.x402Version !== X402_VERSION) failures.push('challenge x402Version !== 2');
  if (challenge.accepts.length !== 1) failures.push('challenge.accepts.length !== 1');
  if (challenge.accepts[0]?.asset !== USDC_MINT_MAINNET) failures.push('challenge asset is not USDC');
  if (challenge.accepts[0]?.amount !== '250000') failures.push('challenge amount is not 250000');
  if (challenge.accepts[0]?.network !== 'solana') failures.push('challenge network is not solana');
  if (!challenge.error) failures.push('challenge.error is empty');

  // network normalisation
  if (normalizeNetwork('SOLANA-DEVNET') !== 'solana-devnet') failures.push('normalizeNetwork devnet');
  if (normalizeNetwork(undefined) !== 'solana') failures.push('normalizeNetwork default');

  // header round-trip
  const decoded = base64Decode(encodeChallengeHeader(challenge));
  const reparsed = JSON.parse(decoded) as PaymentRequiredChallenge;
  if (reparsed.accepts[0]?.payTo !== challenge.accepts[0]?.payTo) {
    failures.push('challenge header round-trip failed');
  }
  // a pre-serialized challenge must survive the header encoding byte for byte
  const pretty = JSON.stringify(challenge, null, 2);
  if (base64Decode(encodeChallengeHeader(pretty)) !== pretty) {
    failures.push('pre-serialized challenge header round-trip failed');
  }

  // payment header parsing
  const payload: PaymentPayload = { x402Version: 2, payload: { signature: 'x' } };
  const parsedPayload = parsePaymentHeader(base64Encode(JSON.stringify(payload)));
  if (!parsedPayload || parsedPayload.x402Version !== 2) failures.push('parsePaymentHeader failed');
  if (parsePaymentHeader('not-base64-!!') !== null) failures.push('parsePaymentHeader should reject junk');
  if (parsePaymentHeader(null) !== null) failures.push('parsePaymentHeader(null) should be null');

  // day bucketing
  if (utcDay(Date.UTC(2026, 11, 4, 23, 59, 59)) !== '2026-12-04') failures.push('utcDay rollover');

  return failures;
}
