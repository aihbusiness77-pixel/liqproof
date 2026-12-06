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
  geckoTerminalNewPools,
  geckoTerminalTopPools,
  geckoTerminalTrendingPools,
  isMajorMint,
  type PoolReport,
} from './sources.js';
import { Store } from './store.js';

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_NAME = 'liqproof';
export const SERVER_VERSION = '0.1.1';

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

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

/** Exactly four tools. The catalogue is the contract — do not drift from it. */
export const TOOLS: McpToolDefinition[] = [
  {
    name: 'verify_token',
    description:
      "Verify a Solana token's liquidity against on-chain vault balances. Returns claimed vs deposited USD, deposit coverage, self-denominated liquidity %, price impact, the token's on-chain identity (name/symbol from its own Metaplex metadata account) and whether that mint is the canonical token or an impostor, plus a verdict (FAKE_LIQUIDITY | UNBACKED_LIQUIDITY | NO_DEPTH | DRAINED | THIN | CONSISTENT | NO_ROUTE | UNKNOWN). A canonical token is never reported as fake.",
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
      },
      required: ['mint'],
    },
  },
  {
    name: 'liquidity_timeline',
    description:
      "Reconstruct the historical liquidity curve of a token's pool from on-chain transaction metadata. Returns timestamped deposit/withdrawal events and the peak deposit ever held.",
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
  const impactText = typeof impact === 'number' && Number.isFinite(impact)
    ? pct(impact, 1)
    : 'n/a';
  const label = r.symbol ? `${r.symbol} ` : '';
  if (r.verdict === 'UNKNOWN') {
    return (
      `LIQPROOF ${label}(${shortMint(r.mint)}) — INSUFFICIENT EVIDENCE: ` +
      `the pool vaults or the quote-side price could not be read, so no verdict is issued. ` +
      `claimed ${fmtUsd(r.claimed.liquidityUsd)}, deposited ${fmtUsd(r.real.depositedUsd)}, ` +
      `coverage ${pct(r.real.coverage, 4)}, self-denominated ${pct(r.real.selfDenominatedPct)}, ` +
      `buy price impact ${impactText}.`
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
    `buy price impact ${impactText}.` +
    identity
  );
}

async function toolVerifyToken(args: Record<string, unknown>): Promise<string> {
  const mint = argString(args, 'mint');
  if (!mint) throw new Error('mint is required (Solana SPL mint address)');
  const includeCurve = argBool(args, 'include_curve', false);

  const receipt = await buildReceipt(rpc(), mint, {
    includeCurve,
    maxTransactions: includeCurve ? 600 : 0,
  });

  const summary = summaryLine(receipt);
  process.stderr.write(`[liqproof:mcp] verify_token ${shortMint(mint)} → ${receipt.verdict}\n`);
  return `${summary}\n${JSON.stringify(receipt, null, 2)}`;
}

async function toolLiquidityTimeline(args: Record<string, unknown>): Promise<string> {
  const mint = argString(args, 'mint');
  if (!mint) throw new Error('mint is required (Solana SPL mint address)');
  const maxTransactions = clamp(Math.round(argNumber(args, 'max_transactions', 200)), 10, 1000);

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

async function toolFindFakeLiquidity(args: Record<string, unknown>): Promise<string> {
  const limit = clamp(Math.round(argNumber(args, 'limit', 10)), 1, 25);
  const minClaimedUsd = argNumber(args, 'min_claimed_usd', 50_000);
  const includeCurve = argBool(args, 'include_curve', false);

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

async function toolSurvivalStats(args: Record<string, unknown>): Promise<string> {
  const days = clamp(Math.round(argNumber(args, 'days', 30)), 1, 365);
  const now = Math.floor(Date.now() / 1000);
  const since = now - days * 86_400;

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
): Promise<string> {
  switch (name) {
    case 'verify_token':
      return toolVerifyToken(args);
    case 'liquidity_timeline':
      return toolLiquidityTimeline(args);
    case 'find_fake_liquidity':
      return toolFindFakeLiquidity(args);
    case 'survival_stats':
      return toolSurvivalStats(args);
    default:
      throw new Error(`unknown tool: ${name}`);
  }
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
          protocolVersion: PROTOCOL_VERSION,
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
        const text = await dispatchTool(name, args);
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
