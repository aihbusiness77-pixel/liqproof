// test-lineage-note.mjs - the creator lineage, tested.
//
// WHY THIS EXISTS
//
// Metaplex records who created a token. When the SAME wallet appears on
// many tokens, that is a LINEAGE, not an accusation: a launchpad deploys
// hundreds of tokens from one wallet, a bridge sets itself as creator, and
// a football club issues fan tokens from a single deployer.
//
// We measured this and were about to publish the opposite. Any tool that
// called a shared creator a fraud ring would be crying wolf on every
// launchpad in the market - and it would be calling the real Chiliz, the
// real Aave and the real Arsenal fan tokens criminals.
//
// So the lineage block only ever says "these tokens share a deployer", and
// it says what it is next to the address. The markdown receipt carried that
// sentence; the JSON receipt carried only the address, the cluster and the
// peers, so a consumer that read only the JSON saw 531 tokens sharing one
// deployer and no statement of what that means.
//
// This test pins both halves: every published receipt carries the note, and
// nothing anywhere pairs a creator address with accusatory wording.
//
// The test is pure and offline: it touches no network, no disk write and
// no account. It runs in CI.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { lineageNote } = await import(
  pathToFileURL(join(ROOT, 'dist', 'receipt.js')).href
);

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// -- 1. the source ----------------------------------------------------------

console.log('\nTHE SOURCE');
console.log('-'.repeat(64));

const receiptSrc = readFileSync(join(ROOT, 'src', 'receipt.ts'), 'utf8');
check(
  'the operator block always carries the note',
  /operator:\s*operator\s*\?\s*\{[\s\S]*?note:/.test(receiptSrc),
);
check('the note is built in one place', receiptSrc.includes('export function lineageNote'));
check(
  'the note says what the lineage is',
  lineageNote(10).includes('a lineage, not evidence of wrongdoing'),
  lineageNote(10),
);
check(
  'the note says the finding is about the pool',
  lineageNote(10).includes("the pool's vault balances"),
  lineageNote(10),
);
check('the note states the cluster size it measured', lineageNote(531).includes('531 tokens'));

// -- 2. the published receipts ----------------------------------------------

console.log('\nTHE PUBLISHED RECEIPTS');
console.log('-'.repeat(64));

const outDir = join(ROOT, 'out');
const receipts = readdirSync(outDir).filter((n) => n.endsWith('.json'));

let withOperator = 0;
for (const name of receipts) {
  const r = JSON.parse(readFileSync(join(outDir, name), 'utf8'));
  const operator = r.identity?.operator;
  if (!operator) continue;
  withOperator++;
  check(
    `${name.slice(0, 8)} carries the lineage note`,
    operator.note === lineageNote(operator.clusterSize),
    operator.note,
  );
  check(
    `${name.slice(0, 8)} states the cluster size it measured`,
    operator.note.includes(String(operator.clusterSize)),
    `${operator.clusterSize}`,
  );
}
check('every published receipt with a creator carries the note', withOperator > 0, `${withOperator}`);

for (const name of receipts) {
  const mdPath = join(outDir, name.replace(/\.json$/, '.md'));
  let md = '';
  try {
    md = readFileSync(mdPath, 'utf8');
  } catch {
    continue;
  }
  if (md.includes('**Metadata creator**')) {
    check(
      `${name.slice(0, 8)} markdown says the creator is a lineage`,
      md.includes('a lineage, not evidence of wrongdoing'),
    );
  }
}

// -- 3. no accusatory wording anywhere near a creator -----------------------

console.log('\nTHE WORDING');
console.log('-'.repeat(64));

const ACCUSATORY = [
  'fraud ring',
  'scam ring',
  'criminal',
  'launder',
  'scammer',
  'same scammer',
  'same fraudster',
];

const published = [];
for (const name of readdirSync(outDir)) {
  if (name.endsWith('.md') || name.endsWith('.json')) published.push(join(outDir, name));
}
const rawDir = join(ROOT, 'demo', 'raw');
for (const name of readdirSync(rawDir)) {
  if (name.endsWith('.txt')) published.push(join(rawDir, name));
}

for (const file of published) {
  const text = readFileSync(file, 'utf8');
  for (const phrase of ACCUSATORY) {
    check(
      `${file.replace(ROOT, '.')} does not say "${phrase}"`,
      !text.toLowerCase().includes(phrase),
    );
  }
}

// The lineage sentence itself must be present wherever a creator is named.
for (const file of published) {
  const text = readFileSync(file, 'utf8');
  if (!/creator/i.test(text)) continue;
  if (!/Metadata creator|creator lineage|creator\":/i.test(text)) continue;
  check(
    `${file.replace(ROOT, '.')} never names a creator without saying what it is`,
    /lineage|not evidence/i.test(text),
  );
}

// -- report -----------------------------------------------------------------

console.log('');
console.log('-'.repeat(64));
if (failures.length > 0) {
  console.error(`\n${failures.length} FAILURE(S):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  console.error('\n  A shared creator wallet is not evidence of wrongdoing.\n');
  process.exit(1);
}
console.log('  the creator lineage is reported as a lineage, everywhere');
