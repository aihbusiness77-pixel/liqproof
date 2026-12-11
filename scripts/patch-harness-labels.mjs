// patch-harness-labels.mjs - derive the harness labels from the committed run.
//
// WHY
//
// The harness's case labels carried a hand-typed claim figure. The harness
// re-measured the pools and the figures moved, but the labels did not, so
// three rows contradicted the number printed beside them:
//
//   fake "BCH " ($1.91B drained)   | the row says $1,755,811,751
//   Chiliz impostor ($48.9M claim) | the row says $49,597,316
//   BAT impostor #2 ($1.09B claim) | the row says $1,099,765,358
//
// The fix in `scripts/falsifiability.mjs` makes the label DERIVE from the
// measurement. This script applies the same derivation to the COMMITTED run
// file so the published table matches what the next run will produce, and
// `scripts/test-readme-harness-table.mjs` re-checks every label against its
// own row from then on.
//
// It changes labels only. It never touches a measurement.
//
//   node scripts/patch-harness-labels.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivedLabel } from './claim-label.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUN = join(ROOT, 'data', 'falsifiability-run.json');

/**
 * The cases whose label carries a claim figure, and what the figure is.
 *
 * This mirrors `scripts/falsifiability.mjs`. The base name and the suffix
 * are the stable parts; the figure is derived.
 */
const DERIVED = [
  { base: 'BAT impostor #1', suffix: 'claim' },
  { base: 'BAT impostor #2', suffix: 'claim' },
  { base: 'Chiliz impostor', suffix: 'claim' },
  { base: 'fake "BCH "', suffix: 'drained' },
];

const run = JSON.parse(readFileSync(RUN, 'utf8'));
let changed = 0;

for (const row of run.rows ?? []) {
  const spec = DERIVED.find((d) => row.label.startsWith(d.base + ' (') || row.label === d.base);
  if (!spec) continue;
  const next = derivedLabel(spec.base, spec.suffix, row.measured?.claimedUsd);
  if (next !== row.label) {
    console.log(`  ${row.label}  ->  ${next}`);
    row.label = next;
    changed++;
  }
}

writeFileSync(RUN, JSON.stringify(run, null, 2) + '\n', 'utf8');
console.log(`patched ${changed} label(s) in data/falsifiability-run.json`);
