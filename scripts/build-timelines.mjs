// build-timelines.mjs - derive `data/timelines.json` from the published
// receipts.
//
// WHY
//
// MEASURED DEFECT D15, found on 2026-12-09.
//
// The published evidence lived in FOUR places: `out/dataset.csv`,
// `out/<mint>.json`, `data/receipts/<mint>.json` and `data/timelines.json`.
// Three of them were written by one script (`publish-timelines.mjs`) and one
// by another (`publish-receipts.mjs`), and the two scripts ran at different
// times with different versions of the engine.
//
// The result was that the surfaces DISAGREED with each other:
//
//   7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w  (the "USDT" impostor)
//     out/dataset.csv  DRAINED
//     out/<mint>.json  DRAINED
//     data/receipts/   FAKE_LIQUIDITY
//     data/timelines   FAKE_LIQUIDITY
//
//   ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85  (the BCH trap)
//     out/dataset.csv  DRAINED
//     out/<mint>.json  DRAINED
//     data/receipts/   UNBACKED_LIQUIDITY
//     data/timelines   UNBACKED_LIQUIDITY
//
// The root cause was measured, not guessed: `data/receipts` and
// `data/timelines.json` were written at 00:41-00:45Z, BEFORE the born-empty
// and history-corroboration fixes landed at 02:38Z; `out/<mint>.json` was
// re-published at about 02:00Z with the fixed engine. Two generations of the
// evidence, published side by side.
//
// A verdict is not a timestamp. Two dated surfaces may carry two dated
// MEASUREMENTS of the same pool and that is honest. But two surfaces
// carrying two different VERDICTS for the same mint is not: a reader cannot
// reconcile "DRAINED" and "FAKE_LIQUIDITY" without knowing which is newer,
// and a hosted server that serves both is a server that contradicts itself.
//
// THE FIX
//
//   1. `data/timelines.json` is DERIVED from `data/receipts/*.json`. It is
//      no longer written independently, so it cannot drift from the receipt
//      beside it. This script is the only thing that writes it.
//
//   2. `scripts/reconcile-published-receipts.mjs` makes sure the receipt
//      files in `data/receipts/` and `out/` are the SAME GENERATION, newest
//      wins.
//
//   3. `scripts/test-published-surfaces.mjs` fails CI if two surfaces ever
//      disagree about a verdict again.
//
// WHAT IT READS
//
//   data/receipts/*.json
//
// WHAT IT WRITES
//
//   data/timelines.json
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveHistoryStatus as derive } from './history-status.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The line ending the file already uses.
 *
 * Git restores a CRLF file on Windows and an LF file on Linux, so a builder
 * that always writes `\n` would rewrite the whole file on every checkout.
 * The renderer therefore preserves the file's OWN line ending - the same
 * rule `scripts/render-readme-table.mjs` follows for the README.
 */
function eolOf(path) {
  if (!existsSync(path)) return '\n';
  const text = readFileSync(path, 'utf8');
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** The method note that travels with the file. */
const METHOD =
  'the historical liquidity curve is reconstructed from Solana transaction metadata: every transaction ' +
  'carries the token balances of the accounts it touched, so the vault balance at any historical slot is ' +
  'recovered by reading one transaction. The drain event is the transaction where the balance falls off the cliff.';

const NOTE =
  'these curves are dated measurements. The pools keep trading, so the CURRENT balances move; the curve ' +
  'itself does not. Each entry carries its own measuredAt. Every curve here is derived from the receipt ' +
  'file published beside it, so the curve and the receipt cannot disagree.';

const HISTORY_NOTE =
  "each entry's historyStatus says whether the pool's transaction history was actually read. 'read' means a " +
  'provider served the signatures. It is the same rule the engine uses: every path that returns signatures ' +
  "sets 'read', and the other three states are only reachable when no signature was obtained at all. Where " +
  "the receipt carries the status itself, historyStatusSource says 'receipt'; where it is derived from the " +
  "receipt's own evidence, it says 'derived'.";

/** Read every published receipt, newest generation first. */
function readReceipts() {
  const dir = join(ROOT, 'data', 'receipts');
  const out = new Map();
  let files = [];
  try {
    files = readdirSync(dir);
  } catch {
    return out;
  }
  // SORTED, because `readdirSync` returns entries in filesystem order, which
  // differs between machines. An unsorted list made this file's bytes depend
  // on the disk it was written on.
  for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
    let receipt;
    try {
      receipt = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      console.log(`  SKIP ${file} - not readable JSON`);
      continue;
    }
    if (!receipt || typeof receipt.mint !== 'string' || !receipt.mint) continue;
    out.set(receipt.mint, receipt);
  }
  return out;
}

/**
 * The history status, DERIVED from the receipt's own evidence.
 *
 * The rule and the reason for it live in `scripts/history-status.mjs`, which
 * the test imports too, so the builder and the test cannot drift apart.
 */
function deriveHistoryStatus(timeline) {
  return derive(timeline);
}

/** One entry of `data/timelines.json`, derived from a receipt. */
function entryFor(receipt) {
  const real = receipt.real ?? {};
  const timeline = receipt.timeline ?? {};
  const history = deriveHistoryStatus(timeline);
  return {
    mint: receipt.mint,
    symbol: receipt.symbol ?? '',
    verdict: receipt.verdict ?? 'UNKNOWN',
    claimedUsd: receipt.claimed?.liquidityUsd ?? 0,
    depositedUsd: real.depositedUsd ?? 0,
    coverage: real.coverage ?? 0,
    selfDenominatedPct: real.selfDenominatedPct ?? 0,
    peakDepositedUsd: real.peakDepositedUsd ?? null,
    peakAt: real.peakAt ?? null,
    drainAt: real.drainAt ?? null,
    drainSlot: real.drainSlot ?? null,
    drainSignature: real.drainSignature ?? null,
    drainDeltaUsd: real.drainDeltaUsd ?? null,
    timeline: {
      points: timeline.points ?? [],
      scanned: timeline.scanned ?? 0,
      unavailable: timeline.unavailable ?? 0,
      truncated: timeline.truncated === true,
      strategy: timeline.strategy ?? '',
      totalSignatures: timeline.totalSignatures ?? 0,
      historyStatus: history.status,
      historyStatusSource: history.source,
      historyDetail: timeline.historyDetail,
    },
    measuredAt: receipt.generatedAt ?? '',
  };
}

const receipts = readReceipts();
const timelines = {};
for (const [mint, receipt] of receipts) {
  timelines[mint] = entryFor(receipt);
}

// The largest number of transactions any published curve actually read. It
// is DERIVED, so the file cannot claim a bound the curves did not observe.
const maxScanned = Object.values(timelines).reduce((m, t) => Math.max(m, t.timeline.scanned), 0);

// The file's own date is the NEWEST measurement inside it, not the moment
// the file was written. A derived file whose date changed on every rebuild
// could not be checked by CI against its builder, and a date that moves
// without the data moving is a date that lies.
const generatedAt = Object.values(timelines).reduce(
  (latest, t) => (t.measuredAt > latest ? t.measuredAt : latest),
  '',
);

const out = {
  generatedAt,
  generatedAtNote:
    'the newest measurement inside this file. It is derived from the receipts, so it does not move when the file is rebuilt.',
  maxTransactions: maxScanned,
  maxTransactionsNote:
    'the largest number of transactions any published curve read; it is derived from the curves, not asserted',
  method: METHOD,
  note: NOTE,
  historyStatusNote: HISTORY_NOTE,
  count: Object.keys(timelines).length,
  timelines,
};

const path = join(ROOT, 'data', 'timelines.json');
const eol = eolOf(path);
const text = JSON.stringify(out, null, 2) + '\n';
writeFileSync(path, eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text, 'utf8');

const withPoints = Object.values(timelines).filter((t) => t.timeline.points.length > 0);
const withDrain = Object.values(timelines).filter((t) => t.drainSignature);
const withHistory = Object.values(timelines).filter((t) => t.timeline.historyStatus);
const derivedHistory = Object.values(timelines).filter(
  (t) => t.timeline.historyStatusSource === 'derived',
);
const carriedHistory = Object.values(timelines).filter(
  (t) => t.timeline.historyStatusSource === 'receipt',
);
console.log(`built ${path}`);
console.log(`  ${Object.keys(timelines).length} curves from ${receipts.size} published receipt(s)`);
console.log(`  ${withPoints.length} carry at least one point`);
console.log(`  ${withDrain.length} carry a linked drain transaction`);
console.log(
  `  ${withHistory.length} carry a history status (${carriedHistory.length} carried by the receipt, ${derivedHistory.length} derived from it)`,
);
