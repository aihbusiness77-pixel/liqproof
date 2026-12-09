// publish-receipts.mjs - publish the receipts of every accusatory row of
// the published dataset.
//
// WHY
//
// The published dataset names a counterfeit. A judge who wants to know
// WHICH project it is counterfeit to has to be able to check. So every
// accusatory row of `out/dataset.csv` needs a committed receipt, and the
// receipt is the evidence: it carries the identity resolution, the vault
// addresses, the timeline and the drain transaction.
//
// Without one, the row can only say "FAKE_LIQUIDITY" and the reader is left
// to trust the number. With one, the reader can open the receipt and see
// every step.
//
// WHAT IT READS
//
//   out/dataset.csv  the published rows
//
// WHAT IT WRITES
//
//   out/<mint>.json  the full receipt
//   out/<mint>.md    the readable receipt
//   out/<mint>.svg   the shareable card
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The verdicts that accuse. */
const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'DRAINED', 'NO_DEPTH']);

const csvPath = join(ROOT, 'out', 'dataset.csv');
const csv = readFileSync(csvPath, 'utf8');
const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
const header = lines[0].split(',');
const verdictAt = header.indexOf('verdict');
const mintAt = header.indexOf('mint');

/**
 * Which rows get a published receipt.
 *
 * Two kinds, and the second one matters:
 *
 *   1. every ACCUSATORY row - a row that accuses somebody needs its
 *      evidence beside it;
 *   2. every row that ALREADY has a published receipt - because a receipt
 *      that is published is a promise that it still describes its row.
 *      A row whose verdict has moved (FAKE_LIQUIDITY to DRAINED, say) must
 *      keep its receipt, or the reader finds a row with no evidence.
 *
 * So the set is: accusatory rows UNION rows with a receipt.
 */
const targets = [];
for (const line of lines.slice(1)) {
  const parts = line.split(',');
  const verdict = (parts[verdictAt] ?? '').trim();
  const mint = (parts[mintAt] ?? '').trim();
  if (!mint) continue;
  const hasReceipt = existsSync(join(ROOT, 'out', `${mint}.json`));
  if (!ACCUSATORY.has(verdict) && !hasReceipt) continue;
  targets.push({ mint, verdict, hasReceipt });
}

console.log(`${targets.length} accusatory row(s) in the published dataset`);

const only = process.argv.find((a) => a.startsWith('--mint='));
const selected = only ? targets.filter((t) => t.mint === only.slice(7)) : targets;

let done = 0;
let published = 0;
let skipped = 0;
for (const t of selected) {
  done++;
  const out = join(ROOT, 'out', `${t.mint}.json`);
  if (existsSync(out) && !process.argv.includes('--force')) {
    console.log(`  [${done}/${selected.length}] ${t.mint} — already published, skipping`);
    skipped++;
    continue;
  }
  process.stderr.write(`  [${done}/${selected.length}] ${t.mint} (${t.verdict}) … `);
  try {
    // The receipt is built by the CLI itself, so the published artefact is
    // exactly what a user gets when they run the same command.
    execFileSync('node', [join(ROOT, 'dist', 'cli.js'), 'receipt', t.mint, '--save'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    console.log('published');
    published++;
  } catch (e) {
    const msg = ((e.stdout ?? '') + (e.stderr ?? '')).trim().split(/\r?\n/).slice(-2).join(' | ');
    console.log(`FAILED: ${msg.slice(0, 160)}`);
  }
}

console.log('');
console.log(`${published} receipt(s) published, ${skipped} skipped, ${selected.length} target(s)`);
