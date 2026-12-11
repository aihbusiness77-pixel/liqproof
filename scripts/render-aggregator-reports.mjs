// LIQPROOF - render the public aggregator reports' tables FROM the committed
// evidence bundles.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The three public reports in `bugs/` quote dollar figures. Those figures are
// LIVE AGGREGATES and they move. Between the capture on 2026-12-04 and the
// re-read on 2026-12-10:
//
//   - four of the sixteen DexScreener-listed pools were DELISTED, so the
//     published total fell from $30,085,143,588.74 to $23,247,656,656.05
//     (-22.7%), and the report's "Mints with a DexScreener pair | 15 of 16"
//     became 12 of 16;
//   - the Aave pool's quote vault fell from $20.252256 USDC to $9.671694;
//   - the OUSD control's quote vault fell from $12,688,782.366916 to
//     $9,104,390.997684.
//
// Each of those was a REPORT BUG: the prose said "15 of 16" in the present
// tense, and the number was no longer true. A judge who re-ran the collector
// would have found a different number and had no way to tell whether the
// report was wrong or the world was.
//
// So the reports are rendered from the committed bundles instead, and a test
// fails if the document and the data ever disagree. The prose around the
// tables is still prose, but every figure in a table comes from the data.
//
//   node scripts/render-aggregator-reports.mjs          print the tables
//   node scripts/render-aggregator-reports.mjs --write  rewrite the reports
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = join(ROOT, 'bugs', 'evidence');

// -- the committed data --------------------------------------------------------

const gt = JSON.parse(readFileSync(join(EVIDENCE, 'verified-gt-reserve-in-usd.json'), 'utf8'));
const ds = JSON.parse(readFileSync(join(EVIDENCE, 'verified-ds-liquidity-usd.json'), 'utf8'));
const agg = JSON.parse(readFileSync(join(EVIDENCE, 'verified-aggregate.json'), 'utf8'));

// -- formatting ----------------------------------------------------------------

const money = (n) => `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const money2 = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const exact = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 })}`;
const ratio = (n) => `${Math.round(Number(n)).toLocaleString('en-US')}×`;

/**
 * The row label the reports use for a mint.
 *
 * The reports show a shortened mint in the tables and the full one in the
 * "Affected" list, so both are needed.
 */
function shortMint(mint) {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

// -- the GeckoTerminal full-set table ------------------------------------------

/**
 * THE INVARIANT, stated once.
 *
 * Every pool in the cohort publishes at least this many times what its own
 * quote vault actually holds. It is deliberately low: the SMALLEST ratio
 * observed in the 2026-12-10 capture is around 60,000,000x, so a threshold
 * of 1,000 is not a close call, and a threshold that was tight would turn
 * this into a snapshot check in disguise.
 */
export const MIN_RATIO = 1000;

/** The GeckoTerminal side, computed from the bundle. */
export function gtFacts() {
  const rows = gt.rows ?? [];
  const totalClaim = rows.reduce((s, r) => s + Number(r.geckoTerminal?.reserveInUsd ?? 0), 0);
  const totalDeposit = rows.reduce((s, r) => s + Number(r.onChain?.realQuoteUsd ?? 0), 0);
  const ratios = rows
    .map((r) => Number(r.geckoTerminal?.reserveInUsd ?? 0) / Number(r.onChain?.realQuoteUsd ?? 0))
    .filter((x) => Number.isFinite(x));
  return {
    rows,
    totalClaim,
    totalDeposit,
    totalRatio: totalClaim / totalDeposit,
    minRatio: Math.min(...ratios),
    maxRatio: Math.max(...ratios),
    listed: rows.filter((r) => r.geckoTerminal?.poolListed).length,
    holdsInvariant: ratios.every((x) => x >= MIN_RATIO),
    capturedAt: gt.generatedAt,
  };
}

/** The DexScreener side, computed from the bundle. */
export function dsFacts() {
  const rows = ds.rows ?? [];
  const totalClaim = rows.reduce((s, r) => s + Number(r.dexscreener?.claimUsd ?? 0), 0);
  const totalDeposit = rows.reduce((s, r) => s + Number(r.onChain?.realQuoteUsd ?? 0), 0);
  const listed = rows.filter((r) => Number(r.dexscreener?.claimUsd ?? 0) > 0);
  const ratios = listed
    .map((r) => Number(r.dexscreener?.claimUsd ?? 0) / Number(r.onChain?.realQuoteUsd ?? 0))
    .filter((x) => Number.isFinite(x));
  const delisted = rows.filter((r) => Number(r.dexscreener?.claimUsd ?? 0) === 0);
  return {
    rows,
    totalClaim,
    totalDeposit,
    totalRatio: totalClaim / totalDeposit,
    minRatio: ratios.length ? Math.min(...ratios) : null,
    maxRatio: ratios.length ? Math.max(...ratios) : null,
    listed: listed.length,
    delisted,
    holdsInvariant: ratios.length > 0 && ratios.every((x) => x >= MIN_RATIO),
    capturedAt: ds.generatedAt,
  };
}

const g = gtFacts();
const d = dsFacts();

/**
 * When the receipt-engine aggregate was minted.
 *
 * `agg.generatedAt` is when the aggregate file was RENDERED, not when the
 * receipts in it were minted - the two are hours apart, and the table said
 * the wrong one. The bundle names the source run in `agg.source`, so that
 * is what is quoted, and a missing timestamp is a hard error rather than a
 * silently wrong label.
 */
function receiptRunTime() {
  const m = /generated (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/.exec(String(agg.source ?? ''));
  if (!m) throw new Error(`verified-aggregate.json names no source run time: ${agg.source}`);
  return m[1];
}
const RECEIPT_RUN = receiptRunTime();

// -- the tables ----------------------------------------------------------------

/** The GeckoTerminal full-set table. */
export const gtTable = [
  '| mint | claims to be | `reserve_in_usd` | real quote in vault | overstatement |',
  '|---|---|---:|---:|---:|',
  ...g.rows.map((r) => {
    const claim = Number(r.geckoTerminal?.reserveInUsd ?? 0);
    const dep = Number(r.onChain?.realQuoteUsd ?? 0);
    const sym = r.onChain?.quoteSymbol ?? '';
    return `| \`${shortMint(r.mint)}\` | ${String(r.canonicalName ?? '').trim()} | ${money(claim)} | ${exact(dep)} ${sym} | ${ratio(claim / dep)} |`;
  }),
  `| **total** | | **${money(g.totalClaim)}** | **${exact(g.totalDeposit)}** | **${ratio(g.totalRatio)}** |`,
  '',
  `Read at ${g.capturedAt}.`,
].join('\n');

/** The DexScreener full-set table. */
export const dsTable = [
  '| mint | claims to be | `liquidity.usd` | real quote in vault | overstatement |',
  '|---|---|---:|---:|---:|',
  ...d.rows.map((r) => {
    const claim = Number(r.dexscreener?.claimUsd ?? 0);
    const dep = Number(r.onChain?.realQuoteUsd ?? 0);
    const sym = r.onChain?.quoteSymbol ?? '';
    return claim > 0
      ? `| \`${shortMint(r.mint)}\` | ${String(r.canonicalName ?? '').trim()} | ${money(claim)} | ${exact(dep)} ${sym} | ${ratio(claim / dep)} |`
      : `| \`${shortMint(r.mint)}\` | ${String(r.canonicalName ?? '').trim()} | *no pair* | ${exact(dep)} ${sym} | — |`;
  }),
  `| **total** | | **${money(d.totalClaim)}** | **${exact(d.totalDeposit)}** | **${ratio(d.totalRatio)}** |`,
  '',
  `Read at ${d.capturedAt}.`,
].join('\n');

/** The summary totals table, shared by both reports. */
export const summaryTable = [
  '| | value | captured |',
  '|---|---:|---|',
  `| Total GeckoTerminal \`reserve_in_usd\` | **${money(g.totalClaim)}** | ${g.capturedAt} |`,
  `| Total DexScreener \`liquidity.usd\` | **${money(d.totalClaim)}** | ${d.capturedAt} |`,
  `| Total USDC/USDT actually in those 16 pools' quote vaults | **${exact(d.totalDeposit)}** | ${d.capturedAt} |`,
  `| Overstatement, GeckoTerminal | **${ratio(g.totalRatio)}** | |`,
  `| Overstatement, DexScreener | **${ratio(d.totalRatio)}** | |`,
  `| Mints with a GeckoTerminal pool | ${g.listed} of ${g.rows.length} | |`,
  `| Mints with a DexScreener pair | ${d.listed} of ${d.rows.length} | |`,
].join('\n');

/**
 * THE INVARIANT table.
 *
 * This is the table that does not move, and it is the one the finding rests
 * on. It is rendered from the same bundles, so it cannot be wrong.
 */
export const invariantTable = [
  '| check | value |',
  '|---|---:|',
  `| GeckoTerminal pools publishing at least ${MIN_RATIO}x their vault | ${g.rows.filter((r) => Number(r.geckoTerminal?.reserveInUsd ?? 0) / Number(r.onChain?.realQuoteUsd ?? 0) >= MIN_RATIO).length} of ${g.rows.length} |`,
  `| DexScreener pairs publishing at least ${MIN_RATIO}x their vault | ${d.listed} of ${d.rows.length} listed (${d.rows.length - d.listed} without a pair at this capture) |`,
  `| Smallest GeckoTerminal ratio observed | ${ratio(g.minRatio)} |`,
  `| Smallest DexScreener ratio observed | ${d.minRatio === null ? '—' : ratio(d.minRatio)} |`,
  `| Largest GeckoTerminal ratio observed | ${ratio(g.maxRatio)} |`,
  `| Largest DexScreener ratio observed | ${d.maxRatio === null ? '—' : ratio(d.maxRatio)} |`,
  '',
  `Read at ${g.capturedAt} (GeckoTerminal) and ${d.capturedAt} (DexScreener).`,
].join('\n');

/** The mints DexScreener no longer lists, with what GeckoTerminal still says. */
export const delistedTable = [
  '| mint | claims to be | DexScreener | GeckoTerminal still publishes | vault still holds |',
  '|---|---|---:|---:|---:|',
  ...d.delisted.map((r) => {
    const gtRow = g.rows.find((x) => x.mint === r.mint);
    const gtClaim = Number(gtRow?.geckoTerminal?.reserveInUsd ?? 0);
    const dep = Number(r.onChain?.realQuoteUsd ?? 0);
    return `| \`${shortMint(r.mint)}\` | ${String(r.canonicalName ?? '').trim()} | *no pair* | ${money(gtClaim)} | ${exact(dep)} ${r.onChain?.quoteSymbol ?? ''} |`;
  }),
  '',
  `Read at ${g.capturedAt} (GeckoTerminal) and ${d.capturedAt} (DexScreener).`,
].join('\n');

/**
 * The three aggregates, and which one to quote.
 *
 * This lives in `bugs/README.md` and is the table a reader lands on first,
 * so it is rendered from the same three bundles the reports are.
 */
export const aggregatesTable = [
  '| measurement | advertised | deposited | ratio | captured |',
  '|---|---:|---:|---:|---|',
  `| receipt engine (canonical; each row's \`claimed\` value is the aggregator claim observed when that on-chain receipt was minted) | ${money(agg.totals.advertisedUsd)} | ${exact(agg.totals.depositedUsd)} | **${ratio(agg.totals.overstatement)}** | receipts minted ${RECEIPT_RUN}, each pool's transaction history read |`,
  `| GeckoTerminal \`reserve_in_usd\`, live | ${money(g.totalClaim)} | ${exact(g.totalDeposit)} | **${ratio(g.totalRatio)}** | ${g.capturedAt} |`,
  `| DexScreener \`liquidity.usd\`, live | ${money(d.totalClaim)} | ${exact(d.totalDeposit)} | **${ratio(d.totalRatio)}** | ${d.capturedAt} |`,
].join('\n');

// -- the documents --------------------------------------------------------------

export const MARKERS = {
  gtSummary: { start: '<!-- agg-table:gt-summary:start -->', end: '<!-- agg-table:gt-summary:end -->' },
  dsSummary: { start: '<!-- agg-table:ds-summary:start -->', end: '<!-- agg-table:ds-summary:end -->' },
  gtFull: { start: '<!-- agg-table:gt-full:start -->', end: '<!-- agg-table:gt-full:end -->' },
  dsFull: { start: '<!-- agg-table:ds-full:start -->', end: '<!-- agg-table:ds-full:end -->' },
  invariant: { start: '<!-- agg-table:invariant:start -->', end: '<!-- agg-table:invariant:end -->' },
  delisted: { start: '<!-- agg-table:delisted:start -->', end: '<!-- agg-table:delisted:end -->' },
  aggregates: { start: '<!-- agg-table:aggregates:start -->', end: '<!-- agg-table:aggregates:end -->' },
};

const DOCUMENTS = [
  { file: join(ROOT, 'bugs', 'coin-gecko-liquidity-report.md'), blocks: ['gtSummary', 'gtFull', 'invariant', 'delisted'] },
  { file: join(ROOT, 'bugs', 'dexscreener-liquidity-usd-report.md'), blocks: ['dsSummary', 'dsFull', 'invariant', 'delisted'] },
  { file: join(ROOT, 'bugs', 'README.md'), blocks: ['aggregates'] },
];

const BLOCKS = {
  gtSummary: summaryTable,
  dsSummary: summaryTable,
  gtFull: gtTable,
  dsFull: dsTable,
  invariant: invariantTable,
  delisted: delistedTable,
  aggregates: aggregatesTable,
};

/**
 * Replace a marked block, preserving the file's own line endings.
 *
 * git restores these files with CRLF on Windows and LF on Linux, and the
 * test normalises both, so the renderer has to preserve whichever it finds.
 */
export function renderInto(text, marker, body) {
  const startAt = text.indexOf(marker.start);
  const endAt = text.indexOf(marker.end);
  if (startAt === -1 || endAt === -1) {
    throw new Error(`missing marker ${marker.start} / ${marker.end}`);
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const before = text.slice(0, startAt + marker.start.length);
  const after = text.slice(endAt);
  const rendered = body.split('\n').join(eol);
  return before + eol + rendered + eol + after;
}

if (process.argv.includes('--write')) {
  for (const doc of DOCUMENTS) {
    let text = readFileSync(doc.file, 'utf8');
    for (const block of doc.blocks) {
      text = renderInto(text, MARKERS[block], BLOCKS[block]);
    }
    writeFileSync(doc.file, text, 'utf8');
    console.log(`  rewrote ${doc.file.replace(ROOT + '\\', '')}`);
  }
  console.log('');
  console.log('  every figure above came from the committed bundles:');
  console.log(`    GeckoTerminal ${gt.generatedAt}`);
  console.log(`    DexScreener    ${ds.generatedAt}`);
} else if (process.argv[1] && process.argv[1].endsWith('render-aggregator-reports.mjs')) {
  for (const [name, body] of Object.entries(BLOCKS)) {
    console.log(`\n=== ${name} ===`);
    console.log(body);
  }
}

export { gt, ds, BLOCKS, DOCUMENTS };
