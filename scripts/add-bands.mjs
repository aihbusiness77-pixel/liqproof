// add-bands.mjs - add the claimed-liquidity band breakdown to an existing
// survival file, WITHOUT re-measuring anything.
//
// The measurement is the expensive part and it is already done. This only
// recomputes the grouping from the rows the file already carries, so the
// numbers cannot change: the band counts are a pure function of the rows.
//
//   node scripts/add-bands.mjs data/survival-2026-12-08.json

import { readFileSync, writeFileSync } from 'node:fs';

const path = process.argv[2] ?? 'data/survival-2026-12-08.json';
const doc = JSON.parse(readFileSync(path, 'utf8'));

const BANDS = [
  { name: 'under $1M', min: 0, max: 1_000_000 },
  { name: '$1M - $10M', min: 1_000_000, max: 10_000_000 },
  { name: '$10M - $50M', min: 10_000_000, max: 50_000_000 },
  { name: '$50M and over', min: 50_000_000, max: Infinity },
];

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const known = doc.rows.filter((r) => r.state !== 'unreadable');

const byClaimedBand = BANDS.map((b) => {
  const inBand = known.filter((r) => r.t1.claimedUsd >= b.min && r.t1.claimedUsd < b.max);
  const e = inBand.filter((r) => r.state === 'emptied');
  return {
    band: b.name,
    minUsd: b.min,
    maxUsd: b.max === Infinity ? null : b.max,
    measured: inBand.length,
    alive: inBand.length - e.length,
    emptied: e.length,
    emptiedPct: inBand.length ? e.length / inBand.length : null,
    claimedUsd: sum(inBand.map((r) => r.t1.claimedUsd)),
    depositedUsd: sum(inBand.map((r) => r.t1.depositedUsd)),
  };
});

doc.summary.byClaimedBand = byClaimedBand;

writeFileSync(path, JSON.stringify(doc, null, 2) + '\n', 'utf8');

console.log(`${path}: added byClaimedBand`);
for (const b of byClaimedBand) {
  console.log(
    `  ${b.band.padEnd(16)} measured=${String(b.measured).padStart(3)}  emptied=${String(b.emptied).padStart(3)}  ${b.emptiedPct === null ? 'n/a' : (b.emptiedPct * 100).toFixed(1) + '%'}`,
  );
}
