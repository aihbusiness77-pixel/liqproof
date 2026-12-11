/**
 * mcp.ts — a Model Context Protocol server for LIQPROOF, implemented by hand.
 *
 * WHY hand-rolled: the MCP wire format is newline-delimited JSON-RPC 2.0, and
 * the only SDK would become the single npm dependency in this tree. LIQPROOF's
 * whole promise is "$0 budget, zero dependencies", so we speak the protocol
 * directly: no SDK, no registry client, no paid anything.
 *
 * WHAT IT EXPOSES: four read-only tools over the same receipt builder the
 * CLI uses, so an agent gets exactly the evidence a human would see.
 *
 * READ-ONLY BY CONSTRUCTION: every tool only reads public chain state, public
 * HTTP endpoints and the local store. Nothing here can mutate a chain, pay a
 * third party, or require a credential.
 *
 * STDOUT IS A PROTOCOL CHANNEL: stdout carries JSON-RPC messages and nothing
 * else. Every diagnostic goes to stderr.
 */

import './warnings.js';
import { createInterface } from 'node:readline';
import { RpcPool } from './rpc.js';
import { buildReceipt, type Receipt } from './receipt.js';
import {
  fetchPublishedEvidence,
  fetchPublishedTimeline,
  publishedReceipt,
} from './published.js';
import { parsePublishedCsv } from './csv.js';
import {
  geckoTerminalNewPools,
  geckoTerminalTopPools,
  geckoTerminalTrendingPools,
  isMajorMint,
  type PoolReport,
} from './sources.js';
import { Store } from './store.js';
import { impactText, isSolanaAddress } from './util.js';

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_NAME = 'liqproof';
export const SERVER_VERSION = '0.1.6';

/**
 * The protocol versions this server speaks.
 *
 * `2024-11-05` is the version the stdio server has always spoken. The
 * Streamable HTTP transport - the one the hosted `/mcp` endpoint uses, and the
 * one an MCP Registry `remotes[]` entry requires - was introduced in
 * `2025-03-26`.
 *
 * The rule is the one the MCP specification describes: a client states the
 * version it wants, and the server answers with that version if it speaks it,
 * otherwise with the newest version it does speak.
 */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', PROTOCOL_VERSION];

/** Choose the protocol version to answer `initialize` with. */
export function negotiateProtocolVersion(
  params: Record<string, unknown>,
  hosted: boolean,
): string {
  const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
  if (requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) return requested;
  // Over HTTP the transport itself needs 2025-03-26 or newer.
  return hosted ? '2025-06-18' : PROTOCOL_VERSION;
}

// ── JSON-RPC plumbing ───────────────────────────────────────────────────────

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

const ERR_PARSE = -32700;
const ERR_INVALID_REQUEST = -32600;
const ERR_METHOD_NOT_FOUND = -32601;
const ERR_INVALID_PARAMS = -32602;
const ERR_INTERNAL = -32603;

// ── tool catalogue ──────────────────────────────────────────────────────────

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean';
  description: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
}

/**
 * The behaviour hints a host needs before it calls a tool.
 *
 * These are not decoration. A host that does not know whether a tool only
 * READS state cannot warn its user before invoking it, and a host that
 * assumes a tool MUTATES state will cache the wrong answer. The MCP
 * specification defines four hints, and every one of them is set explicitly
 * here rather than left to the default:
 *
 *   readOnlyHint    the tool does not modify its environment.
 *   destructiveHint the tool may perform destructive updates. Meaningful
 *                   only when readOnlyHint is false, but set anyway so the
 *                   value is never ambiguous.
 *   idempotentHint  calling the tool again with the same arguments has no
 *                   additional effect.
 *   openWorldHint   the tool interacts with entities outside the local
 *                   system (here: public chain state and public HTTP APIs).
 *
 * All four LIQPROOF tools are read-only by construction - the code cannot
 * sign a transaction and cannot spend money - so every tool declares
 * readOnlyHint and destructiveHint the same way. The values are not copied
 * from each other: `scripts/test-mcp-tools.mjs` pins each tool's hints
 * against what its handler actually does.
 */
export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: McpToolAnnotations;
}

/**
 * Exactly four tools. The catalogue is the contract - do not drift from it.
 *
 * The `annotations` on every tool are the same truth, written four times:
 * these tools READ public state and nothing else. There is no path in this
 * file that signs, sends, pays or writes to a chain.
 */
export const TOOLS: McpToolDefinition[] = [
  {
    name: 'verify_token',
    description:
      "Verify a Solana token's liquidity against on-chain vault balances. Returns claimed vs deposited USD, deposit coverage, self-denominated liquidity %, price impact, the token's on-chain identity (name/symbol from its own Metaplex metadata account) and whether that mint is the canonical token or an impostor, plus a verdict (FAKE_LIQUIDITY | UNBACKED_LIQUIDITY | NO_DEPTH | DRAINED | THIN | CONSISTENT | NO_ROUTE | UNKNOWN). A canonical token is never reported as fake. " +
      'The hosted server answers from the PUBLISHED receipt for mints that have one - the same dated artefact the repository publishes - and says so in `provenance.origin` and `measured_at`; pass `fresh: true` to read the chain instead.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        mint: {
          type: 'string',
          description: 'Solana SPL mint address',
        },
        include_curve: {
          type: 'boolean',
          default: false,
          description: 'Reconstruct the historical liquidity curve (costs more RPC calls)',
        },
        fresh: {
          type: 'boolean',
          default: false,
          description:
            'Read the chain now instead of serving the published receipt (hosted server only; slower, and it can fail when the free RPC endpoints are closed)',
        },
      },
      required: ['mint'],
    },
  },
  {
    name: 'liquidity_timeline',
    description:
      "The historical liquidity curve of a token's pool, reconstructed from on-chain transaction metadata: timestamped deposit/withdrawal events, the peak deposit ever held, and the drain transaction when the money left. " +
      'The hosted server cannot read Solana transaction history (measured from its own edge on 2026-12-07: the public RPC refuses its egress range, and the free alternatives do not serve getSignaturesForAddress), ' +
      'so it serves the PUBLISHED curve for mints that have one - each carrying its own measuredAt date - and says plainly that no published curve exists for the rest. ' +
      'The local CLI reconstructs a fresh curve for any mint.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        mint: {
          type: 'string',
          description: 'Solana SPL mint address',
        },
        max_transactions: {
          type: 'integer',
          default: 200,
          minimum: 10,
          maximum: 1000,
          description: 'Maximum number of transactions to inspect',
        },
      },
      required: ['mint'],
    },
  },
  {
    name: 'find_fake_liquidity',
    description:
      'Sweep Solana pools that advertise liquidity and return the ones whose claim is not actually deposited on-chain, ranked by how badly the claim overstates the deposit.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      // The sweep reads whatever the aggregators say right now, so a second
      // call minutes later can legitimately return a different pool. The tool
      // still changes nothing: it writes no state and signs nothing.
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          default: 10,
          minimum: 1,
          maximum: 25,
          description: 'Maximum number of candidate pools to audit',
        },
        min_claimed_usd: {
          type: 'number',
          default: 50000,
          description: 'Only report tokens whose claimed liquidity is at least this many USD',
        },
        include_curve: {
          type: 'boolean',
          default: false,
          description: 'Reconstruct the historical liquidity curve for every candidate',
        },
      },
      required: [],
    },
  },
  {
    name: 'survival_stats',
    description:
      'Aggregate statistics from the local LIQPROOF store: how many audited tokens were fake vs consistent, average deposit coverage, and the verdict breakdown.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'integer',
          default: 30,
          minimum: 1,
          maximum: 365,
          description: 'Size of the trailing window, in days',
        },
      },
      required: [],
    },
  },
];

// ── small formatting helpers ────────────────────────────────────────────────

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  return `$${n.toFixed(2)}`;
}

function pct(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return 'n/a';
  return `${(n * 100).toFixed(digits)}%`;
}

/** Trim a mint for display without hiding it entirely. */
function shortMint(mint: string): string {
  return mint.length <= 12 ? mint : `${mint.slice(0, 8)}…${mint.slice(-4)}`;
}

// ── shared RPC pool ─────────────────────────────────────────────────────────

let sharedRpc: RpcPool | undefined;

/**
 * One RPC pool for the whole server: the free public endpoints are rate
 * limited, so every tool must share the same learned budget state.
 */
function rpc(): RpcPool {
  if (!sharedRpc) {
    sharedRpc = new RpcPool({
      verbose: false,
      onEvent: (e) => {
        if (e.kind === 'rotate' || e.kind === 'error' || e.kind === 'throttle') {
          process.stderr.write(`[liqproof:mcp] rpc ${e.kind} ${JSON.stringify(e)}\n`);
        }
      },
    });
  }
  return sharedRpc;
}

function dbPath(): string {
  return process.env.LIQPROOF_DB || '.liqproof/liqproof.db';
}

// ── tools ───────────────────────────────────────────────────────────────────

function argString(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : '';
}

function argNumber(args: Record<string, unknown>, key: string, fallback: number): number {
  const v = args[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function argBool(args: Record<string, unknown>, key: string, fallback = false): boolean {
  const v = args[key];
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Human-readable one-liner in front of the machine-readable JSON. */
function summaryLine(r: Receipt): string {
  const impact = r.oracle.buyQuote?.priceImpactPct;
  const impactLabel =
    typeof impact === 'number' && Number.isFinite(impact)
      ? impactText(impact, 1)
      : 'not reported';
  const label = r.symbol ? `${r.symbol} ` : '';
  if (r.verdict === 'UNKNOWN') {
    return (
      `LIQPROOF ${label}(${shortMint(r.mint)}) — INSUFFICIENT EVIDENCE: ` +
      `the pool vaults or the quote-side price could not be read, so no verdict is issued. ` +
      `claimed ${fmtUsd(r.claimed.liquidityUsd)}, deposited ${fmtUsd(r.real.depositedUsd)}, ` +
      `coverage ${pct(r.real.coverage, 4)}, self-denominated ${pct(r.real.selfDenominatedPct)}, ` +
      `buy price impact ${impactLabel}.`
    );
  }
  // The identity clause is part of the sentence, not an afterthought: a
  // liquidity verdict without knowing WHICH token it is about is half a
  // receipt. This is what stops a caller from reading "FAKE_LIQUIDITY" as
  // "this project is a scam" when the token may be perfectly legitimate and
  // only the venue's number is wrong.
  const can = r.identity?.canonical;
  let identity = '';
  if (can?.status === 'canonical') {
    identity = ' This mint is the registered canonical token, so the finding is about the pool, not the project.';
  } else if (can?.status === 'impersonator' && can.impersonates) {
    identity = ` This mint is NOT the canonical ${can.impersonates.name} (${can.impersonates.mint}).`;
  }
  return (
    `LIQPROOF ${label}(${shortMint(r.mint)}) — ${r.verdict}: ` +
    `claimed ${fmtUsd(r.claimed.liquidityUsd)} vs deposited ${fmtUsd(r.real.depositedUsd)}, ` +
    `coverage ${pct(r.real.coverage, 4)}, self-denominated ${pct(r.real.selfDenominatedPct)}, ` +
    `buy price impact ${impactLabel}.` +
    identity
  );
}

async function toolVerifyToken(
  args: Record<string, unknown>,
  runtime: McpRuntime = {},
): Promise<string> {
  const mint = argString(args, 'mint');
  if (!mint) throw new Error('mint is required (Solana SPL mint address)');
  // An address is checked before it reaches an RPC call, an aggregator URL or
  // a `${base}/${mint}.json` fetch.
  if (!isSolanaAddress(mint)) {
    throw new Error(`mint is not a Solana SPL mint address: ${mint.slice(0, 64)}`);
  }
  const includeCurve = argBool(args, 'include_curve', false) && !runtime.hosted;
  // `fresh: true` asks the chain now, even when a published receipt exists.
  // On the hosted server the default is the PUBLISHED receipt, which is the
  // same artefact the repository publishes and the same one the
  // `liquidity_timeline` tool serves. See defect D12.
  const fresh = argBool(args, 'fresh', false);

  // On the hosted server the published measurement is looked up first: it is
  // cached in the isolate, and it tells us whether a fallback exists.
  const published = runtime.hosted
    ? await fetchPublishedEvidence(mint, { datasetUrl: runtime.datasetUrl })
    : null;

  let receipt;
  try {
    receipt = runtime.loadReceipt
      ? await runtime.loadReceipt(mint, { fresh })
      : await buildReceipt(rpc(), mint, {
          includeCurve,
          maxTransactions: includeCurve ? 600 : 0,
          curveOmissionReason: runtime.hosted
            ? (runtime.curveOmissionReason ??
              'This receipt was served by the hosted server, which reads the pool\'s CURRENT on-chain vault balances but not its transaction history.')
            : undefined,
          hosted: runtime.hosted === true,
        });
  } catch (err) {
    if (!runtime.hosted || !published) throw err;
    // The hosted server could not read the chain. The free RPC endpoints it
    // can reach serve about five calls a minute and then refuse for sixty
    // seconds, so this is the expected state, not a surprise. When the
    // published dataset covers the mint, the published measurement is
    // served - clearly labelled - instead of an error. See `src/published.ts`.
    receipt = publishedReceipt(published);
  }

  // A live build that could not reach the vaults produces UNKNOWN: it found
  // no deposit evidence, so it has nothing to say. The published measurement
  // says more. A live build that DID reach the vaults always wins.
  if (runtime.hosted && published && receipt.verdict === 'UNKNOWN') {
    receipt = publishedReceipt(published);
  }

  const summary = summaryLine(receipt);
  process.stderr.write(`[liqproof:mcp] verify_token ${shortMint(mint)} → ${receipt.verdict}\n`);
  return `${summary}\n${JSON.stringify(receipt, null, 2)}`;
}

async function toolLiquidityTimeline(
  args: Record<string, unknown>,
  runtime: McpRuntime = {},
): Promise<string> {
  const mint = argString(args, 'mint');
  if (!mint) throw new Error('mint is required (Solana SPL mint address)');
  if (!isSolanaAddress(mint)) {
    throw new Error(`mint is not a Solana SPL mint address: ${mint.slice(0, 64)}`);
  }
  const maxTransactions = clamp(Math.round(argNumber(args, 'max_transactions', 200)), 10, 1000);

  if (runtime.hosted) {
    // The hosted server cannot read a transaction history, so it cannot
    // reconstruct a curve for a mint it has not measured.
    //
    // MEASURED on 2026-12-07, from the Worker's own edge: Solana's public
    // RPC refuses Cloudflare's shared egress range with HTTP 403, and the
    // free tiers of the alternatives do not serve getSignaturesForAddress
    // at all. So this branch used to answer "unavailable" for EVERY mint,
    // which left the paid receipt+timeline tier with nothing to sell.
    //
    // What it does now: serve the PUBLISHED curve for the mints that have
    // one. The curve is reconstructed by the CLI on a machine that can
    // reach the chain, committed to the repository, and served from here -
    // the same pattern the dataset already uses. Every published curve
    // carries its own `measuredAt`, so the answer says when the curve was
    // read, not when the request was served.
    //
    // When there is no published curve, the answer says THAT, in words that
    // cannot be misread as "this pool has no history":
    //
    //   "no published curve for this mint" is different from
    //   "this mint has no history" and from
    //   "the hosted server cannot read history".
    const published = await fetchPublishedTimeline(mint, {
      timelinesUrl: runtime.timelinesUrl ?? process.env.LIQPROOF_TIMELINES_URL,
    });
    if (published) {
      const payload = {
        mint: published.mint,
        symbol: published.symbol || null,
        timelineAvailable: true,
        source: 'published',
        measuredAt: published.measuredAt,
        verdict: published.verdict,
        claimedUsd: published.claimedUsd,
        depositedUsd: published.depositedUsd,
        coverage: published.coverage,
        selfDenominatedPct: published.selfDenominatedPct,
        points: published.timeline.points,
        scanned: published.timeline.scanned,
        totalSignatures: published.timeline.totalSignatures,
        truncated: published.timeline.truncated,
        strategy: published.timeline.strategy,
        // The history status is part of the published curve. MEASURED DEFECT,
        // found on 2026-12-10: the published file carried it for all
        // nineteen curves and the hosted payload DROPPED it, so the rule
        // "an empty signature list is not evidence of no history" was lost
        // exactly where a reader needed it.
        historyStatus: published.timeline.historyStatus ?? null,
        historyStatusSource: published.timeline.historyStatusSource ?? null,
        historyDetail: published.timeline.historyDetail ?? null,
        peakDepositedUsd: published.peakDepositedUsd,
        peakAt: published.peakAt,
        drainAt: published.drainAt,
        drainSlot: published.drainSlot,
        drainSignature: published.drainSignature,
        drainDeltaUsd: published.drainDeltaUsd,
        note:
          'This curve is a DATED measurement, reconstructed from Solana transaction metadata and published ' +
          `on ${published.measuredAt}. The pool keeps trading, so the CURRENT balances move; the curve does not. ` +
          'The hosted server cannot read Solana transaction history itself, so it serves the published curve ' +
          'rather than reconstructing a fresh one.',
      };
      process.stderr.write(
        `[liqproof:mcp] liquidity_timeline ${shortMint(mint)} → published curve (${published.timeline.points.length} points, measured ${published.measuredAt})\n`,
      );
      return JSON.stringify(payload, null, 2);
    }

    const receipt = await buildReceipt(rpc(), mint, {
      includeCurve: false,
      maxTransactions: 0,
      curveOmissionReason: runtime.curveOmissionReason,
      hosted: true,
    });
    const payload = {
      mint: receipt.mint,
      symbol: receipt.symbol ?? null,
      timelineAvailable: false,
      reason:
        runtime.curveOmissionReason ??
        'The hosted server cannot read Solana transaction history, so it cannot reconstruct the liquidity curve.',
      reasonCode: 'NO_PUBLISHED_CURVE',
      verdict: receipt.verdict,
      claimedUsd: receipt.claimed.liquidityUsd,
      depositedUsd: receipt.real.depositedUsd,
      coverage: receipt.real.coverage,
      selfDenominatedPct: receipt.real.selfDenominatedPct,
      // The live values in this answer carry their own measurement date and
      // their own source label, so a reader is never left guessing whether
      // they are live or published.
      measured_at: receipt.measured_at ?? receipt.generatedAt,
      provenance: { origin: receipt.provenance?.origin ?? 'live', measuredAt: receipt.provenance?.measuredAt ?? receipt.generatedAt },
      points: [],
      peakDepositedUsd: receipt.real.peakDepositedUsd ?? null,
      peakAt: receipt.real.peakAt ?? null,
      drainAt: receipt.real.drainAt ?? null,
      drainSignature: receipt.real.drainSignature ?? null,
      note:
        'No published curve exists for this mint. That is NOT a statement that the pool has no history - it ' +
        'means the history has not been reconstructed and published yet. The current on-chain deposit is ' +
        'measured and reported above, and the full curve is available from the CLI (`liqproof receipt <mint>`), ' +
        'which reads the transaction history directly.',
    };
    process.stderr.write(
      `[liqproof:mcp] liquidity_timeline ${shortMint(mint)} → unavailable (hosted, no published curve)\n`,
    );
    return JSON.stringify(payload, null, 2);
  }

  const receipt = await buildReceipt(rpc(), mint, {
    includeCurve: true,
    maxTransactions,
  });

  const payload = {
    mint: receipt.mint,
    symbol: receipt.symbol ?? null,
    verdict: receipt.verdict,
    claimedUsd: receipt.claimed.liquidityUsd,
    depositedUsd: receipt.real.depositedUsd,
    coverage: receipt.real.coverage,
    selfDenominatedPct: receipt.real.selfDenominatedPct,
    peakDepositedUsd: receipt.real.peakDepositedUsd ?? null,
    peakAt: receipt.real.peakAt ?? null,
    drainAt: receipt.real.drainAt ?? null,
    drainSignature: receipt.real.drainSignature ?? null,
    drainDeltaUsd: receipt.real.drainDeltaUsd ?? null,
    timeline: {
      points: receipt.timeline.points,
      scanned: receipt.timeline.scanned,
      unavailable: receipt.timeline.unavailable,
      truncated: receipt.timeline.truncated,
      strategy: receipt.timeline.strategy,
      totalSignatures: receipt.timeline.totalSignatures,
      historyStatus: receipt.timeline.historyStatus,
      historyDetail: receipt.timeline.historyDetail,
    },
  };

  const summary =
    `LIQPROOF timeline ${receipt.symbol ? `${receipt.symbol} ` : ''}(${shortMint(receipt.mint)}): ` +
    `${receipt.timeline.points.length} points from ${receipt.timeline.totalSignatures} signatures ` +
    `(strategy ${receipt.timeline.strategy}), peak deposit ` +
    `${receipt.real.peakDepositedUsd !== undefined ? fmtUsd(receipt.real.peakDepositedUsd) : 'n/a'}.`;
  process.stderr.write(
    `[liqproof:mcp] liquidity_timeline ${shortMint(receipt.mint)} → ${receipt.timeline.points.length} points\n`,
  );
  return `${summary}\n${JSON.stringify(payload, null, 2)}`;
}

interface Finding {
  mint: string;
  symbol: string | null;
  verdict: string;
  claimedUsd: number;
  depositedUsd: number;
  coverage: number;
  selfDenominatedPct: number;
  overstatementRatio: number | null;
  overstatementText: string;
  candidatePool: string;
  candidateDex: string;
  candidateClaimedUsd: number;
}

async function toolFindFakeLiquidity(
  args: Record<string, unknown>,
  runtime: McpRuntime = {},
): Promise<string> {
  const limit = clamp(Math.round(argNumber(args, 'limit', 10)), 1, 25);
  const minClaimedUsd = argNumber(args, 'min_claimed_usd', 50_000);
  const includeCurve = argBool(args, 'include_curve', false);

  if (runtime.hosted) {
    // A live sweep builds one receipt per candidate, and each receipt costs
    // several network round trips. The hosted server has a hard subrequest
    // budget, so it answers from the PUBLISHED DATASET instead - the same
    // committed CSV the public dashboard is built from - and says so.
    const dataset = await fetchPublishedDataset(runtime);
    const BAD = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);
    const findings = dataset.rows
      .filter((r) => BAD.has(r.verdict) && r.claimedUsd >= minClaimedUsd)
      .sort((a, b) => b.claimedUsd - a.claimedUsd)
      .slice(0, limit)
      .map((r) => {
        const ratio = r.depositedUsd > 0 ? r.claimedUsd / r.depositedUsd : Infinity;
        return {
          mint: r.mint,
          symbol: r.symbol || null,
          verdict: r.verdict,
          claimedUsd: r.claimedUsd,
          depositedUsd: r.depositedUsd,
          coverage: r.coverage,
          selfDenominatedPct: r.selfDenominatedPct,
          overstatementRatio: Number.isFinite(ratio) ? ratio : null,
          overstatementText: Number.isFinite(ratio)
            ? `${ratio.toLocaleString('en-US', { maximumFractionDigits: 0 })}×`
            : '∞',
          candidatePool: null,
          candidateDex: null,
          candidateClaimedUsd: r.claimedUsd,
        };
      });

    const payload = {
      generatedAt: new Date().toISOString(),
      limit,
      minClaimedUsd,
      includeCurve: false,
      source: 'published dataset',
      sourceUrl: dataset.source,
      rowsInDataset: dataset.rows.length,
      malformedRowsSkipped: dataset.malformed,
      candidatesConsidered: dataset.rows.length,
      candidatesFailed: 0,
      findings,
      note:
        'This hosted server returns the verified findings from the published dataset rather than running a live sweep: a live sweep needs one full receipt per candidate, which exceeds this server\'s request budget. Run `liqproof mcp` locally for the live sweep.',
    };

    process.stderr.write(
      `[liqproof:mcp] find_fake_liquidity → ${findings.length} findings from the published dataset\n`,
    );
    return JSON.stringify(payload, null, 2);
  }

  // Candidate feed.
  //
  // `new_pools` is the wrong feed for this job: a pool created ten seconds
  // ago still reports `reserve_in_usd = 0`, so there is no claim to falsify.
  // The pools worth auditing are the ones that already ADVERTISE a number —
  // top pools and trending pools. We keep new_pools as a third source for
  // tokens that are about to be picked up.
  const sources: Array<{ name: string; load: (page: number) => Promise<PoolReport[]> }> = [
    { name: 'top', load: geckoTerminalTopPools },
    { name: 'trending', load: geckoTerminalTrendingPools },
    { name: 'new', load: geckoTerminalNewPools },
  ];
  const pages = limit > 10 ? [1, 2, 3] : [1];
  const candidates: Array<{
    mint: string;
    pool: string;
    dex: string;
    claimed: number;
    poolData: PoolReport;
  }> = [];
  const seenPools = new Set<string>();

  outer: for (const src of sources) {
    for (const page of pages) {
      let pools: PoolReport[] = [];
      try {
        pools = await src.load(page);
      } catch (err) {
        process.stderr.write(
          `[liqproof:mcp] find_fake_liquidity: ${src.name} page ${page} failed: ${(err as Error).message}\n`,
        );
        continue;
      }
      for (const p of pools) {
        const mint = (p.baseTokenAddress || '').trim();
        if (!mint || seenPools.has(p.address)) continue;
        if (p.reportedLiquidityUsd < minClaimedUsd) continue;
        // SOL/USDC-style pairs are legitimately unbalanced — a low coverage
        // there says nothing about anybody's honesty. Never report them.
        if (isMajorMint(mint)) continue;
        seenPools.add(p.address);
        candidates.push({
          mint,
          pool: p.address,
          dex: p.dexId,
          claimed: p.reportedLiquidityUsd,
          poolData: p,
        });
        if (candidates.length >= limit) break outer;
      }
      if (candidates.length >= limit) break outer;
    }
  }

  const BAD = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);
  const findings: Finding[] = [];
  let considered = 0;
  let failed = 0;

  for (const cand of candidates) {
    considered++;
    try {
      const receipt = await buildReceipt(rpc(), cand.mint, {
        includeCurve,
        maxTransactions: includeCurve ? 200 : 0,
        focusPool: cand.pool,
        focusPoolData: cand.poolData,
      });
      const claimed = receipt.claimed.liquidityUsd;
      if (claimed < minClaimedUsd) continue;
      if (!BAD.has(receipt.verdict)) continue;
      const deposited = receipt.real.depositedUsd;
      const ratio = deposited > 0 ? claimed / deposited : claimed > 0 ? Infinity : 0;
      findings.push({
        mint: receipt.mint,
        symbol: receipt.symbol ?? null,
        verdict: receipt.verdict,
        claimedUsd: claimed,
        depositedUsd: deposited,
        coverage: receipt.real.coverage,
        selfDenominatedPct: receipt.real.selfDenominatedPct,
        overstatementRatio: Number.isFinite(ratio) ? ratio : null,
        overstatementText: Number.isFinite(ratio)
          ? `${ratio.toLocaleString('en-US', { maximumFractionDigits: 0 })}×`
          : '∞',
        candidatePool: cand.pool,
        candidateDex: cand.dex,
        candidateClaimedUsd: cand.claimed,
      });
    } catch (err) {
      // One bad candidate must never abort the sweep.
      failed++;
      process.stderr.write(
        `[liqproof:mcp] find_fake_liquidity: candidate ${shortMint(cand.mint)} failed: ${(err as Error).message}\n`,
      );
    }
  }

  findings.sort((a, b) => {
    const ra = a.overstatementRatio ?? Infinity;
    const rb = b.overstatementRatio ?? Infinity;
    if (ra !== rb) return rb - ra;
    return b.claimedUsd - a.claimedUsd;
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    limit,
    minClaimedUsd,
    includeCurve,
    candidatesConsidered: considered,
    candidatesFailed: failed,
    findings,
    note:
      findings.length === 0
        ? 'No candidate pool in the mined window overstated its deposit above the requested threshold.'
        : 'Claims are aggregator-reported; deposits are read directly from the pool vaults on chain.',
  };

  process.stderr.write(
    `[liqproof:mcp] find_fake_liquidity → ${findings.length} findings from ${considered} candidates\n`,
  );
  return JSON.stringify(payload, null, 2);
}

async function toolSurvivalStats(
  args: Record<string, unknown>,
  runtime: McpRuntime = {},
): Promise<string> {
  const days = clamp(Math.round(argNumber(args, 'days', 30)), 1, 365);
  const now = Math.floor(Date.now() / 1000);
  const since = now - days * 86_400;

  if (runtime.hosted) {
    // No writable disk on a Worker, so there is no local store to query.
    // The published dataset is the same evidence, committed to the
    // repository and rendered by the public dashboard.
    const dataset = await fetchPublishedDataset(runtime);
    const window = dataset.rows.filter((r) => {
      const t = Date.parse(r.lastSeen);
      return Number.isFinite(t) && t >= since * 1000;
    });
    const byVerdict: Record<string, number> = {};
    let coverageSum = 0;
    let coverageN = 0;
    for (const r of window) {
      byVerdict[r.verdict] = (byVerdict[r.verdict] ?? 0) + 1;
      if (Number.isFinite(r.coverage)) {
        coverageSum += r.coverage;
        coverageN++;
      }
    }
    const payload = {
      generatedAt: new Date().toISOString(),
      days,
      windowStart: new Date(since * 1000).toISOString(),
      windowEnd: new Date(now * 1000).toISOString(),
      source: 'published dataset',
      sourceUrl: dataset.source,
      rowsInDataset: dataset.rows.length,
      malformedRowsSkipped: dataset.malformed,
      total: window.length,
      fake:
        (byVerdict.FAKE_LIQUIDITY ?? 0) + (byVerdict.NO_DEPTH ?? 0) + (byVerdict.DRAINED ?? 0),
      consistent: byVerdict.CONSISTENT ?? 0,
      coverageAvg: coverageN ? coverageSum / coverageN : 0,
      byVerdict,
      overall: null,
      note:
        window.length === 0
          ? 'No audited token in the published dataset falls inside this window.'
          : 'Every verdict in the published dataset was decided from on-chain vault balances. This hosted server answers from that committed dataset; the CLI answers from the local store.',
    };
    process.stderr.write(
      `[liqproof:mcp] survival_stats → ${payload.total} tokens in ${days}d window (published dataset)\n`,
    );
    return JSON.stringify(payload, null, 2);
  }

  const store = new Store(dbPath());
  let tokens: ReturnType<Store['allTokens']> = [];
  let counts: ReturnType<Store['counts']> = { tokens: 0, events: 0, receipts: 0 };
  let overall: ReturnType<Store['survival']> | null = null;
  try {
    tokens = store.allTokens();
    counts = store.counts();
    overall = store.survival();
  } finally {
    store.close();
  }

  const window = tokens.filter((t) => (t.last_seen ?? 0) >= since);
  const byVerdict: Record<string, number> = {};
  let coverageSum = 0;
  let coverageN = 0;
  for (const t of window) {
    const v = t.verdict ?? 'UNKNOWN';
    byVerdict[v] = (byVerdict[v] ?? 0) + 1;
    if (typeof t.coverage === 'number' && Number.isFinite(t.coverage)) {
      coverageSum += t.coverage;
      coverageN++;
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    days,
    windowStart: new Date(since * 1000).toISOString(),
    windowEnd: new Date(now * 1000).toISOString(),
    database: dbPath(),
    total: window.length,
    fake:
      (byVerdict.FAKE_LIQUIDITY ?? 0) + (byVerdict.NO_DEPTH ?? 0) + (byVerdict.DRAINED ?? 0),
    consistent: byVerdict.CONSISTENT ?? 0,
    coverageAvg: coverageN ? coverageSum / coverageN : 0,
    byVerdict,
    store: { tokens: counts.tokens, events: counts.events, receipts: counts.receipts },
    overall: overall
      ? {
          total: overall.total,
          fake: overall.fake,
          consistent: overall.consistent,
          coverageAvg: overall.coverageAvg,
          byVerdict: overall.byVerdict,
        }
      : null,
    note:
      window.length === 0
        ? 'Insufficient evidence: no audited tokens were recorded in this window.'
        : 'Verdicts come from the local store; every one of them was decided from on-chain vault balances.',
  };

  process.stderr.write(
    `[liqproof:mcp] survival_stats → ${payload.total} tokens in ${days}d window\n`,
  );
  return JSON.stringify(payload, null, 2);
}

/** Dispatch a tool call and return its text payload. */
export async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  runtime: McpRuntime = {},
): Promise<string> {
  switch (name) {
    case 'verify_token':
      return toolVerifyToken(args, runtime);
    case 'liquidity_timeline':
      return toolLiquidityTimeline(args, runtime);
    case 'find_fake_liquidity':
      return toolFindFakeLiquidity(args, runtime);
    case 'survival_stats':
      return toolSurvivalStats(args, runtime);
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

/**
 * Where the MCP server is running, and what that place can do.
 *
 * The same four tools are served by the stdio server on a workstation and by
 * the HTTP server on Cloudflare. They are NOT the same, and pretending they
 * were would be a lie an agent could act on:
 *
 *   • The workstation can read a pool's transaction history, so it can
 *     reconstruct the liquidity curve.
 *   • The hosted server cannot: Solana's public RPC refuses Cloudflare's
 *     shared egress range and the free tiers of the alternatives do not
 *     serve `getSignaturesForAddress` (measured 2026-12-07). It also has no
 *     writable disk, so there is no local store to query.
 *
 * In hosted mode the two store-backed tools answer from the PUBLISHED
 * DATASET instead - the same committed CSV the public dashboard is built
 * from - and every answer says which source it came from.
 */
export interface McpRuntime {
  /** true when the server runs on Cloudflare rather than on a workstation */
  hosted?: boolean;
  /** why the historical curve is not part of a hosted receipt */
  curveOmissionReason?: string;
  /** URL of the published dataset used by the hosted, store-backed tools */
  datasetUrl?: string;
  /** URL of the published liquidity curves used by the hosted timeline tool */
  timelinesUrl?: string;
  /**
   * How to obtain a receipt for a mint.
   *
   * The hosted server supplies this so the MCP tools share the Worker's
   * caches (the isolate map and KV) with the HTTP receipt route: a tool call
   * must not rebuild what the HTTP route already has, because on the hosted
   * server a build costs RPC calls that the free endpoints only serve a few
   * of per minute.
   *
   * When it is absent the tool builds the receipt itself, which is what the
   * local stdio server wants.
   *
   * `opts.fresh` asks the chain now, even when a published receipt exists.
   */
  loadReceipt?: (mint: string, opts?: { fresh?: boolean }) => Promise<Receipt>;
}

/** The published dataset, as served in the public repository. */
export const DEFAULT_DATASET_URL =
  'https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/out/dataset.csv';

function datasetUrl(runtime: McpRuntime): string {
  return runtime.datasetUrl || process.env.LIQPROOF_DATASET_URL || DEFAULT_DATASET_URL;
}

/** One row of the published dataset. */
interface DatasetRow {
  mint: string;
  symbol: string;
  verdict: string;
  claimedUsd: number;
  depositedUsd: number;
  coverage: number;
  /** A FRACTION (0..1). The CSV column is a percentage; see `src/csv.ts`. */
  selfDenominatedPct: number;
  firstSeen: string;
  lastSeen: string;
  /** when this row's numbers were measured */
  measuredAt: string;
}

/**
 * Fetch and parse the published dataset.
 *
 * The CSV is committed to the repository and published to the dashboard, so
 * it is the same artifact a reader can download and check. It is fetched
 * read-only, over plain HTTPS, and nothing about it is trusted beyond its
 * numbers: a malformed row is skipped and counted, never guessed at.
 *
 * THE PARSER IS SHARED AND READS BY HEADER NAME. This function used to
 * count the columns (`parts.length !== 10`) and read them by position.
 * MEASURED DEFECT D11, 2026-12-09: the committed dataset has TWELVE
 * columns, so every row was skipped. The hosted `survival_stats` tool
 * answered `total: 0, fake: 0` and `find_fake_liquidity` answered
 * `findings: []` while the file it had just downloaded held sixty-six rows
 * and five accusatory ones. A reader that counts columns breaks the next
 * time a column is added; a reader that looks up a name cannot.
 */
async function fetchPublishedDataset(
  runtime: McpRuntime,
): Promise<{ rows: DatasetRow[]; malformed: number; source: string }> {
  const source = datasetUrl(runtime);
  const res = await fetch(source, {
    headers: { accept: 'text/csv,application/json,text/plain', 'user-agent': 'liqproof/0.1 (+read-only on-chain receipts)' },
  });
  if (!res.ok) {
    throw new Error(`the published dataset could not be fetched (HTTP ${res.status})`);
  }
  const text = await res.text();
  const { rows: parsed, skipped } = parsePublishedCsv(text);
  const rows: DatasetRow[] = parsed.map((row) => ({
    mint: row.mint,
    symbol: row.symbol,
    verdict: row.verdict,
    claimedUsd: row.claimedUsd,
    depositedUsd: row.depositedUsd,
    coverage: row.coverage,
    // A FRACTION. The CSV column is a percentage and the conversion
    // happens once, in `src/csv.ts`. Defect D13.
    selfDenominatedPct: row.selfDenominatedPct,
    firstSeen: row.firstSeenIso,
    lastSeen: row.lastSeenIso,
    measuredAt: row.measuredAt || row.lastSeenIso || row.firstSeenIso,
  }));
  return { rows, malformed: skipped, source };
}


// ── JSON-RPC server ─────────────────────────────────────────────────────────

export interface McpServerOptions {
  /** Defaults to process.stdin. */
  input?: NodeJS.ReadableStream;
  /** Defaults to process.stdout. */
  output?: NodeJS.WritableStream;
  /** Defaults to $LIQPROOF_DB or .liqproof/liqproof.db. */
  dbPath?: string;
}

/** Handle a single inbound JSON-RPC message. Returns null for notifications. */
export async function handleMessage(
  msg: JsonRpcRequest,
  runtime: McpRuntime = {},
): Promise<JsonRpcResponse | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const id = msg.id ?? null;
  const method = typeof msg.method === 'string' ? msg.method : '';

  if (!method) {
    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: ERR_INVALID_REQUEST, message: 'missing method' },
    };
  }

  // Notifications never get a response.
  if (method.startsWith('notifications/')) return null;

  switch (method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiateProtocolVersion(
            (msg.params ?? {}) as Record<string, unknown>,
            runtime.hosted === true,
          ),
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        },
      };

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };

    case 'tools/call': {
      const params = (msg.params ?? {}) as Record<string, unknown>;
      const name = typeof params.name === 'string' ? params.name : '';
      const rawArgs = (params.arguments ?? params.args ?? {}) as Record<string, unknown>;
      const args =
        rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
          ? (rawArgs as Record<string, unknown>)
          : {};
      if (!name) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: ERR_INVALID_PARAMS, message: 'params.name is required' },
        };
      }
      try {
        const text = await dispatchTool(name, args, runtime);
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text }] },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Error: ${message}` }],
            isError: true,
          },
        };
      }
    }

    default:
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: ERR_METHOD_NOT_FOUND, message: `method not found: ${method}` },
      };
  }
}

/**
 * Run the MCP server over stdio until the input stream closes.
 * stdout receives JSON-RPC messages only; stderr receives diagnostics.
 */
export async function startMcpServer(opts: McpServerOptions = {}): Promise<void> {
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;

  const write = (msg: JsonRpcResponse | JsonRpcResponse[]): void => {
    output.write(`${JSON.stringify(msg)}\n`);
  };

  const rl = createInterface({ input, crlfDelay: Infinity });
  process.stderr.write(
    `[liqproof:mcp] server ready · protocol ${PROTOCOL_VERSION} · db ${opts.dbPath ?? dbPath()}\n`,
  );

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      write({
        jsonrpc: '2.0',
        id: null,
        error: { code: ERR_PARSE, message: `parse error: ${(err as Error).message}` },
      });
      continue;
    }

    try {
      if (Array.isArray(parsed)) {
        const responses: JsonRpcResponse[] = [];
        for (const item of parsed) {
          const res = await handleMessage(item as JsonRpcRequest);
          if (res) responses.push(res);
        }
        if (responses.length) write(responses);
      } else {
        const res = await handleMessage(parsed as JsonRpcRequest);
        if (res) write(res);
      }
    } catch (err) {
      const id =
        parsed && typeof parsed === 'object' && 'id' in (parsed as Record<string, unknown>)
          ? ((parsed as Record<string, unknown>).id as string | number | null)
          : null;
      write({
        jsonrpc: '2.0',
        id: id ?? null,
        error: {
          code: ERR_INTERNAL,
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  process.stderr.write('[liqproof:mcp] stdin closed · server stopped\n');
}
