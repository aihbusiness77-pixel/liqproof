// serve.ts - the local server's glue.
//
// WHY THIS IS ITS OWN MODULE
//
// The Worker handler speaks `Request`/`Response`; Node's `http` module
// speaks its own thing. The bridge between them is small, but it is not
// trivial: it is where the local server decides WHO the caller is and WHERE
// the spent-payment record is kept. Both of those were wrong once, and
// neither could be tested while it lived inside the CLI's `main()`.
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
//
//   • the local server identified its callers by the `User-Agent` header,
//     which the caller writes, so changing one header bought a fresh daily
//     allowance. The identity is the socket's peer address, which the
//     caller cannot choose, and it travels on the Request OBJECT rather
//     than in a header;
//
//   • the spent-payment record lived in the free tier's usage store, which
//     swallows every write failure on purpose, so a read-only disk made
//     every replay free. The payment record has its own store, and it fails
//     CLOSED: a payment that cannot be recorded is refused, not served.
//
// The module is deliberately small and has no side effects until it is
// called, so a test can drive it directly - no server, no port, no network.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { DiskCache } from './util.js';
import { DiskPaymentLedger, DiskUsageStore } from './x402.js';
import { REQUEST_PEER, type WorkerEnv } from './worker.js';

/** Where the local server keeps its caches when nothing else is said. */
export const DEFAULT_LOCAL_CACHE_DIR = '.liqproof/cache';

/** How long the daily free-tier counter lives, in milliseconds. */
const USAGE_TTL_MS = 2 * 24 * 60 * 60_000;

/** How long a spent-payment record lives, in milliseconds. */
const PAYMENT_TTL_MS = 7 * 24 * 60 * 60_000;

/** Turn a Node request into a Web `Request`. */
export function toWebRequest(req: IncomingMessage): Request {
  const host = req.headers.host ?? 'localhost';
  const url = new URL(req.url ?? '/', `http://${host}`);

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    // Hop-by-hop and framing headers belong to the socket, not to the
    // request; forwarding them confuses the fetch implementation.
    if (key === 'connection' || key === 'keep-alive' || key === 'transfer-encoding') continue;
    if (key === 'upgrade' || key === 'host' || key === 'content-length') continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }

  const request = new Request(url, { method: req.method ?? 'GET', headers });
  /**
   * The client's identity for the daily free tier: the socket's peer
   * address, which the CLIENT cannot choose.
   *
   * It travels on the Request OBJECT, not in a header: a client can send
   * any header it likes, but it cannot put a property on the Request this
   * server built. MEASURED DEFECT, found by the second 2026-12-12
   * adversarial review: the local server identified its callers by the
   * `User-Agent` header, so changing one header bought a fresh daily
   * allowance.
   */
  Object.defineProperty(request, REQUEST_PEER, {
    value: req.socket.remoteAddress ?? 'unknown',
    enumerable: false,
    configurable: true,
  });
  return request;
}

/**
 * Bridge one Node HTTP request onto the Web handler and back.
 *
 * The Worker handler speaks `Request`/`Response`; Node's `http` module
 * speaks its own thing. This is the only glue in the local server, and it is
 * deliberately dumb: everything interesting happens in `src/worker.ts`.
 */
export async function serveOne(
  req: IncomingMessage,
  res: ServerResponse,
  env: WorkerEnv,
  handleRequest: (request: Request, env: WorkerEnv) => Promise<Response>,
): Promise<void> {
  try {
    const request = toWebRequest(req);
    const response = await handleRequest(request, env);

    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });

    res.writeHead(response.status, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const body = Buffer.from(await response.arrayBuffer());
    res.end(body);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify(
        { error: 'internal_error', message: (err as Error).message },
        null,
        2,
      ),
    );
  }
}

/** How the local server is configured. */
export interface ServeEnvOptions {
  /** Solana address that receives USDC payments. */
  payTo?: string;
  /** Facilitator base URL. Free defaults are used when unset. */
  facilitator?: string;
  /** Price of one receipt, in US dollars. */
  priceUsd?: string;
  /** Free receipts per client per UTC day. */
  freeTier?: string;
  /** `solana` (default) or `solana-devnet`. */
  network?: string;
  /** How many transactions the liquidity curve may scan. */
  maxTx?: string;
  /** Where the caches live. The default is the project's own cache. */
  cacheDir?: string;
}

/**
 * Build the environment the local server runs with.
 *
 * Two stores, and they are NOT the same store:
 *
 *   • the USAGE STORE counts the daily free allowance. It fails OPEN: an
 *     inexact count is a small problem, because the worst case is a few
 *     extra free receipts;
 *
 *   • the PAYMENT LEDGER records that a payment was already spent. It fails
 *     CLOSED: a payment that was not recorded is a payment that was not
 *     spent, so the request is refused rather than served for free.
 *
 * MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
 * local server kept the spent-payment record in the usage store, which
 * swallows every write failure, so a read-only disk made every replay free.
 */
export function buildServeEnv(options: ServeEnvOptions = {}): WorkerEnv {
  const cacheDir = options.cacheDir ?? DEFAULT_LOCAL_CACHE_DIR;
  return {
    PAY_TO: options.payTo,
    X402_FACILITATOR: options.facilitator,
    X402_PRICE_USD: options.priceUsd,
    X402_FREE_TIER: options.freeTier,
    X402_NETWORK: options.network,
    X402_MAX_TX: options.maxTx,
    // Two days of TTL: the counter only has to outlive the UTC day it
    // belongs to, and then expiry takes care of it on its own.
    // NOTE: `DiskCache` takes its TTL in MILLISECONDS (same convention as
    // `src/sources.ts` and `src/canonical.ts`).
    // The value is a STRING: one counter carries the count AND the list of
    // receipts it covers, so the allowance is counted per receipt rather
    // than per request. See `FreeTier.consume` in `src/x402.ts`.
    USAGE_STORE: new DiskUsageStore(new DiskCache<string>(USAGE_TTL_MS, cacheDir)),
    /**
     * The payment ledger: the record that a payment was already spent.
     *
     * It is NOT the usage store, and it is on DISK, so the record survives a
     * restart: a payment spent before the restart is still spent after it.
     */
    PAYMENT_LEDGER: new DiskPaymentLedger(new DiskCache<string>(PAYMENT_TTL_MS, cacheDir)),
  };
}
