// test-identity-coverage.mjs - the safety claim must be MEASURED.
//
// WHY
//
// LIQPROOF says it never accuses a real token. That claim appears in the
// README, in the submission packet and in a lot of prose, and prose is not
// evidence. `data/identity-coverage.json` is the measurement behind it,
// and this test is what stops the measurement from rotting.
//
// The test asserts four things:
//
//   1. the committed file is the current output of the builder, so it
//      cannot drift from the receipts it was computed from;
//   2. no mint that resolves to a CANONICAL token carries an accusatory
//      verdict;
//   3. every token-level accusation names a counterpart - a claim about a
//      token that does not say which token it is a copy of is not
//      checkable;
//   4. the tool withheld at least one adverse finding, and wrote down why.
//      A tool that accuses everything it finds is not being careful, and a
//      tool that never withholds anything is not being measured.
//
//   node scripts/test-identity-coverage.mjs

import { readFileSync, existsSync } from 'node:fs';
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
console.log('THE SAFETY CLAIM IS MEASURED, NOT ASSERTED');
console.log('-'.repeat(68));

const coveragePath = join(ROOT, 'data', 'identity-coverage.json');
check('data/identity-coverage.json exists', existsSync(coveragePath));
if (!existsSync(coveragePath)) {
  console.log('');
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}

const committed = JSON.parse(readFileSync(coveragePath, 'utf8'));

// ── 1: the committed file is the builder's current output ───────────────────
//
// The builder is imported, not re-implemented: the test and the builder
// must never be able to disagree about what "the coverage" means.
{
  const { buildIdentityCoverage } = await import(
    pathToFileURL(join(ROOT, 'scripts', 'build-identity-coverage.mjs')).href
  );
  const fresh = buildIdentityCoverage();
  const strip = (b) => JSON.stringify({ ...b, generatedAt: '' });
  check(
    'the committed file is the builder output, rows and summary',
    strip(fresh) === strip(committed),
    'run `node scripts/build-identity-coverage.mjs` and commit the result',
  );
}

// ── 2: no accusation against a canonical mint ───────────────────────────────
{
  const s = committed.summary ?? {};
  check(
    `no accusation was issued against a canonical mint (${s.accusationsAgainstCanonicalMints})`,
    s.accusationsAgainstCanonicalMints === 0,
    `${s.accusationsAgainstCanonicalMints} row(s) accuse a canonical mint`,
  );

  // The same thing, checked row by row, from the rows themselves rather
  // than from the summary the builder wrote.
  const offenders = (committed.rows ?? []).filter((r) => r.accused && r.isCanonical);
  check(
    'row by row, no canonical mint carries an accusatory verdict',
    offenders.length === 0,
    offenders.map((r) => `${r.mint}=${r.verdict}`).join(', '),
  );
}

// ── 3: every token accusation names a counterpart ───────────────────────────
{
  const s = committed.summary ?? {};
  check(
    `every token accusation resolved a counterpart (${s.tokenAccusationsWithoutAKnownCounterpart} without)`,
    s.tokenAccusationsWithoutAKnownCounterpart === 0,
  );
  check(
    `every token accusation writes the counterpart's name down (${s.tokenAccusationsWithoutANamedCounterpart} without)`,
    s.tokenAccusationsWithoutANamedCounterpart === 0,
  );

  const rows = committed.rows ?? [];
  const tokenAccusations = rows.filter((r) => r.tokenAccused);
  check(
    'there are token accusations to check',
    tokenAccusations.length > 0,
    `${tokenAccusations.length}`,
  );
  const named = tokenAccusations.filter((r) => r.impersonates !== '');
  console.log(
    `       ${tokenAccusations.length} token accusation(s), ${named.length} with the name in this file`,
  );
  console.log(`       counterparts named: ${[...new Set(named.map((r) => r.impersonates))].join(' | ')}`);
}

// ── 4: the tool withholds, and says why ─────────────────────────────────────
{
  const s = committed.summary ?? {};
  check(
    `the tool withheld at least one adverse finding (${s.adverseButWithheld})`,
    s.adverseButWithheld >= 1,
    'a tool that never withholds anything is not being measured',
  );
  const withheld = s.withheldMints ?? [];
  check(
    'every withheld finding carries a written reason',
    withheld.length > 0 && withheld.every((w) => typeof w.reason === 'string' && w.reason.length > 20),
    withheld
      .filter((w) => !w.reason || w.reason.length <= 20)
      .map((w) => w.mint)
      .join(', '),
  );
  console.log('');
  for (const w of withheld) {
    console.log(`       ${w.symbol || w.mint.slice(0, 8)} — ${w.status} — ${w.reason}`);
  }
}

// ── 5: the file says where it came from ────────────────────────────────────
{
  check(
    'the coverage file names its sources',
    Array.isArray(committed.method?.sources) && committed.method.sources.length >= 3,
  );
  check(
    'the coverage file states that it is read-only',
    typeof committed.method?.readOnly === 'string' && committed.method.readOnly.includes('Read-only'),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
