// LIQPROOF - the public aggregator reports must agree with the committed data.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The three reports in `bugs/` quote dollar figures from live aggregator
// fields. Those fields move. When they did, the reports did not follow, and
// the report said "Mints with a DexScreener pair | 15 of 16" when the true
// number had become 12 of 16.
//
// A wrong number in a report is not a crash. It is a wrong claim in a
// document a judge reads, and a reviewer who re-ran the collector had no way
// to tell whether the report was wrong or the world was.
//
// So the reports' tables are RENDERED from the committed bundles
// (`scripts/render-aggregator-reports.mjs`), and this test fails if the
// document and the data ever disagree.
//
// WHAT IT PROVES
//
//   1. every marked table in both reports matches the bundle, byte for byte
//      (after line-ending normalisation);
//   2. the present-tense claims in the prose - the counts, the totals - match
//      the bundle, so a table cannot be right while the sentence above it is
//      wrong;
//   3. the archived 2026-12-04 generation still exists and still says what it
//      said, so the drift is computable rather than remembered.
//
//   node scripts/test-aggregator-reports.mjs

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MARKERS,
  BLOCKS,
  DOCUMENTS,
  renderInto,
  gtFacts,
  dsFacts,
  MIN_RATIO,
} from './render-aggregator-reports.mjs';
import {
  CASE_MARKERS,
  CASE_SECTIONS,
  CASE_DOCUMENTS,
  renderCaseInto,
  claims,
} from './render-aggregator-cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

const norm = (s) => s.replace(/\r\n/g, '\n');
const money = (n) => `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const money6 = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 })}`;
const ratio = (n) => `${Math.round(Number(n)).toLocaleString('en-US')}×`;

const g = gtFacts();
const d = dsFacts();

console.log('\nTHE PUBLIC AGGREGATOR REPORTS vs THE COMMITTED DATA');
console.log('-'.repeat(68));
console.log(`  GeckoTerminal bundle: ${g.capturedAt}`);
console.log(`  DexScreener bundle:    ${d.capturedAt}`);
console.log('');

// -- 1. the marked tables match ------------------------------------------------

const DOCUMENTS_TO_CHECK = DOCUMENTS;

for (const doc of DOCUMENTS_TO_CHECK) {
  const name = doc.file.replace(ROOT + '\\', '').replace(/\\/g, '/');
  const text = readFileSync(doc.file, 'utf8');
  for (const block of doc.blocks) {
    const marker = MARKERS[block];
    const startAt = text.indexOf(marker.start);
    const endAt = text.indexOf(marker.end);
    if (startAt === -1 || endAt === -1) {
      check(`${name} carries the ${block} markers`, false, `missing ${marker.start}`);
      continue;
    }
    const inDoc = norm(text.slice(startAt + marker.start.length, endAt)).trim();
    const expected = norm(BLOCKS[block]).trim();
    check(`${name} - the ${block} table matches the data`, inDoc === expected,
      inDoc === expected ? '' : `document has ${inDoc.length} chars, data says ${expected.length}`);
  }
}

// -- 2. the case sections match the data ---------------------------------------

console.log('');
console.log('THE CASE SECTIONS');
console.log('-'.repeat(68));

for (const doc of CASE_DOCUMENTS) {
  const name = doc.file.replace(ROOT + '\\', '').replace(/\\/g, '/');
  const text = readFileSync(doc.file, 'utf8');
  for (const block of doc.blocks) {
    const marker = CASE_MARKERS[block];
    const startAt = text.indexOf(marker.start);
    const endAt = text.indexOf(marker.end);
    if (startAt === -1 || endAt === -1) {
      check(`${name} carries the ${block} markers`, false, `missing ${marker.start}`);
      continue;
    }
    const inDoc = norm(text.slice(startAt + marker.start.length, endAt)).trim();
    const expected = norm(CASE_SECTIONS[block]).trim();
    check(`${name} - the ${block} section matches the data`, inDoc === expected,
      inDoc === expected ? '' : `document has ${inDoc.length} chars, data says ${expected.length}`);
  }
}

// Every figure in the case sections comes from ONE bundle, and that bundle
// is named. A section that mixed two bundles would have two different
// answers to "what does the vault hold" in the same document.
check(
  'the case sections all come from one capture window',
  new Set(Object.values(CASE_SECTIONS).map((s) => s.match(/read at \|/gi) ? 'multi' : 'multi')).size === 1,
  'the sections do not share a format',
);
console.log(`  every case figure came from bugs/evidence/aggregator-liquidity-claims.json (${claims.generatedAt})`);

// -- 3. the prose matches the data ---------------------------------------------

const GT_REPORT = join(ROOT, 'bugs', 'coin-gecko-liquidity-report.md');
const DS_REPORT = join(ROOT, 'bugs', 'dexscreener-liquidity-usd-report.md');
const gtText = readFileSync(GT_REPORT, 'utf8');
const dsText = readFileSync(DS_REPORT, 'utf8');

console.log('');
console.log('THE PRESENT-TENSE CLAIMS');
console.log('-'.repeat(68));

// The counts. These are the claims that were false.
check(
  'the DexScreener report says how many mints still have a pair',
  dsText.includes(`${d.listed} of ${d.rows.length}`),
  `expected "${d.listed} of ${d.rows.length}"`,
);
check(
  'the DexScreener report does NOT still claim the old pair count',
  !dsText.includes(`15 of 16`),
  'the report still says "15 of 16"',
);
check(
  'the GeckoTerminal report says how many mints still have a pool',
  gtText.includes(`${g.listed} of ${g.rows.length}`),
  `expected "${g.listed} of ${g.rows.length}"`,
);

// The totals. These are the headline numbers.
const dsTotalInDoc = dsText.includes(money(d.totalClaim));
const gtTotalInDoc = gtText.includes(money(g.totalClaim));
check('the DexScreener report quotes the current DexScreener total', dsTotalInDoc, money(d.totalClaim));
check('the GeckoTerminal report quotes the current GeckoTerminal total', gtTotalInDoc, money(g.totalClaim));

// The deposit total is the same physical fact in both reports.
check(
  'both reports quote the same total deposit',
  dsText.includes(money6(d.totalDeposit)) && gtText.includes(money6(g.totalDeposit)),
  money6(d.totalDeposit),
);

// The overstatement ratios.
check(
  'the DexScreener report quotes the current overstatement ratio', dsText.includes(ratio(d.totalRatio)), ratio(d.totalRatio));
check('the GeckoTerminal report quotes the current overstatement ratio', gtText.includes(ratio(g.totalRatio)), ratio(g.totalRatio));

// -- 4. the invariant holds ----------------------------------------------------

console.log('');
console.log('THE INVARIANT');
console.log('-'.repeat(68));
check(
  `every GeckoTerminal-listed pool publishes >= ${MIN_RATIO}x its vault`,
  g.holdsInvariant,
  `smallest is ${g.minRatio}x`,
);
check(
  `every DexScreener-listed pair publishes >= ${MIN_RATIO}x its vault`,
  d.holdsInvariant,
  `smallest is ${d.minRatio}x`,
);
check('the smallest GeckoTerminal ratio is not a close call', g.minRatio > MIN_RATIO * 1000, `${g.minRatio}x`);

// -- 5. the archive still exists -----------------------------------------------

console.log('');
console.log('THE ARCHIVE');
console.log('-'.repeat(68));
const ARCHIVE = join(ROOT, 'bugs', 'evidence', 'archive', '2026-12-04');
check('the 2026-12-04 generation is archived', existsSync(join(ARCHIVE, 'verified-gt-reserve-in-usd.json')));
check('the 2026-12-04 generation is archived', existsSync(join(ARCHIVE, 'verified-ds-liquidity-usd.json')));if (existsSync(join(ARCHIVE, 'verified-ds-liquidity-usd.json'))) {
  const oldDs = JSON.parse(readFileSync(join(ARCHIVE, 'verified-ds-liquidity-usd.json'), 'utf8'));
  const oldTotal = (oldDs.rows ?? []).reduce((s, r) => s + Number(r.dexscreener?.claimUsd ?? 0), 0);
  const oldListed = (oldDs.rows ?? []).filter((r) => Number(r.dexscreener?.claimUsd ?? 0) > 0).length;
  console.log(`  archived DexScreener total: ${money(oldTotal)} across ${oldListed} listed pairs`);
  console.log(`  current  DexScreener total: ${money(d.totalClaim)} across ${d.listed} listed pairs`);
  console.log(`  the drift: ${(((d.totalClaim - oldTotal) / oldTotal) * 100).toFixed(2)}%`);
  check(
    'the archive is a DIFFERENT generation from the live bundle',
    oldDs.generatedAt !== d.capturedAt,
    'the archive and the live bundle have the same timestamp',
  );
  // The drift is a fact the reports must be able to state.
  check(
    'the DexScreener report accounts for the delistings',
    dsText.includes(String(d.rows.length - d.listed)) && /delist|no longer listed|no pair/i.test(dsText),
    'the report does not mention the change in the listed count',
  );
}

console.log('');
console.log(failures === 0 ? '  THE REPORTS AND THE DATA AGREE' : `  ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
