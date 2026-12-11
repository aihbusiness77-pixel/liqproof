// test-published-gate.mjs - the published path must check the accusation
// gate before it serves an accusation.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found in the 2026-12-10 audit.
//
// The live engine routes every accusatory verdict through `accusationGate`:
// a canonical mint is never accused, a finding that names the token's own
// market needs a NAMED counterpart, and a source that could not be asked
// blocks the accusation.
//
// The PUBLISHED path did not. It copied the CSV's verdict straight into the
// receipt and served it. A published row is a COMMITTED FILE, and a
// committed file is exactly the thing that can drift - so the path that
// serves it has to check the gate itself rather than trust that the file
// was written by a correct engine.
//
// THE RULE, and it is asymmetric on purpose:
//
//   • POSITIVE evidence of a false accusation blocks it. If the published
//     artefacts resolve the mint to the canonical token, the verdict is
//     downgraded to UNBACKED_LIQUIDITY and the receipt says why.
//   • The ABSENCE of corroboration does not block it. A published row with
//     no detailed resolution beside it is still the measurement the project
//     published, and the CI assertion re-derives every accusatory row from
//     the chain and the index on every push. Silently downgrading a
//     published finding because a second file is missing would make the
//     hosted server disagree with the dataset, which is its own kind of
//     dishonesty.
//
// The token-level rule is the one the engine uses: FAKE_LIQUIDITY and
// NO_DEPTH name the TOKEN's own market, so they need a NAMED counterpart.
// DRAINED is about a pool and a transaction and does not.
//
//   node scripts/test-published-gate.mjs

import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { publishedAccusationGate } = await import(
  pathToFileURL(join(ROOT, 'dist', 'published.js')).href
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

console.log('\nTHE PUBLISHED ACCUSATION GATE');
console.log('-'.repeat(68));

// ── a non-accusatory verdict is never touched ───────────────────────────────

console.log('');
console.log('A MEASUREMENT IS NEVER TOUCHED');
console.log('-'.repeat(68));

for (const verdict of ['CONSISTENT', 'THIN', 'NO_ROUTE', 'UNKNOWN', 'UNBACKED_LIQUIDITY']) {
  const g = publishedAccusationGate({
    verdict,
    canonicalStatus: 'canonical',
    hasNamedCounterpart: false,
  });
  check(
    `${verdict} is served as ${verdict}, even for a canonical mint`,
    g.servedVerdict === verdict && g.downgradedBecause === '',
    `${g.servedVerdict}: ${g.downgradedBecause}`,
  );
}

// ── a canonical mint is never accused ───────────────────────────────────────

console.log('');
console.log('A CANONICAL MINT IS NEVER ACCUSED');
console.log('-'.repeat(68));

for (const verdict of ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']) {
  const g = publishedAccusationGate({
    verdict,
    canonicalStatus: 'canonical',
    hasNamedCounterpart: true,
  });
  check(
    `${verdict} against a canonical mint is downgraded`,
    g.servedVerdict === 'UNBACKED_LIQUIDITY',
    g.servedVerdict,
  );
  check(
    `the ${verdict} downgrade says WHY`,
    g.downgradedBecause.includes('canonical token'),
    g.downgradedBecause,
  );
  check(
    `the ${verdict} downgrade keeps the published verdict on the record`,
    g.publishedVerdict === verdict,
    g.publishedVerdict,
  );
}

// ── a token-level claim needs a NAMED counterpart ───────────────────────────

console.log('');
console.log('A TOKEN-LEVEL CLAIM NEEDS A NAMED COUNTERPART');
console.log('-'.repeat(68));

for (const verdict of ['FAKE_LIQUIDITY', 'NO_DEPTH']) {
  const g = publishedAccusationGate({
    verdict,
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: false,
  });
  check(
    `${verdict} without a named counterpart is downgraded`,
    g.servedVerdict === 'UNBACKED_LIQUIDITY',
    g.servedVerdict,
  );
  check(
    `the ${verdict} downgrade says there is no identity claim`,
    g.downgradedBecause.includes('identity claim'),
    g.downgradedBecause,
  );
}
{
  const g = publishedAccusationGate({
    verdict: 'DRAINED',
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: false,
  });
  check(
    'DRAINED does NOT need a counterpart - it is a fact about a pool and a transaction',
    g.servedVerdict === 'DRAINED',
    g.servedVerdict,
  );
  check(
    'and the gate says so',
    g.checked.some((c) => c.includes('does not need a named counterpart')),
    g.checked.join('; '),
  );
}

// ── an impostor keeps its accusation ────────────────────────────────────────

console.log('');
console.log('AN IMPOSTOR KEEPS ITS ACCUSATION');
console.log('-'.repeat(68));

{
  const g = publishedAccusationGate({
    verdict: 'FAKE_LIQUIDITY',
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: true,
  });
  check('FAKE_LIQUIDITY against an impostor with a counterpart is served', g.servedVerdict === 'FAKE_LIQUIDITY');
  check('and nothing is said about downgrading it', g.downgradedBecause === '');
}
{
  const g = publishedAccusationGate({
    verdict: 'DRAINED',
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: true,
  });
  check('DRAINED against an impostor is served', g.servedVerdict === 'DRAINED');
}
{
  const g = publishedAccusationGate({
    verdict: 'NO_DEPTH',
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: true,
  });
  check('NO_DEPTH against an impostor with a counterpart is served', g.servedVerdict === 'NO_DEPTH');
}

// ── an unresolved identity does not block the published finding ──────────────

console.log('');
console.log('AN UNRESOLVED IDENTITY DOES NOT BLOCK THE PUBLISHED FINDING');
console.log('-'.repeat(68));

{
  // The asymmetry, stated as a test. The published row is the measurement
  // the project published; the CI assertion re-derives every accusatory
  // row from the chain and the index on every push. A missing second file
  // must not make the hosted server disagree with the dataset.
  const g = publishedAccusationGate({
    verdict: 'DRAINED',
    canonicalStatus: 'unresolved',
    hasNamedCounterpart: false,
  });
  check('DRAINED with an unresolved identity is still served', g.servedVerdict === 'DRAINED', g.servedVerdict);
  check(
    'and the gate records that the identity was not resolved',
    g.checked.some((c) => c.includes('do not resolve this mint to the canonical token')),
    g.checked.join('; '),
  );
}
{
  // A token-level claim with an unresolved identity AND no counterpart has
  // no identity claim to make, so it is downgraded - the counterpart rule
  // is about the CLAIM, not about how sure we are.
  const g = publishedAccusationGate({
    verdict: 'FAKE_LIQUIDITY',
    canonicalStatus: 'unresolved',
    hasNamedCounterpart: false,
  });
  check(
    'FAKE_LIQUIDITY with an unresolved identity and no counterpart is downgraded',
    g.servedVerdict === 'UNBACKED_LIQUIDITY',
    g.servedVerdict,
  );
}

// ── the gate says what it checked ───────────────────────────────────────────

console.log('');
console.log('THE GATE SAYS WHAT IT CHECKED');
console.log('-'.repeat(68));

{
  const g = publishedAccusationGate({
    verdict: 'FAKE_LIQUIDITY',
    canonicalStatus: 'impersonator',
    hasNamedCounterpart: true,
  });
  check('it lists the checks it made', g.checked.length >= 3, g.checked.join('; '));
  check(
    'it says the accusation gate applies',
    g.checked.some((c) => c.includes('accusation gate applies')),
    g.checked.join('; '),
  );
  check(
    'it says a named counterpart is published beside the row',
    g.checked.some((c) => c.includes('named canonical counterpart')),
    g.checked.join('; '),
  );
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the published path checks the gate before it serves an accusation');
