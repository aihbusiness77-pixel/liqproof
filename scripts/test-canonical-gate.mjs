// test-canonical-gate.mjs - the accusation gate, pinned branch by branch.
//
// WHY
//
// LIQPROOF makes accusations. The one failure mode that can destroy the
// product is accusing a real project. The gate that prevents it is a pure
// function (`accusationGate` in src/canonical.ts), so every branch can be
// pinned here, offline, with no chain and no network.
//
// The case this test exists for was measured on 2026-12-08: CoinGecko's
// Solana platform map carries 6,967 mints and lists Bittensor with NO
// Solana platform, so the real Bittensor mint
//
//     taoC6xyv2v8tDLcev4uaGUgV4vdQsWJrGft2kcBRrBY
//
// is absent from it. Before the second canonical source existed, "not in
// the index" was read as "not canonical" - and the real Bittensor could
// have been accused. Jupiter's registry has that mint, verified, with
// 11,115 holders.
//
// So the gate must now require BOTH sources, and it must fail CLOSED when
// the second one cannot be reached.
//
//   node scripts/test-canonical-gate.mjs

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { accusationGate } = await import(
  pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
);

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

/**
 * A gate input with everything open: both sources available, both agreeing
 * the mint is an impostor, the pool audited base-side, a named counterpart.
 */
const open = {
  canonicalIndexAvailable: true,
  tokenIsCanonical: false,
  jupiterAvailable: true,
  jupiterSaysThisMintIsCanonical: false,
  orientation: 'base',
  hasCounterpart: true,
  kind: 'token',
};

console.log('THE GATE OPENS');
{
  const g = accusationGate(open);
  check('an impostor with both sources agreeing can be accused', g.canAccuse === true);
  check('and the token-level accusation too', g.canAccuseToken === true);
  check('the reason says why it is allowed', g.reason.includes('agree'));
}

console.log('');
console.log('THE GATE SHUTS ON A REAL PROJECT');
{
  const g = accusationGate({ ...open, tokenIsCanonical: true });
  check('a canonical token is never accused', g.canAccuse === false);
  check('the reason names the canonical token', g.reason.includes('canonical token'));
}
{
  // The regression this whole source exists for.
  const g = accusationGate({ ...open, jupiterSaysThisMintIsCanonical: true });
  check("a mint Jupiter's registry verifies is never accused", g.canAccuse === false);
  check('the reason names the registry', g.reason.includes('Jupiter'));
}
{
  const g = accusationGate({ ...open, orientation: 'quote' });
  check('a counterparty pool never accuses', g.canAccuse === false);
  check('the reason names the counterparty', g.reason.includes('counterparty'));
}

console.log('');
console.log('THE GATE FAILS CLOSED');
{
  const g = accusationGate({ ...open, jupiterAvailable: false });
  check('an unreachable registry blocks the accusation', g.canAccuse === false);
  check('the reason says the source could not be asked', g.reason.includes('could not be consulted'));
}
{
  const g = accusationGate({ ...open, canonicalIndexAvailable: false });
  check('an unloadable index blocks the accusation', g.canAccuse === false);
  check('the reason says the index could not be loaded', g.reason.includes('could not be loaded'));
}

console.log('');
console.log('A NAMED COUNTERPART IS REQUIRED FOR A TOKEN-LEVEL CLAIM');
{
  const g = accusationGate({ ...open, hasCounterpart: false, kind: 'token' });
  check('a token-level claim needs a named counterpart', g.canAccuseToken === false);
  check('the reason says there is no identity claim to make', g.reason.includes('identity claim'));
}
{
  const g = accusationGate({ ...open, hasCounterpart: false, kind: 'pool' });
  check('a pool-level claim does not need one', g.canAccuseToken === true);
}
{
  // The CHILIZ shape: a canonical token whose pool IS unbacked.
  const g = accusationGate({ ...open, tokenIsCanonical: true, hasCounterpart: false });
  check('the canonical token stays a pool finding', g.canAccuse === false);
}

console.log('');
console.log('EVERY COMBINATION IS DECIDED');
{
  // Exhaustive over the five booleans and the two kinds: the gate must
  // always return a boolean, never throw, and never open a door that a
  // single closed condition should keep shut.
  const booleans = [true, false];
  let combinations = 0;
  let everThrew = false;
  for (const canonicalIndexAvailable of booleans)
    for (const tokenIsCanonical of booleans)
      for (const jupiterAvailable of booleans)
        for (const jupiterSaysThisMintIsCanonical of booleans)
          for (const hasCounterpart of booleans)
            for (const kind of ['token', 'pool']) {
              const orientation = kind === 'token' ? 'base' : 'quote';
              combinations++;
              try {
                const g = accusationGate({
                  canonicalIndexAvailable,
                  tokenIsCanonical,
                  jupiterAvailable,
                  jupiterSaysThisMintIsCanonical,
                  orientation,
                  hasCounterpart,
                  kind,
                });
                if (typeof g.canAccuse !== 'boolean' || typeof g.canAccuseToken !== 'boolean') {
                  everThrew = true;
                }
                // A token-level accusation may never be issued when the mint
                // is canonical, whatever else is true.
                if (tokenIsCanonical && g.canAccuseToken) everThrew = true;
                // Nor when the registry says this mint is the genuine one.
                if (jupiterSaysThisMintIsCanonical && g.canAccuseToken) everThrew = true;
                // Nor when a source could not be asked.
                if ((!jupiterAvailable || !canonicalIndexAvailable) && g.canAccuseToken) everThrew = true;
                // Nor on a counterparty pool.
                if (orientation === 'quote' && g.canAccuseToken) everThrew = true;
                // A token-level claim always needs a counterpart.
                if (kind === 'token' && !hasCounterpart && g.canAccuseToken) everThrew = true;
              } catch {
                everThrew = true;
              }
            }
  check(`all ${combinations} combinations decide safely`, !everThrew);
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
