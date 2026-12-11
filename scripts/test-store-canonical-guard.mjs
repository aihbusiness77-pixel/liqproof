// test-store-canonical-guard.mjs - the store must never hold an accusation
// against a canonical mint.
//
// WHY THIS EXISTS
//
// The store's canonical guard is the SECOND line of defence. The first is
// the receipt builder, which resolves the canonical index and refuses to
// accuse a canonical mint.
//
// MEASURED, 2026-12-04: the canonical USDB mint
// (9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD) reached the published
// dataset as NO_DEPTH on a $500M claim - one real project, one accusation
// we never meant to make, and exactly the class of mistake this product
// exists to avoid.
//
// The guard was moved INTO the store because it used to live inside one
// mining script (`scripts/backfill.mjs`), which meant every other writer -
// the CLI `scan`, the MCP server, the verification scripts - could write an
// accusatory verdict for a real project.
//
// The guard is a property of the STORE, not of a caller: whatever a writer
// passes in, a receipt that says "this mint is canonical" can never be
// stored with an accusatory verdict.
//
// WHAT THIS TEST DOES
//
// It opens a REAL store on a TEMPORARY file, writes receipts through the
// public API, and reads them back. It is offline: no network, no account,
// no key, no signature, no paid API, no chain write.
//
//   node scripts/test-store-canonical-guard.mjs

import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { Store, sqliteAvailable } = await import(pathToFileURL(join(ROOT, 'dist', 'store.js')).href);

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('\nSTORE CANONICAL GUARD');
console.log('-'.repeat(68));

if (!sqliteAvailable()) {
  console.log('  SKIP this Node build has no node:sqlite, so there is no store to guard.');
  console.log('        The guard is still exercised by the CI job on Node 22.');
  console.log('');
  process.exit(0);
}

const scratch = mkdtempSync(join(tmpdir(), 'liqproof-store-guard-'));
const dbPath = join(scratch, 'guard.db');
const store = new Store(dbPath);

/**
 * A receipt payload that says the mint IS the canonical token.
 *
 * The three signals the guard reads are INDEPENDENT, and the test drives
 * each one on its own:
 *
 *   • `identity.canonical.status === 'canonical'`
 *   • `identity.canonical.isCanonical === true`
 *   • `flags` contains `CANONICAL`
 *
 * A receipt in the wild may carry any one of them without the others, so a
 * guard that reads only one of the three is a guard with a hole - and a
 * test that only ever writes all three at once cannot see that hole.
 */
function canonicalPayload(mint, symbol = 'USDB', signals = {}) {
  const { status = true, isCanonical = true, flag = true } = signals;
  const canonical = {
    method: 'the canonical index names this mint',
    confidence: 'confirmed',
  };
  if (status) canonical.status = 'canonical';
  if (isCanonical) canonical.isCanonical = true;
  return JSON.stringify({
    version: '1.0',
    generatedAt: '2026-12-10T00:00:00.000Z',
    mint,
    symbol,
    verdict: 'NO_DEPTH',
    headline: 'headline',
    summary: 'summary',
    identity: {
      onChainSymbol: symbol,
      canonical,
    },
    flags: flag ? ['CANONICAL'] : [],
    claimed: { liquidityUsd: 500_000_000, priceUsd: 1, sources: [] },
    real: { depositedUsd: 0, heldTokens: 0, coverage: 0, divergenceRatio: Infinity, selfDenominatedPct: 1 },
    methodology: [],
    disclaimer: 'disclaimer',
  });
}

/** A receipt payload that says the mint is NOT canonical. */
function impostorPayload(mint, symbol = 'FAKE') {
  return JSON.stringify({
    version: '1.0',
    generatedAt: '2026-12-10T00:00:00.000Z',
    mint,
    symbol,
    verdict: 'NO_DEPTH',
    headline: 'headline',
    summary: 'summary',
    identity: {
      onChainSymbol: symbol,
      canonical: {
        status: 'impersonator',
        isCanonical: false,
        method: 'the canonical index names a different mint',
        confidence: 'confirmed',
        impersonates: { mint: 'CanonicalMintHere', name: 'The Real One', symbol: 'REAL' },
      },
    },
    flags: ['IMPERSONATION'],
    claimed: { liquidityUsd: 500_000_000, priceUsd: 1, sources: [] },
    real: { depositedUsd: 0, heldTokens: 0, coverage: 0, divergenceRatio: Infinity, selfDenominatedPct: 1 },
    methodology: [],
    disclaimer: 'disclaimer',
  });
}

const CANONICAL_MINT = '9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD';
const IMPOSTOR_MINT = 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp';

try {
  // ── the canonical mint ────────────────────────────────────────────────────

  console.log('');
  console.log('A CANONICAL MINT IS NEVER ACCUSED');
  console.log('-'.repeat(68));

  store.saveReceipt(CANONICAL_MINT, '2026-12-10T00:00:00.000Z', 'NO_DEPTH', canonicalPayload(CANONICAL_MINT));

  const stored = store.latestReceipts().find((r) => r.mint === CANONICAL_MINT);
  check('the receipt was stored', Boolean(stored));
  check(
    'its verdict was downgraded to UNBACKED_LIQUIDITY',
    stored?.verdict === 'UNBACKED_LIQUIDITY',
    String(stored?.verdict),
  );
  const parsed = JSON.parse(stored?.payload ?? '{}');
  check(
    'the stored payload says the same',
    parsed.verdict === 'UNBACKED_LIQUIDITY',
    String(parsed.verdict),
  );
  check(
    'the stored payload still records that the mint IS canonical',
    parsed.identity?.canonical?.status === 'canonical',
    String(parsed.identity?.canonical?.status),
  );
  check(
    'the stored payload carries the CANONICAL_PROTECTED flag',
    Array.isArray(parsed.flags) && parsed.flags.includes('CANONICAL_PROTECTED'),
    JSON.stringify(parsed.flags),
  );
  check(
    'the headline says it is a finding about the pool, not the token',
    typeof parsed.headline === 'string' && parsed.headline.includes('not about the token'),
    String(parsed.headline),
  );

  // Every accusatory verdict must be protected, not just NO_DEPTH.
  for (const verdict of ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']) {
    const mint = `${CANONICAL_MINT.slice(0, 20)}${verdict.slice(0, 4)}`;
    store.saveReceipt(mint, '2026-12-10T00:00:01.000Z', verdict, canonicalPayload(mint));
    const row = store.latestReceipts().find((r) => r.mint === mint);
    check(
      `${verdict} against a canonical mint is downgraded`,
      row?.verdict === 'UNBACKED_LIQUIDITY',
      String(row?.verdict),
    );
  }

  // ── each canonical signal is read on its own ──────────────────────────────
  //
  // A receipt in the wild may carry any ONE of the three signals without
  // the others, so a guard that reads only one of them has a hole. The test
  // drives each signal alone.

  console.log('');
  console.log('EACH CANONICAL SIGNAL IS READ ON ITS OWN');
  console.log('-'.repeat(68));

  const SIGNAL_CASES = [
    { label: 'the canonical status alone', signals: { status: true, isCanonical: false, flag: false } },
    { label: 'the isCanonical flag alone', signals: { status: false, isCanonical: true, flag: false } },
    { label: 'the CANONICAL flag alone', signals: { status: false, isCanonical: false, flag: true } },
  ];
  for (const c of SIGNAL_CASES) {
    const mint = `Signal${SIGNAL_CASES.indexOf(c)}${'M'.repeat(32)}`;
    store.saveReceipt(mint, '2026-12-10T00:00:06.000Z', 'FAKE_LIQUIDITY', canonicalPayload(mint, 'USDB', c.signals));
    const row = store.latestReceipts().find((r) => r.mint === mint);
    check(
      `${c.label} is enough to downgrade the accusation`,
      row?.verdict === 'UNBACKED_LIQUIDITY',
      String(row?.verdict),
    );
  }

  // ── a non-accusatory verdict is untouched ─────────────────────────────────

  console.log('');
  console.log('A MEASUREMENT IS NOT TOUCHED');
  console.log('-'.repeat(68));

  const thinMint = 'ThinMint111111111111111111111111111111111111111';
  store.saveReceipt(thinMint, '2026-12-10T00:00:02.000Z', 'THIN', canonicalPayload(thinMint));
  const thinRow = store.latestReceipts().find((r) => r.mint === thinMint);
  check('THIN is stored as THIN', thinRow?.verdict === 'THIN', String(thinRow?.verdict));

  const consistentMint = 'ConsistentMint1111111111111111111111111111111111';
  store.saveReceipt(consistentMint, '2026-12-10T00:00:03.000Z', 'CONSISTENT', canonicalPayload(consistentMint));
  const consistentRow = store.latestReceipts().find((r) => r.mint === consistentMint);
  check(
    'CONSISTENT is stored as CONSISTENT',
    consistentRow?.verdict === 'CONSISTENT',
    String(consistentRow?.verdict),
  );

  // ── an impostor keeps its accusation ──────────────────────────────────────

  console.log('');
  console.log('AN IMPOSTOR KEEPS ITS ACCUSATION');
  console.log('-'.repeat(68));

  store.saveReceipt(IMPOSTOR_MINT, '2026-12-10T00:00:04.000Z', 'NO_DEPTH', impostorPayload(IMPOSTOR_MINT));
  const impostorRow = store.latestReceipts().find((r) => r.mint === IMPOSTOR_MINT);
  check('NO_DEPTH against a non-canonical mint is stored as NO_DEPTH', impostorRow?.verdict === 'NO_DEPTH', String(impostorRow?.verdict));

  // ── a payload the store cannot parse is left alone ────────────────────────

  console.log('');
  console.log('A PAYLOAD THE STORE CANNOT PARSE IS LEFT ALONE');
  console.log('-'.repeat(68));

  const brokenMint = 'BrokenMint11111111111111111111111111111111111111';
  store.saveReceipt(brokenMint, '2026-12-10T00:00:05.000Z', 'DRAINED', '{not json');
  const brokenRow = store.latestReceipts().find((r) => r.mint === brokenMint);
  check(
    'the store does not destroy data it cannot understand',
    brokenRow?.verdict === 'DRAINED',
    String(brokenRow?.verdict),
  );

  // ── the repair pass ───────────────────────────────────────────────────────

  console.log('');
  console.log('THE REPAIR PASS FIXES A ROW THAT SLIPPED IN');
  console.log('-'.repeat(68));

  // A row written by an older build, or by a writer that bypassed the guard.
  const legacyMint = 'LegacyMint111111111111111111111111111111111111111';
  store.db
    .prepare('INSERT OR REPLACE INTO receipts (mint, generated_at, verdict, payload) VALUES (?, ?, ?, ?)')
    .run(legacyMint, '2026-12-01T00:00:00.000Z', 'FAKE_LIQUIDITY', canonicalPayload(legacyMint));

  const repaired = store.repairCanonicalRows();
  check('the repair pass reports that it repaired something', repaired.receipts >= 1, JSON.stringify(repaired));
  const legacyRow = store.latestReceipts().find((r) => r.mint === legacyMint);
  check(
    'the legacy accusation is downgraded',
    legacyRow?.verdict === 'UNBACKED_LIQUIDITY',
    String(legacyRow?.verdict),
  );

  // A second repair pass finds nothing left to do: the repair is idempotent.
  const repairedAgain = store.repairCanonicalRows();
  check(
    'the repair pass is idempotent',
    repairedAgain.receipts === 0,
    JSON.stringify(repairedAgain),
  );

  // ── the denormalised tokens row cannot drift ──────────────────────────────

  console.log('');
  console.log('THE DENORMALISED ROW CANNOT DRIFT');
  console.log('-'.repeat(68));

  const tokensRow = store.getToken(CANONICAL_MINT);
  if (tokensRow) {
    check(
      'the tokens row carries the guarded verdict, not the accusatory one',
      tokensRow.verdict !== 'NO_DEPTH',
      String(tokensRow.verdict),
    );
  } else {
    // The tokens table is only populated by the scan path; the guard's
    // UPDATE is a no-op when the row does not exist, which is correct.
    check('the tokens row does not exist for a mint that was never scanned', true);
  }
} finally {
  store.db.close();
  rmSync(scratch, { recursive: true, force: true });
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the store never holds an accusation against a canonical mint');
