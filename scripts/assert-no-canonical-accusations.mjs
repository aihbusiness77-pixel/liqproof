// LIQPROOF — safety assertion: a canonical token can never be accused.
//
// WHAT THIS CHECKS
//
//   The published dataset (out/dataset.csv, and the dashboard built from it)
//   may contain an ACCUSATORY verdict — FAKE_LIQUIDITY, DRAINED or
//   NO_DEPTH — only for a mint that is NOT the canonical token.
//
//   For every accusatory row, this script re-derives the canonical answer
//   from scratch, the way an outside reviewer would:
//
//     1. read the mint's OWN Metaplex metadata account (the on-chain name);
//     2. load the canonical index (first-party documentation + CoinGecko's
//        coin→Solana-mint map, both keyless);
//     3. ask the resolver whether this mint IS the canonical token.
//
//   If the answer is "yes, it is canonical", the row is a false accusation
//   and this script FAILS (exit 1). The check does not trust the dataset's
//   own verdict, its flags, or the receipt that produced it — it re-reads
//   the chain and the index.
//
// WHY IT EXISTS
//
//   On 2026-12-04 the canonical USDB mint
//   (9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD) reached the published
//   dataset as NO_DEPTH on a $500M claim, because the accusation gate in
//   the receipt engine protected FAKE_LIQUIDITY only, and the canonical
//   guard that did exist lived inside one mining script instead of at store
//   time. Both are fixed. This script is the third line of defence: even if
//   a future change opens the gate again, CI goes red before a reviewer can
//   find the mistake.
//
// COST
//
//   Zero. One CoinGecko request for the index (cached for 6h) and one RPC
//   account read per accusatory row — six rows today.
//
// EXIT CODES
//
//   0  the published dataset is clean
//   1  a canonical mint carries an accusatory verdict  (never ship this)

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

// ── the published dataset ────────────────────────────────────────────────────

function readDataset() {
  const raw = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  const header = splitCsv(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsv(line);
    const row = {};
    header.forEach((h, i) => {
      row[h] = cells[i] ?? '';
    });
    return row;
  });
}

/** Minimal RFC-4180 field splitter — the CSV is written by our own exporter. */
function splitCsv(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

// ── the engine's own readers ─────────────────────────────────────────────────

// Windows note: an absolute path is NOT a valid ES module URL. Every import
// has to go through pathToFileURL, or the loader throws
// ERR_UNSUPPORTED_ESM_URL_SCHEME. (The project hit this exact trap before
// in scripts/check-wallet.mjs.)
const { RpcPool } = await import(pathToFileURL(join(ROOT, 'dist', 'rpc.js')).href);
const { loadCanonicalIndex, resolveCanonical } = await import(
  pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
);
const { tokenMetadata } = await import(
  pathToFileURL(join(ROOT, 'dist', 'tokenmeta.js')).href
);

const rows = readDataset();
const accusatory = rows.filter((r) => ACCUSATORY.has((r.verdict ?? '').trim()));

console.log('LIQPROOF SAFETY ASSERTION');
console.log('─'.repeat(64));
console.log(`  published rows        ${rows.length}`);
console.log(`  accusatory rows       ${accusatory.length}`);
console.log(`  checked verdicts      ${[...ACCUSATORY].join(', ')}`);
console.log('');

if (accusatory.length === 0) {
  console.log('  nothing to accuse — the dataset makes no adverse claim.');
  process.exit(0);
}

const rpc = new RpcPool({ verbose: false });
let index = null;
try {
  index = await loadCanonicalIndex();
  console.log(`  canonical index       ${index.entries.length} entries`);
} catch (err) {
  console.error(`  FAIL  could not load the canonical index: ${err.message}`);
  console.error('        Without the index this assertion cannot run, and a');
  console.error('        dataset that accuses without one is not publishable.');
  process.exit(1);
}

const violations = [];
const checked = [];

for (const row of accusatory) {
  const mint = (row.mint ?? '').trim();
  if (!mint) continue;

  let name = '';
  let symbol = (row.symbol ?? '').trim();
  try {
    const meta = await tokenMetadata(rpc, mint);
    if (meta) {
      name = meta.name ?? '';
      symbol = meta.symbol || symbol;
    }
  } catch {
    // A metadata read that fails does not make the row safe. We fall back to
    // the symbol the dataset carries and let the resolver decide.
  }

  const resolution = resolveCanonical(mint, { name, symbol }, index);
  checked.push({ mint, symbol, verdict: row.verdict, status: resolution.status });

  if (resolution.status === 'canonical' || resolution.isCanonical) {
    violations.push({ mint, symbol, verdict: row.verdict, name, method: resolution.method });
  }
}

console.log('');
for (const c of checked) {
  const mark = c.status === 'canonical' ? 'VIOLATION' : 'ok';
  console.log(
    `  ${mark.padEnd(10)} ${c.mint.slice(0, 44).padEnd(44)} ${c.verdict.padEnd(18)} canonical=${c.status}`,
  );
}

console.log('');

if (violations.length > 0) {
  console.error('  FAIL  a canonical mint carries an accusatory verdict:');
  for (const v of violations) {
    console.error(
      `        ${v.mint} (${v.symbol}) → ${v.verdict} · on-chain name "${v.name}" · ${v.method}`,
    );
  }
  console.error('');
  console.error('  A real project was published as fake. Fix the gate, rebuild the');
  console.error('  dataset, and do not publish this until the assertion is green.');
  process.exit(1);
}

console.log(`  PASS  ${checked.length} accusatory rows re-checked against the chain and the`);
console.log('        canonical index — none of them is a canonical token.');
console.log('');
process.exit(0);
