// test-published-export.mjs - the published dataset must be reproducible.
//
// WHY
//
// The local store has drifted past the published snapshot: the market moved,
// the sweep ran again, and the store now holds newer numbers than the
// committed dataset. So a plain `liqproof export` on a contributor's machine
// produces a DIFFERENT dataset from the published one, and the published
// artefact - the file people analyse, chart and cite - cannot be reproduced
// from the repository alone.
//
// That is a reproducibility hole in the one file that matters most, and it
// is invisible from the code alone: it shows up when somebody clones the
// repository and tries to rebuild what they were given.
//
// `liqproof export --published` closes it. It reads the COMMITTED dataset,
// the committed verification file and the committed receipts, and writes the
// result back. No store, no chain, no network.
//
// This test asserts four things:
//
//   1. the rebuild is IDEMPOTENT - running it on its own output changes
//      nothing, byte for byte;
//   2. it is DETERMINISTIC - two independent rebuilds of the same input
//      produce the same bytes;
//   3. the committed dataset has the expected shape (twelve columns, sixty
//      six rows, a measured_at on every row);
//   4. the accusatory rows name their counterpart where one is known.
//
//   node scripts/test-published-export.mjs

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('');
console.log('THE PUBLISHED DATASET IS REPRODUCIBLE');
console.log('-'.repeat(68));

const { buildPublishedDashboard, parsePublishedCsv } = await import(
  pathToFileURL(join(ROOT, 'dist', 'dashboard.js')).href
);

const csvPath = join(ROOT, 'out', 'dataset.csv');
const verifiedPath = join(ROOT, 'data', 'verified-impersonators.json');

if (!existsSync(csvPath)) {
  console.log('  FAIL out/dataset.csv is missing');
  process.exit(1);
}

// Line endings are not content: git restores CRLF on Windows and LF on Linux,
// while the rebuild always writes LF - so a byte comparison of the raw file
// fails on Windows for a reason that has nothing to do with the export.
// MEASURED, 2026-12-12: the committed file and HEAD had the same blob hash and
// the check still failed. Both sides are normalised before comparing.
const normalizeEol = (s) => s.replace(/\r\n/g, '\n');
const committed = normalizeEol(readFileSync(csvPath, 'utf8'));
const verified = existsSync(verifiedPath) ? readFileSync(verifiedPath, 'utf8') : '';

// ── 1 + 2: the rebuild is deterministic and idempotent ──────────────────────
{
  const a = buildPublishedDashboard(committed, verified);
  const b = buildPublishedDashboard(committed, verified);
  check(
    'two independent rebuilds produce the same CSV',
    a.result.csv === b.result.csv,
    'the rebuild is not deterministic',
  );
  check(
    'two independent rebuilds produce the same HTML',
    a.result.html === b.result.html,
  );

  // The committed file must already BE the output of the rebuild. Otherwise
  // the committed artefact and the code that claims to produce it disagree,
  // and the rebuild is a rewrite rather than a reproduction.
  check(
    'the committed dataset IS the output of the rebuild (byte for byte)',
    a.result.csv === committed,
    'run `liqproof export --published` and commit the result',
  );

  // And the rebuild must be a no-op on its own output.
  const again = buildPublishedDashboard(a.result.csv, verified);
  check(
    'the rebuild is idempotent',
    again.result.csv === a.result.csv,
    'running it twice changed the output',
  );
}

// ── 3: the shape of the committed dataset ───────────────────────────────────
{
  const { rows } = parsePublishedCsv(committed);
  const header = committed.split(/\r?\n/)[0].split(',');

  check('the dataset has 12 columns', header.length === 12, `${header.length}: ${header.join(',')}`);
  check('the dataset has 66 rows', rows.length === 66, `${rows.length}`);
  check(
    'the last two columns are impersonates and measured_at',
    header[10] === 'impersonates' && header[11] === 'measured_at',
    header.slice(10).join(','),
  );
  check(
    'every row carries a measured_at',
    rows.every((r) => r.measuredAt !== ''),
    `${rows.filter((r) => !r.measuredAt).length} row(s) without one`,
  );
  check(
    'every measured_at parses as a timestamp',
    rows.every((r) => Number.isFinite(Date.parse(r.measuredAt))),
  );

  // A CONSISTENT row says the claim is backed. Three rows with positive
  // claims and almost no deposit used to carry that label because THIN had
  // a $10,000 claim floor; the floor made the definition false for every
  // smaller claim. The published dataset must not contain that shape.
  const falselyClean = rows.filter((r) => r.verdict === 'CONSISTENT' && r.coverage < 0.1);
  check(
    'no CONSISTENT row has less than 10% real backing',
    falselyClean.length === 0,
    falselyClean.map((r) => `${r.mint}=${r.coverage}`).join(', '),
  );
  const smallUnbacked = rows.filter(
    (r) =>
      r.claimedUsd > 0 &&
      r.claimedUsd <= 10_000 &&
      r.coverage < 0.1 &&
      r.verdict !== 'UNKNOWN',
  );
  check(
    'every measured positive small claim with less than 10% backing is THIN',
    smallUnbacked.every((r) => r.verdict === 'THIN'),
    smallUnbacked
      .filter((r) => r.verdict !== 'THIN')
      .map((r) => `${r.mint}=${r.verdict}`)
      .join(', '),
  );
}

// ── 4: the accusatory rows name their counterpart ──────────────────────────
{
  const { rows } = parsePublishedCsv(committed);
  const accusatory = rows.filter((r) =>
    ['FAKE_LIQUIDITY', 'DRAINED', 'NO_DEPTH'].includes(r.verdict),
  );

  console.log(
    `       ${accusatory.length} accusatory row(s): ` +
      accusatory.map((r) => `${r.symbol || r.mint.slice(0, 4)}=${r.verdict}`).join(' | '),
  );

  const bat = rows.find((r) => r.mint === 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp');
  check('the BAT impostor is in the dataset', !!bat);
  check(
    'the BAT impostor names Basic Attention',
    (bat?.impersonates ?? '').includes('Basic Attention'),
    bat?.impersonates ?? '(empty)',
  );

  // A row that accuses nobody must not name a counterpart, and a row that
  // accuses a token must not be silent about WHICH token - unless the
  // identity was never resolved, in which case silence is the honest
  // answer and the verdict degrades to a pool finding.
  const named = rows.filter((r) => r.impersonates !== '');
  check(
    'no row names a counterpart without also carrying an accusatory verdict',
    named.every((r) => ['FAKE_LIQUIDITY', 'DRAINED', 'NO_DEPTH'].includes(r.verdict)),
    named
      .filter((r) => !['FAKE_LIQUIDITY', 'DRAINED', 'NO_DEPTH'].includes(r.verdict))
      .map((r) => r.mint)
      .join(', '),
  );
  console.log(`       ${named.length} row(s) name a counterpart: ${named.map((r) => r.impersonates).join(' | ')}`);
}

// ── 5: the dataset and the receipts published beside it AGREE ──────────────
//
// This is the invariant that broke on 2026-12-09. The dataset was a
// snapshot taken by an older engine; the receipts beside it were
// re-measured by the current one; and two rows had moved from
// FAKE_LIQUIDITY to DRAINED while one had moved to UNBACKED_LIQUIDITY
// because the engine can no longer name a counterpart and therefore
// refuses to accuse.
//
// A dataset that contradicts its own evidence looks exactly like a tool
// that accuses more than it can prove. So every row that has a published
// receipt must carry THAT receipt's verdict.
{
  const { rows } = parsePublishedCsv(committed);
  const receipts = readdirSync(join(ROOT, 'out')).filter((f) => f.endsWith('.json'));
  let compared = 0;
  const mismatches = [];
  for (const file of receipts) {
    const mint = file.slice(0, -5);
    const row = rows.find((r) => r.mint === mint);
    if (!row) continue;
    let r;
    try {
      r = JSON.parse(readFileSync(join(ROOT, 'out', file), 'utf8'));
    } catch {
      continue;
    }
    compared++;
    if (row.verdict !== r.verdict) {
      mismatches.push(`${mint}: dataset=${row.verdict} receipt=${r.verdict}`);
    }
  }
  check(
    `the dataset agrees with its ${compared} published receipt(s)`,
    mismatches.length === 0,
    mismatches.join('; '),
  );

  // Every accusatory row must HAVE a receipt: a row that accuses somebody
  // needs its evidence published next to it.
  const accusatory = rows.filter((r) =>
    ['FAKE_LIQUIDITY', 'DRAINED', 'NO_DEPTH'].includes(r.verdict),
  );
  const withoutReceipt = accusatory.filter(
    (r) => !receipts.includes(`${r.mint}.json`),
  );
  check(
    'every accusatory row has a published receipt',
    withoutReceipt.length === 0,
    withoutReceipt.map((r) => r.mint).join(', '),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
