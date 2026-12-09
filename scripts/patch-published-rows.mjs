// patch-published-rows.mjs - bring the published dataset's rows in line with
// the receipts published beside them.
//
// WHY
//
// The published dataset is a dated snapshot. The receipts in `out/` are
// re-measurements, and the engine has IMPROVED since the snapshot was taken:
// it can now read a pool's transaction history, corroborate an empty
// signature list with an independent provider, and resolve an identity
// against two canonical sources before it accuses anybody.
//
// That improvement moved verdicts. Two rows that the snapshot called
// `FAKE_LIQUIDITY` are now `DRAINED` - a stronger charge, because it names
// the transaction that took the money. And one row the snapshot called
// `FAKE_LIQUIDITY` is now `UNBACKED_LIQUIDITY`, because the engine can no
// longer prove the mint is an impostor and therefore refuses to accuse it.
//
// A published dataset that contradicts the evidence published next to it is
// worse than a stale one: it looks like the tool accuses more than it can
// prove. So the rows are patched FROM the receipts, and every patched row
// carries the receipt's own timestamp in `measured_at`.
//
// WHAT IT READS
//
//   out/dataset.csv        the published rows
//   out/<mint>.json        the published receipt for that mint, when there is one
//
// WHAT IT WRITES
//
//   out/dataset.csv        the same file, with those rows updated
//
// It never reads the local store and never touches the chain: the receipts
// are the measurement, and they are committed.
//
//   node scripts/patch-published-rows.mjs            patch and report
//   node scripts/patch-published-rows.mjs --dry-run  report only
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');

const { parsePublishedCsv, buildCsv } = await import(
  pathToFileURL(join(ROOT, 'dist', 'dashboard.js')).href
);

const csvPath = join(ROOT, 'out', 'dataset.csv');
const csv = readFileSync(csvPath, 'utf8');
const { rows, skipped } = parsePublishedCsv(csv);

if (skipped > 0) {
  console.error(`  ${skipped} row(s) of out/dataset.csv could not be read and were skipped`);
}

const changes = [];
const out = [];

for (const row of rows) {
  const receiptPath = join(ROOT, 'out', `${row.mint}.json`);
  if (!existsSync(receiptPath)) {
    out.push(row);
    continue;
  }

  let r;
  try {
    r = JSON.parse(readFileSync(receiptPath, 'utf8'));
  } catch {
    // A receipt that cannot be read is no evidence. Leave the row alone.
    out.push(row);
    continue;
  }
  if (!r || typeof r.verdict !== 'string') {
    out.push(row);
    continue;
  }

  const before = {
    verdict: row.verdict,
    claimed: row.claimedUsd,
    deposited: row.depositedUsd,
    coverage: row.coverage,
    measuredAt: row.measuredAt,
  };

  const measuredAt = typeof r.generatedAt === 'string' ? r.generatedAt : row.measuredAt;
  const next = {
    ...row,
    verdict: r.verdict,
    claimedUsd: numberOrNull(r.claimed?.liquidityUsd),
    depositedUsd: numberOrNull(r.real?.depositedUsd),
    coverage: numberOrNull(r.real?.coverage),
    selfDenominatedPct:
      typeof r.real?.selfDenominatedPct === 'number' ? r.real.selfDenominatedPct : row.selfDenominatedPct,
    priceImpact: numberOrNull(r.oracle?.buyQuote?.priceImpactPct),
    lastSeenIso: measuredAt,
    measuredAt,
  };

  const moved =
    before.verdict !== next.verdict ||
    before.claimed !== next.claimedUsd ||
    before.deposited !== next.depositedUsd ||
    before.measuredAt !== next.measuredAt;

  if (moved) {
    changes.push({ mint: row.mint, symbol: row.symbol, before, next });
  }
  out.push(next);
}

function numberOrNull(v) {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

console.log('');
console.log(`published rows patched from their receipts: ${changes.length}`);
for (const c of changes) {
  console.log(
    `  ${c.mint.slice(0, 10)} ${(c.symbol || '(no symbol)').padEnd(8)} ` +
      `${c.before.verdict} -> ${c.next.verdict}  ` +
      `deposited ${c.before.deposited} -> ${c.next.deposited}  ` +
      `measured ${c.before.measuredAt} -> ${c.next.measuredAt}`,
  );
}

if (DRY) {
  console.log('');
  console.log('  (dry run - nothing written)');
  process.exit(0);
}

writeFileSync(csvPath, buildCsv(out), 'utf8');
console.log('');
console.log(`  wrote ${csvPath}`);
console.log('  now run: node dist/cli.js export --published');
