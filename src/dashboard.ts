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
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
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
export function buildHtml(rows: DashboardRow[], store: Store): string {
  const survival = store.survival();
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
          </tr>
        </thead>
        <tbody>
          ${tableRows || '<tr><td colspan="11" class="empty">no tokens audited yet — run <code>liqproof scan</code></td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="table-note">
      <strong>impersonates</strong> names the canonical token a mint is wearing the name of, and is blank for
      every row that accuses nobody. Two tokens can share a ticker; only one of them names the real project.
      <strong>price impact</strong> is the ratio the quote API reported for the route, recorded exactly as
      reported. <code>1.000 (the field's maximum)</code> is the largest value the field can carry; LIQPROOF
      never reads it as a verdict - every depth figure in this table is read from the chain.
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
    html: buildHtml(rows, store),
    csv: buildCsv(rows),
  };
}
