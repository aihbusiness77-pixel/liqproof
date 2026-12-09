// reconcile-published-receipts.mjs - make the published receipt files ONE
// generation.
//
// WHY
//
// MEASURED DEFECT D15, found on 2026-12-09.
//
// The published receipt files live in two directories:
//
//   out/<mint>.json           the evidence beside the published dataset
//   data/receipts/<mint>.json the full evidence set for the published curves
//
// Four mints are in both. They were written by two different runs of the
// engine, and the older run had two defects that the newer one had fixed
// (the born-empty rule and the history corroboration). The result was two
// different VERDICTS for the same mint:
//
//   7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w
//     out/    DRAINED          (02:00Z, fixed engine)
//     data/   FAKE_LIQUIDITY   (00:41Z, older engine)
//
//   ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85
//     out/    DRAINED          (01:59Z, fixed engine)
//     data/   UNBACKED_LIQUIDITY (00:44Z, older engine)
//
// A verdict is a JUDGEMENT, not a timestamp. Two dated surfaces may carry
// two dated measurements of the same pool and that is honest. Two surfaces
// carrying two different verdicts is not, and a hosted server that serves
// both contradicts itself in the same minute.
//
// THE RULE
//
// ONE GENERATION. For every mint that appears in both directories, the NEWER
// measurement wins and BOTH files become that measurement.
//
// The newer measurement wins because it is the one that was made with the
// engine that has the fixes. It is not "the later opinion": it is the same
// measurement, taken again, by a program that had learned to read the
// history.
//
// "The same measurement" means the same CONTENT. Git restores a CRLF file on
// Windows and an LF file on Linux, so two files that are the same artefact
// can differ byte for byte on a working tree while being identical in the
// repository. The line endings are a checkout detail; the numbers are not.
//
// WHAT IT WRITES
//
//   data/receipts/<mint>.json   and/or   out/<mint>.json
//   data/timelines.json         (via scripts/build-timelines.mjs)
//
// WHAT IT REFUSES TO DO
//
// It never invents a measurement. It never edits a number inside a receipt.
// It only copies a file that already exists, from one place to another, so
// that the two places hold the same bytes.
//
//   node scripts/reconcile-published-receipts.mjs          report only
//   node scripts/reconcile-published-receipts.mjs --write  apply
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');

const OUT_DIR = join(ROOT, 'out');
const DATA_DIR = join(ROOT, 'data', 'receipts');

/**
 * The content of a file, with the line endings normalised.
 *
 * Git restores a CRLF file on Windows and an LF file on Linux, so two files
 * that are the SAME artefact can differ byte for byte on a working tree
 * while being identical in the repository. Comparing the CONTENT is what
 * this script means by "the same generation".
 */
function content(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
}

/** Read a receipt file's mint and generation time. */
function readHeader(path) {
  try {
    const r = JSON.parse(readFileSync(path, 'utf8'));
    return {
      mint: typeof r.mint === 'string' ? r.mint : null,
      generatedAt: typeof r.generatedAt === 'string' ? r.generatedAt : '',
      verdict: typeof r.verdict === 'string' ? r.verdict : null,
      claimed: r.claimed?.liquidityUsd ?? null,
    };
  } catch {
    return null;
  }
}

/** Every receipt file in a directory, keyed by mint. */
function scan(dir) {
  const out = new Map();
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const path = join(dir, name);
    const head = readHeader(path);
    if (!head || !head.mint) continue;
    out.set(head.mint, { path, ...head });
  }
  return out;
}

const outFiles = scan(OUT_DIR);
const dataFiles = scan(DATA_DIR);

const allMints = [...new Set([...outFiles.keys(), ...dataFiles.keys()])].sort();

let changed = 0;
let same = 0;
const rows = [];

for (const mint of allMints) {
  const a = outFiles.get(mint);
  const b = dataFiles.get(mint);
  if (!a || !b) {
    rows.push({ mint, state: a ? 'only-in-out' : 'only-in-data' });
    continue;
  }
  if (a.path === b.path) continue;

  // The same content already.
  const sameBytes = content(a.path) === content(b.path);
  if (sameBytes) {
    same++;
    rows.push({ mint, state: 'identical', verdict: a.verdict, at: a.generatedAt });
    continue;
  }

  // NEWER WINS. The timestamps are ISO strings, so they compare correctly.
  const outIsNewer = a.generatedAt > b.generatedAt;
  const winner = outIsNewer ? a : b;
  const loser = outIsNewer ? b : a;

  rows.push({
    mint,
    state: outIsNewer ? 'out-is-newer' : 'data-is-newer',
    outVerdict: a.verdict,
    outAt: a.generatedAt,
    dataVerdict: b.verdict,
    dataAt: b.generatedAt,
    winnerVerdict: winner.verdict,
    winnerAt: winner.generatedAt,
    claimedSpreadPct:
      typeof a.claimed === 'number' && typeof b.claimed === 'number' && a.claimed > 0
        ? +(((Math.max(a.claimed, b.claimed) - Math.min(a.claimed, b.claimed)) / a.claimed) * 100).toFixed(4)
        : null,
  });

  if (WRITE) {
    copyFileSync(winner.path, loser.path);
    changed++;
    console.log(
      `  COPIED ${outIsNewer ? 'out/ -> data/receipts/' : 'data/receipts/ -> out/'} ${mint} ` +
        `(${winner.verdict} @ ${winner.generatedAt})`,
    );
  }
}

console.log('');
console.log(`published receipt files: ${outFiles.size} in out/, ${dataFiles.size} in data/receipts/`);
console.log(`  ${same} already identical`);
console.log(`  ${rows.filter((r) => r.state === 'out-is-newer' || r.state === 'data-is-newer').length} need reconciling`);
console.log(`  ${rows.filter((r) => r.state === 'only-in-out').length} only in out/`);
console.log(`  ${rows.filter((r) => r.state === 'only-in-data').length} only in data/receipts/`);
if (WRITE && changed > 0) {
  console.log('');
  console.log('rebuilding data/timelines.json from the reconciled receipts');
  execFileSync('node', [join(ROOT, 'scripts', 'build-timelines.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
} else if (!WRITE) {
  console.log('');
  console.log('dry run. add --write to apply');
}
