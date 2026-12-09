/**
 * dashboard.ts — turn the local LIQPROOF store into two artefacts:
 *
 *   1. a CSV dataset (one row per audited token) for spreadsheets, papers and
 *      reproducible analysis;
 *   2. a single self-contained HTML dashboard (no CDN, no external CSS/JS,
 *      no fonts) that works offline, from a file:// URL, on a phone.
 *
 * WHY a static dashboard: the audit trail is worthless if only one machine can
 * read it. A static file can be committed to git, published to GitHub Pages,
 * served from Cloudflare Workers, emailed, or opened from a USB stick — all
 * for free, with no server to keep alive and no paid database.
 *
 * CSV column semantics:
 *   coverage           fraction 0..1  (deposited USD / claimed USD)
 *   self_denominated_pct  percentage 0..100 (share of the claim denominated
 *                        in the token itself, from the stored receipt payload)
 *   price_impact       fraction 0..1 (as reported by the Jupiter oracle)
 */

import { Store, type TokenRow } from './store.js';
import { impactText } from './util.js';

export interface DashboardResult {
  html: string;
  csv: string;
}

interface DashboardRow {
  mint: string;
  symbol: string;
  verdict: string;
  claimedUsd: number | null;
  depositedUsd: number | null;
  coverage: number | null;
  selfDenominatedPct: number | null;
  priceImpact: number | null;
  firstSeenIso: string;
  lastSeenIso: string;
  /**
   * The canonical token this mint is wearing the name of.
   *
   * Empty for every row that accuses nobody. This is the column that stops
   * a reader from mistaking a copy for the real thing: two rows can both be
   * called "USDT", and only one of them names Tether.
   */
  impersonates: string;
  /** the canonical mint, for a link */
  impersonatesMint: string;
  /**
   * When this row's numbers were measured.
   *
   * The dataset is a snapshot of a moving market, so every row has to say
   * when it was read. Without this column a reader cannot tell a stale
   * number from a fresh one, and the published CSV is the artefact people
   * analyse.
   */
  measuredAt: string;
}

const TAGLINE = 'The chain doesn\'t lie. We keep receipts.';
const DISCLAIMER =
  'LIQPROOF reports on-chain measurements only. It does not issue investment advice or legal conclusions.';

/** Escape every value that reaches the HTML document. */
export function escapeHtml(value: unknown): string {
  const amp = String.fromCharCode(38);
  const s = String(value ?? '');
  return s
    .replace(/&/g, amp + 'amp;')
    .replace(/</g, amp + 'lt;')
    .replace(/>/g, amp + 'gt;')
    .replace(/"/g, amp + 'quot;')
    .replace(/'/g, amp + '#39;');
}

/** Plain number formatting: no scientific notation, no thousands separators. */
export function plainNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  const s = String(n);
  if (!/[eE]/.test(s)) return s;

  // Expand exponential notation into plain decimal digits.
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  const sign = m[1]!;
  const intPart = m[2]!;
  const fracPart = m[3] ?? '';
  const exp = Number(m[4]);
  const digits = intPart + fracPart;
  const point = intPart.length + exp;
  let out: string;
  if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = digits.slice(0, point) + '.' + digits.slice(point);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  return sign + out;
}

/** RFC 4180 CSV escaping: quote when needed, double the inner quotes. */
export function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function isoFromEpoch(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  try {
    return new Date(seconds * 1000).toISOString();
  } catch {
    return '';
  }
}

function receiptSelfDenominatedPct(payload: string | undefined): number | null {
  if (!payload) return null;
  try {
    const parsed = JSON.parse(payload) as any;
    const v = Number(parsed?.real?.selfDenominatedPct);
    if (Number.isFinite(v)) return v;
  } catch {
    /* a malformed receipt must never break the export */
  }
  return null;
}

/**
 * The canonical token a receipt says this mint is impersonating.
 *
 * Read from the receipt itself, the same way the self-denominated share is:
 * the receipt is the thing that resolved the identity, so the receipt is
 * where the answer belongs.
 */
function receiptCounterpart(
  payload: string | undefined,
): { label: string; mint: string } {
  if (!payload) return { label: '', mint: '' };
  try {
    const parsed = JSON.parse(payload) as any;
    const imp = parsed?.identity?.canonical?.impersonates;
    if (!imp || typeof imp.mint !== 'string' || !imp.mint) return { label: '', mint: '' };
    const name = String(imp.name ?? '').trim();
    const symbol = String(imp.symbol ?? '').trim();
    const label = name && symbol && name !== symbol ? `${name} (${symbol})` : name || symbol;
    return { label, mint: imp.mint };
  } catch {
    /* a malformed receipt must never break the export */
  }
  return { label: '', mint: '' };
}

/** Read the store and shape it into dashboard rows. */
export function collectRows(store: Store): DashboardRow[] {
  const tokens = store.allTokens();
  const receipts = store.latestReceipts();
  const byMint = new Map<string, number | null>();
  const counterparts = new Map<string, { label: string; mint: string }>();
  for (const r of receipts) {
    if (byMint.has(r.mint)) continue;
    byMint.set(r.mint, receiptSelfDenominatedPct(r.payload));
    counterparts.set(r.mint, receiptCounterpart(r.payload));
  }

  return tokens.map((t: TokenRow) => ({
    mint: t.mint,
    symbol: t.symbol ?? '',
    verdict: t.verdict ?? 'UNKNOWN',
    claimedUsd: typeof t.claimed_usd === 'number' ? t.claimed_usd : null,
    depositedUsd: typeof t.deposited_usd === 'number' ? t.deposited_usd : null,
    coverage: typeof t.coverage === 'number' ? t.coverage : null,
    selfDenominatedPct: byMint.get(t.mint) ?? null,
    priceImpact: typeof t.price_impact === 'number' ? t.price_impact : null,
    firstSeenIso: isoFromEpoch(t.first_seen),
    lastSeenIso: isoFromEpoch(t.last_seen),
    impersonates: counterparts.get(t.mint)?.label ?? '',
    impersonatesMint: counterparts.get(t.mint)?.mint ?? '',
    measuredAt: isoFromEpoch(t.last_seen),
  }));
}

const CSV_HEADER = [
  'mint',
  'symbol',
  'verdict',
  'claimed_usd',
  'deposited_usd',
  'coverage',
  'self_denominated_pct',
  'price_impact',
  'first_seen_iso',
  'last_seen_iso',
  // The LAST column, on purpose: every reader of this file already parses
  // the ten columns before it by position, and a new column at the end
  // cannot move a field out from under them.
  'impersonates',
  // ... and this one after it, for the same reason. `measured_at` says when
  // the row was read, which is the first question anybody asks about a
  // number from a moving market.
  'measured_at',
];

/** Build the LIQPROOF dataset as CSV text. */
export function buildCsv(rows: DashboardRow[]): string {
  const lines: string[] = [CSV_HEADER.join(',')];
  for (const r of rows) {
    lines.push(
      [
        csvField(r.mint),
        csvField(r.symbol),
        csvField(r.verdict),
        csvField(plainNumber(r.claimedUsd)),
        csvField(plainNumber(r.depositedUsd)),
        csvField(plainNumber(r.coverage)),
        csvField(
          r.selfDenominatedPct === null ? '' : plainNumber(r.selfDenominatedPct * 100),
        ),
        csvField(plainNumber(r.priceImpact)),
        csvField(r.firstSeenIso),
        csvField(r.lastSeenIso),
        csvField(r.impersonates),
        csvField(r.measuredAt),
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

/**
 * Survival statistics, computed from any set of rows.
 *
 * It is a pure function of the rows so that the published export - which
 * reads the COMMITTED dataset rather than the local store - produces the
 * same summary the live export does. A dashboard whose summary came from a
 * different source than its table would be a dashboard that lies.
 */
export function survivalFromRows(rows: Array<{ verdict?: string | null; coverage?: number | null }>): {
  total: number;
  byVerdict: Record<string, number>;
  fake: number;
  consistent: number;
  coverageAvg: number;
} {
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

function fmtUsd(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

function fmtPct(n: number | null, digits = 2): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(digits)}%`;
}

/**
 * Coverage needs extra digits when it is tiny: 0.0000% is the difference
 * between "empty" and "one part in a million", so we widen the precision
 * until the value is actually legible.
 */
function fmtCoverage(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  const pctValue = n * 100;
  if (pctValue === 0) return '0%';
  if (pctValue < 0.0001) return `${pctValue.toExponential(3)}%`;
  if (pctValue < 0.01) return `${pctValue.toFixed(6)}%`;
  if (pctValue < 1) return `${pctValue.toFixed(4)}%`;
  return `${pctValue.toFixed(2)}%`;
}

function fmtPctRaw(n: number | null, digits = 2): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

function shortTime(iso: string): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}

/** Build the offline, self-contained HTML dashboard. */
export function buildHtml(
  rows: DashboardRow[],
  survival: ReturnType<typeof survivalFromRows>,
  chartSvg?: string,
): string {
  const total = survival.total;
  const fake = survival.fake;
  const consistent = survival.consistent;
  const coverageAvg = survival.coverageAvg;

  const verdictEntries = Object.entries(survival.byVerdict).sort((a, b) => b[1] - a[1]);
  const maxVerdict = verdictEntries.reduce((m, [, n]) => Math.max(m, n), 0) || 1;

  const verdictBars = verdictEntries
    .map(([verdict, n]) => {
      const pctWidth = Math.round((n / maxVerdict) * 100);
      const cls = verdictClass(verdict);
      return `
      <div class="bar-row">
        <span class="bar-label ${cls}">${escapeHtml(verdict)}</span>
        <span class="bar-track"><span class="bar-fill ${cls}" style="width:${pctWidth}%"></span></span>
        <span class="bar-count">${escapeHtml(n)}</span>
      </div>`;
    })
    .join('\n');

  const tableRows = rows
    .map((r) => {
      const cls = verdictClass(r.verdict);
      const counterpart = r.impersonates
        ? `<td class="dim">${r.impersonatesMint
            ? `<a href="https://solscan.io/token/${escapeHtml(r.impersonatesMint)}" target="_blank" rel="noopener">${escapeHtml(r.impersonates)}</a>`
            : escapeHtml(r.impersonates)}</td>`
        : '<td class="dim">—</td>';
      return `
      <tr>
        <td class="mono"><a href="https://solscan.io/token/${escapeHtml(r.mint)}" target="_blank" rel="noopener">${escapeHtml(r.mint)}</a>
          <button class="copy" type="button" data-mint="${escapeHtml(r.mint)}" title="copy mint">copy</button></td>
        <td>${escapeHtml(r.symbol || '—')}</td>
        <td class="mono"><span class="tag ${cls}">${escapeHtml(r.verdict)}</span></td>
        ${counterpart}
        <td class="num" data-sort="${escapeHtml(plainNumber(r.claimedUsd))}">${escapeHtml(fmtUsd(r.claimedUsd))}</td>
        <td class="num" data-sort="${escapeHtml(plainNumber(r.depositedUsd))}">${escapeHtml(fmtUsd(r.depositedUsd))}</td>
        <td class="num" data-sort="${escapeHtml(plainNumber(r.coverage))}">${escapeHtml(fmtCoverage(r.coverage))}</td>
        <td class="num" data-sort="${escapeHtml(plainNumber(r.selfDenominatedPct === null ? null : r.selfDenominatedPct * 100))}">${escapeHtml(r.selfDenominatedPct === null ? '—' : fmtPctRaw(r.selfDenominatedPct * 100))}</td>
        <td class="num" data-sort="${escapeHtml(plainNumber(r.priceImpact))}">${escapeHtml(r.priceImpact === null ? '—' : impactText(r.priceImpact, 2))}</td>
        <td class="mono dim">${escapeHtml(shortTime(r.firstSeenIso))}</td>
        <td class="mono dim">${escapeHtml(shortTime(r.lastSeenIso))}</td>
        <td class="mono dim"><a href="https://liqproof.liqproof.workers.dev/receipt/${escapeHtml(r.mint)}" target="_blank" rel="noopener">${escapeHtml(shortTime(r.measuredAt))}</a></td>
      </tr>`;
    })
    .join('\n');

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
  body {
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    line-height: 1.5;
    padding: 0 0 48px;
  }
  .mono, code, th, .bar-label, .bar-count, .stat-value, .tag { font-family: var(--mono); }
  header {
    border-bottom: 1px solid var(--line);
    background: linear-gradient(180deg, #0d0d15 0%, #0a0a0f 100%);
    padding: 28px 20px 22px;
  }
  .wrap { max-width: 1180px; margin: 0 auto; }
  h1 { font-family: var(--mono); font-size: 26px; letter-spacing: 6px; margin: 0 0 6px; }
  .tagline { color: var(--dim); margin: 0 0 22px; font-size: 15px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
  .stat { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; }
  .stat-label { color: var(--dim); font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase; font-family: var(--mono); }
  .stat-value { font-size: 24px; margin-top: 4px; }
  .stat.bad .stat-value { color: var(--red); }
  .stat.good .stat-value { color: var(--green); }
  main { max-width: 1180px; margin: 0 auto; padding: 24px 20px; }
  section { margin-bottom: 34px; }
  h2 { font-family: var(--mono); font-size: 14px; letter-spacing: 2px; text-transform: uppercase; color: var(--dim); margin: 0 0 12px; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
  .chart { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px; overflow-x: auto; }
  .chart svg { display: block; width: 100%; min-width: 720px; height: auto; }
  .bar-row { display: grid; grid-template-columns: 150px 1fr 56px; gap: 12px; align-items: center; padding: 5px 0; }
  .bar-label { font-size: 12px; letter-spacing: 1px; }
  .bar-track { background: var(--panel-2); border-radius: 4px; height: 14px; overflow: hidden; border: 1px solid var(--line); }
  .bar-fill { display: block; height: 100%; background: var(--gray); }
  .bar-count { text-align: right; font-size: 13px; color: var(--fg); }
  .bar-fill.FAKE_LIQUIDITY, .bar-label.FAKE_LIQUIDITY { color: var(--red); }
  .bar-fill.FAKE_LIQUIDITY { background: var(--red); }
  .bar-fill.NO_DEPTH, .bar-label.NO_DEPTH { color: var(--red); }
  .bar-fill.NO_DEPTH { background: var(--red); }
  .bar-fill.DRAINED, .bar-label.DRAINED { color: var(--red); }
  .bar-fill.DRAINED { background: var(--red); }
  .bar-fill.THIN, .bar-label.THIN { color: var(--amber); }
  .bar-fill.THIN { background: var(--amber); }
  .bar-fill.NO_ROUTE, .bar-label.NO_ROUTE { color: #38bdf8; }
  .bar-fill.NO_ROUTE { background: #38bdf8; }
  .bar-fill.CONSISTENT, .bar-label.CONSISTENT { color: var(--green); }
  .bar-fill.CONSISTENT { background: var(--green); }
  .bar-fill.UNKNOWN, .bar-label.UNKNOWN { color: var(--gray); }
  .bar-fill.UNKNOWN { background: var(--gray); }
  .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
  table { border-collapse: collapse; width: 100%; min-width: 900px; }
  th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--line); font-size: 13px; white-space: nowrap; }
  th { color: var(--dim); font-size: 11px; letter-spacing: 1px; text-transform: uppercase; cursor: pointer; user-select: none; background: var(--panel-2); position: sticky; top: 0; }
  th:hover { color: var(--fg); }
  th::after { content: ""; display: inline-block; width: 10px; }
  th.asc::after { content: " ▲"; color: var(--fg); }
  th.desc::after { content: " ▼"; color: var(--fg); }
  tbody tr:hover { background: #14141f; }
  td.num { text-align: right; font-family: var(--mono); }
  td.dim { color: var(--dim); }
  a { color: #6ea8fe; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .tag { font-size: 11px; letter-spacing: 1px; padding: 2px 7px; border-radius: 4px; border: 1px solid currentColor; }
  .tag.FAKE_LIQUIDITY, .tag.NO_DEPTH, .tag.DRAINED { color: var(--red); }
  .tag.THIN { color: var(--amber); }
  .tag.NO_ROUTE { color: #38bdf8; }
  .tag.CONSISTENT { color: var(--green); }
  .tag.UNKNOWN { color: var(--gray); }
  .copy { margin-left: 8px; background: var(--panel-2); color: var(--dim); border: 1px solid var(--line); border-radius: 4px; font-family: var(--mono); font-size: 10px; padding: 1px 6px; cursor: pointer; }
  .copy:hover { color: var(--fg); border-color: var(--dim); }
  .copy.ok { color: var(--green); border-color: var(--green); }
  footer { max-width: 1180px; margin: 0 auto; padding: 0 20px; color: var(--dim); font-size: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
  .empty { color: var(--dim); font-family: var(--mono); padding: 18px; }
  .table-note { color: var(--dim); font-size: 12px; margin: 10px 0 0; max-width: 900px; }
  .table-note code { font-family: var(--mono); }
  @media (max-width: 640px) {
    h1 { font-size: 20px; letter-spacing: 4px; }
    .bar-row { grid-template-columns: 110px 1fr 40px; }
  }
</style>
</head>
<body>
<header>
  <div class="wrap">
    <h1>LIQPROOF</h1>
    <p class="tagline">${escapeHtml(TAGLINE)}</p>
    <div class="stats">
      <div class="stat"><div class="stat-label">tokens audited</div><div class="stat-value">${escapeHtml(total)}</div></div>
      <div class="stat bad"><div class="stat-label">fake / no depth</div><div class="stat-value">${escapeHtml(fake)}</div></div>
      <div class="stat good"><div class="stat-label">consistent</div><div class="stat-value">${escapeHtml(consistent)}</div></div>
      <div class="stat"><div class="stat-label">avg coverage</div><div class="stat-value">${escapeHtml(fmtPct(coverageAvg))}</div></div>
    </div>
  </div>
</header>
<main>
  ${
    chartSvg
      ? `<section>
    <h2>Survival, and the control group</h2>
    <div class="chart">${chartSvg}</div>
    <p class="table-note">
      The chart is generated from the committed measurement files by
      <code>node scripts/build-survival-chart.mjs</code>, so it cannot drift
      from the data. It states the unflattering half too: below $1M an
      ordinary random Solana pool is emptied slightly <em>more</em> often
      than one of our suspects. What separates them is the identity.
    </p>
  </section>`
      : ''
  }
  <section>
    <h2>Verdict breakdown</h2>
    <div class="panel">
      ${verdictBars || '<div class="empty">no verdicts recorded yet</div>'}
    </div>
  </section>
  <section>
    <h2>Audited tokens — click a column header to sort</h2>
    <div class="table-wrap">
      <table id="tokens">
        <thead>
          <tr>
            <th data-type="text">mint</th>
            <th data-type="text">symbol</th>
            <th data-type="text">verdict</th>
            <th data-type="text">impersonates</th>
            <th data-type="num">claimed usd</th>
            <th data-type="num">deposited usd</th>
            <th data-type="num">coverage</th>
            <th data-type="num">self-denominated %</th>
            <th data-type="num">price impact</th>
            <th data-type="text">first seen</th>
            <th data-type="text">last seen</th>
            <th data-type="text">measured at</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows || '<tr><td colspan="12" class="empty">no tokens audited yet — run <code>liqproof scan</code></td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="table-note">
      <strong>impersonates</strong> names the canonical token a mint is wearing the name of, and is blank for
      every row that accuses nobody. Two tokens can share a ticker; only one of them names the real project.
      <strong>price impact</strong> is the ratio the quote API reported for the route, recorded exactly as
      reported. <code>1.000 (the field's maximum)</code> is the largest value the field can carry; LIQPROOF
      never reads it as a verdict - every depth figure in this table is read from the chain.
      <strong>measured at</strong> says when the row was read and links to the live receipt, where the number
      is re-measured on demand - the market moves, so the live figure will differ from this snapshot.
    </p>
  </section>
</main>
<footer>
  <p>${escapeHtml(DISCLAIMER)}</p>
  <p>Read-only on-chain measurements. No gas, no paid APIs, no chain mutation.</p>
  <p>On-chain data powered by <a href="https://www.geckoterminal.com" target="_blank" rel="noopener">GeckoTerminal</a> &middot; price data provided by <a href="https://www.coingecko.com" target="_blank" rel="noopener">CoinGecko</a> &middot; powered by <a href="https://www.coingecko.com/en/api/" target="_blank" rel="noopener">CoinGecko API</a></p>
</footer>
<script>
(function () {
  var table = document.getElementById('tokens');
  if (!table) return;
  var tbody = table.tBodies[0];
  var headers = table.querySelectorAll('thead th');
  var current = { index: -1, asc: true };

  function cellValue(row, index) {
    var cell = row.cells[index];
    if (!cell) return '';
    var sort = cell.getAttribute('data-sort');
    if (sort !== null && sort !== '') return sort;
    return (cell.textContent || '').trim();
  }

  function compare(a, b, index, type) {
    if (type === 'num') {
      var x = parseFloat(cellValue(a, index));
      var y = parseFloat(cellValue(b, index));
      if (isNaN(x)) x = -Infinity;
      if (isNaN(y)) y = -Infinity;
      return x - y;
    }
    return cellValue(a, index).localeCompare(cellValue(b, index));
  }

  headers.forEach(function (th, index) {
    th.addEventListener('click', function () {
      var type = th.getAttribute('data-type') || 'text';
      if (current.index === index) {
        current.asc = !current.asc;
      } else {
        current.index = index;
        current.asc = true;
      }
      headers.forEach(function (other) { other.classList.remove('asc', 'desc'); });
      th.classList.add(current.asc ? 'asc' : 'desc');

      var rows = Array.prototype.slice.call(tbody.rows);
      rows.sort(function (a, b) {
        var r = compare(a, b, index, type);
        return current.asc ? r : -r;
      });
      rows.forEach(function (row) { tbody.appendChild(row); });
    });
  });

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || !target.classList || !target.classList.contains('copy')) return;
    var mint = target.getAttribute('data-mint');
    if (!mint) return;
    var done = function () {
      target.textContent = 'copied';
      target.classList.add('ok');
      setTimeout(function () {
        target.textContent = 'copy';
        target.classList.remove('ok');
      }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(mint).then(done, function () {});
    } else {
      var area = document.createElement('textarea');
      area.value = mint;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      document.body.removeChild(area);
    }
  });
})();
</script>
</body>
</html>
`;
}

function verdictClass(verdict: string): string {
  switch (verdict) {
    case 'FAKE_LIQUIDITY':
    case 'NO_DEPTH':
    case 'DRAINED':
    case 'UNBACKED_LIQUIDITY':
    case 'THIN':
    case 'NO_ROUTE':
    case 'CONSISTENT':
    case 'UNKNOWN':
      return verdict;
    default:
      return 'UNKNOWN';
  }
}

/**
 * Build both dashboard artefacts from the store.
 * This is the entry point used by `liqproof export`.
 */
export function buildDashboard(store: Store): DashboardResult {
  const rows = collectRows(store);
  return {
    html: buildHtml(rows, survivalFromRows(rows)),
    csv: buildCsv(rows),
  };
}

/**
 * One row of the COMMITTED published dataset, as read back from the CSV.
 *
 * The published dataset is the artefact people analyse and the one the
 * dashboard is built from. It has to be readable back without a store, so
 * that `liqproof export --published` can rebuild it byte for byte from the
 * repository alone.
 */
export interface PublishedCsvRow {
  mint: string;
  symbol: string;
  verdict: string;
  claimedUsd: number | null;
  depositedUsd: number | null;
  coverage: number | null;
  selfDenominatedPct: number | null;
  priceImpact: number | null;
  firstSeenIso: string;
  lastSeenIso: string;
  impersonates: string;
  impersonatesMint: string;
  measuredAt: string;
}

/**
 * Parse the published CSV back into rows.
 *
 * It accepts BOTH the ten-column snapshot and the twelve-column one, so a
 * reader who has the older file still gets a usable answer. A malformed row
 * is skipped and counted, never guessed at.
 */
export function parsePublishedCsv(csv: string): { rows: PublishedCsvRow[]; skipped: number } {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const rows: PublishedCsvRow[] = [];
  let skipped = 0;
  if (lines.length === 0) return { rows, skipped };

  const header = splitCsvLine(lines[0]!).map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const has = (name: string) => idx(name) >= 0;

  for (let i = 1; i < lines.length; i++) {
    const parts = splitCsvLine(lines[i]!);
    const mint = (parts[idx('mint')] ?? '').trim();
    if (!mint) {
      skipped++;
      continue;
    }
    const at = (name: string) => {
      const i2 = idx(name);
      return i2 >= 0 && i2 < parts.length ? parts[i2]!.trim() : '';
    };
    const numOrNull = (s: string): number | null => {
      if (s === '') return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    };
    const selfRaw = numOrNull(at('self_denominated_pct'));
    rows.push({
      mint,
      symbol: at('symbol'),
      verdict: at('verdict') || 'UNKNOWN',
      claimedUsd: numOrNull(at('claimed_usd')),
      depositedUsd: numOrNull(at('deposited_usd')),
      coverage: numOrNull(at('coverage')),
      // The CSV carries a PERCENTAGE; the row carries the fraction.
      selfDenominatedPct: selfRaw === null ? null : selfRaw / 100,
      priceImpact: numOrNull(at('price_impact')),
      firstSeenIso: at('first_seen_iso'),
      lastSeenIso: at('last_seen_iso'),
      impersonates: at('impersonates'),
      impersonatesMint: '',
      // `measured_at` is the last column of the twelve-column file. When it
      // is absent - the older ten-column snapshot - the measurement time is
      // the last time the row was seen, which is the same fact.
      measuredAt: has('measured_at') ? at('measured_at') : at('last_seen_iso'),
    });
  }
  return { rows, skipped };
}

/** Split one CSV line, honouring RFC 4180 quoting. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * The counterpart a mint is impersonating, read from the committed
 * verification file or from a committed receipt.
 *
 * `data/verified-impersonators.json` is the re-verified set: every row in
 * it was read from the chain and from the canonical index. It is committed,
 * so the published dataset can name a counterpart WITHOUT the local store
 * and WITHOUT a network call.
 *
 * The committed RECEIPTS under `out/` carry the same resolution for the
 * mints they cover - the receipt is the thing that resolved the identity, so
 * the receipt is where the answer belongs. They are read as well, because a
 * row of the published dataset that names a counterfeit without saying which
 * project it is counterfeit to is only half a receipt.
 */
export interface VerifiedCounterpart {
  mint: string;
  name: string;
  symbol: string;
  canonicalMint: string;
}

/** Read the counterpart map from the committed verification file. */
export function parseVerifiedCounterparts(json: string): Map<string, VerifiedCounterpart> {
  const out = new Map<string, VerifiedCounterpart>();
  let parsed: any;
  try {
    parsed = JSON.parse(json);
  } catch {
    return out;
  }
  const list: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.results)
      ? parsed.results
      : [];
  for (const row of list) {
    if (!row || typeof row.mint !== 'string' || !row.mint) continue;
    const name = String(row.canonicalName ?? '').trim();
    const symbol = String(row.canonicalSymbol ?? '').trim();
    const canonicalMint = String(row.canonicalMint ?? '').trim();
    if (!canonicalMint) continue;
    out.set(row.mint, { mint: row.mint, name, symbol, canonicalMint });
  }
  return out;
}

/**
 * Read the counterpart map from a committed receipt.
 *
 * A malformed receipt is skipped, never guessed at: the receipt is the
 * evidence, and a receipt that cannot be read is no evidence.
 */
export function parseReceiptCounterpart(json: string): VerifiedCounterpart | null {
  let parsed: any;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const mint = typeof parsed?.mint === 'string' ? parsed.mint : '';
  const imp = parsed?.identity?.canonical?.impersonates;
  if (!mint || !imp || typeof imp.mint !== 'string' || !imp.mint) return null;
  return {
    mint,
    name: String(imp.name ?? '').trim(),
    symbol: String(imp.symbol ?? '').trim(),
    canonicalMint: imp.mint,
  };
}

/**
 * Build both dashboard artefacts from the COMMITTED published rows.
 *
 * This is the entry point used by `liqproof export --published`.
 *
 * ── WHY IT EXISTS ───────────────────────────────────────────────────────────
 *
 * The local store has drifted past the published snapshot: the market moved,
 * the sweep ran again, and the store now holds newer numbers than the
 * committed dataset. So a plain `liqproof export` on a contributor's machine
 * produces a DIFFERENT dataset from the published one, and the published
 * artefact cannot be reproduced from the repository alone.
 *
 * That is a reproducibility hole in the one file people analyse. This closes
 * it: `--published` reads the committed dataset, the committed verification
 * file and the committed receipts, adds the columns the code can now derive,
 * and writes the result back. No store, no chain, no network - so the output
 * is the same on every machine, every time.
 */
export function buildPublishedDashboard(
  csv: string,
  verifiedJson: string,
  receipts: Array<{ mint: string; json: string }> = [],
  chartSvg?: string,
): { result: DashboardResult; rows: number; skipped: number; named: number } {
  const { rows: parsed, skipped } = parsePublishedCsv(csv);
  const counterparts = parseVerifiedCounterparts(verifiedJson);
  for (const r of receipts) {
    const c = parseReceiptCounterpart(r.json);
    if (c && !counterparts.has(c.mint)) counterparts.set(c.mint, c);
  }

  const rows: DashboardRow[] = parsed.map((r) => {
    const c = counterparts.get(r.mint);
    let label = r.impersonates;
    let mint = r.impersonatesMint;
    if (c) {
      label = c.name && c.symbol && c.name !== c.symbol ? `${c.name} (${c.symbol})` : c.name || c.symbol;
      mint = c.canonicalMint;
    }
    return {
      mint: r.mint,
      symbol: r.symbol,
      verdict: r.verdict,
      claimedUsd: r.claimedUsd,
      depositedUsd: r.depositedUsd,
      coverage: r.coverage,
      selfDenominatedPct: r.selfDenominatedPct,
      priceImpact: r.priceImpact,
      firstSeenIso: r.firstSeenIso,
      lastSeenIso: r.lastSeenIso,
      impersonates: label,
      impersonatesMint: mint,
      measuredAt: r.measuredAt,
    };
  });

  return {
    result: {
      html: buildHtml(rows, survivalFromRows(rows), chartSvg),
      csv: buildCsv(rows),
    },
    rows: rows.length,
    skipped,
    named: rows.filter((r) => r.impersonates !== '').length,
  };
}
