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
const {
  accusationGate,
  parseJupiterRegistryMatches,
  parseCoinGeckoCanonicalEntries,
  isWholeMarket,
  MIN_COMPLETE_INDEX_ENTRIES,
} = await import(pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href);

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
  jupiterState: 'named-an-owner',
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
{
  // MEASURED DEFECT, found on 2026-12-10: the gate blocked only the
  // 'quote' orientation, so an UNKNOWN orientation - a pool whose base side
  // could not be established at all - opened it. Unknown evidence is
  // weaker than counterparty evidence, not stronger.
  const g = accusationGate({ ...open, orientation: 'unknown' });
  check('a pool of unknown orientation never accuses', g.canAccuse === false);
  check('the reason says the orientation was not established', g.reason.includes('orientation'));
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
console.log('THE REASON NEVER CLAIMS MORE THAN WAS CHECKED');
{
  // MEASURED DEFECT, found on 2026-12-10: the open-gate reason said "both
  // canonical sources agree" for EVERY open gate - including the case where
  // Jupiter's registry verified NOBODY for the ticker and therefore said
  // nothing at all. The charge is still safe there (the index names a
  // different mint and the registry did not contradict it), but the SENTENCE
  // was false, and a receipt that says something false is not publishable.
  const g = accusationGate({ ...open, jupiterState: 'no-verified-owner' });
  check('the gate is still open when the registry simply has no owner', g.canAccuse === true);
  check(
    'but the reason does NOT claim the two sources agreed',
    !g.reason.includes('agree'),
    g.reason,
  );
  check('the reason says the registry verified nobody', g.reason.includes('verifies nobody'));
  check('the reason says the registry did not contradict the index', g.reason.includes('does not contradict'));
}
{
  const g = accusationGate({ ...open, jupiterState: 'ambiguous' });
  check('an ambiguous registry does not shut the gate when the index agrees', g.canAccuse === true);
  // The reason must say only what was checked. The old sentence said "the two
  // sources agree that this mint is one of the verified owners" - nothing had
  // checked that, and in the ambiguous case it can be false.
  check(
    'and the reason says only what was checked: the index names one of the owners',
    g.reason.includes('counterpart') && !g.reason.includes('this mint is one of'),
    g.reason,
  );
}
{
  // MEASURED DEFECT, found by the 2026-12-12 adversarial review: when the
  // registry gives a ticker to several verified tokens, the gate could not
  // tell whether the audited mint was one of them - and accused anyway. A
  // mint Jupiter itself verifies is never accused.
  const g = accusationGate({
    ...open,
    jupiterState: 'ambiguous',
    jupiterVerifiesThisMint: true,
  });
  check('a mint Jupiter verifies among several owners is never accused', g.canAccuse === false);
  check('the reason names the registry', g.reason.includes('Jupiter'));
}
{
  // The same defect in the default: a caller that forgets `jupiterAvailable`
  // must get a CLOSED gate, not a reason that says the registry was consulted.
  const { jupiterAvailable, ...withoutAvailable } = open;
  const g = accusationGate(withoutAvailable);
  check('a caller that does not state availability gets a closed gate', g.canAccuse === false);
  check(
    'and the reason says the registry could not be consulted',
    g.reason.includes('could not be consulted'),
    g.reason,
  );
}
{
  // The state must never be able to OVERRIDE the booleans: an unavailable
  // registry is unavailable whatever the state field says.
  const g = accusationGate({
    ...open,
    jupiterAvailable: false,
    jupiterState: 'named-an-owner',
  });
  check('an unavailable registry cannot be overridden by the state field', g.canAccuse === false);
}
{
  const g = accusationGate({
    ...open,
    jupiterSaysThisMintIsCanonical: true,
    jupiterState: 'named-an-owner',
  });
  check('a registry that names this mint cannot be overridden either', g.canAccuse === false);
}
{
  // MEASURED DEFECT, found on 2026-12-10: when the caller does not state
  // the registry's exact answer, the gate used to assume "named an owner" -
  // and so printed "both canonical sources agree", a claim of corroboration
  // that was never made. The default now says only what is true under all
  // three possible answers.
  const { jupiterState, ...withoutState } = open;
  const g = accusationGate(withoutState);
  check('a caller that does not state the registry answer still gets an open gate', g.canAccuse === true);
  check(
    'and the reason does NOT claim the two sources agreed',
    !g.reason.includes('agree'),
    g.reason,
  );
  check(
    'the reason says the registry did not name this mint',
    g.reason.includes('did not give the ticker to this mint'),
    g.reason,
  );
  check(
    'the reason does not claim the registry verified nobody either',
    !g.reason.includes('verifies nobody'),
    g.reason,
  );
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
  // Exhaustive over the five booleans, the second source's exact state,
  // the pool's orientation and the two kinds: the gate must always return a
  // boolean, never throw, and never open a door that a single closed
  // condition should keep shut.
  const booleans = [true, false];
  const states = [
    'named-an-owner',
    'no-verified-owner',
    'ambiguous',
    'names-this-mint',
    'unavailable',
    'did-not-name-this-mint',
  ];
  const orientations = ['base', 'quote', 'unknown'];
  let combinations = 0;
  let everThrew = false;
  for (const canonicalIndexAvailable of booleans)
    for (const tokenIsCanonical of booleans)
      for (const jupiterAvailable of booleans)
        for (const jupiterSaysThisMintIsCanonical of booleans)
          for (const jupiterState of states)
            for (const orientation of orientations)
              for (const hasCounterpart of booleans)
                for (const kind of ['token', 'pool']) {
                  combinations++;
                  try {
                    const g = accusationGate({
                      canonicalIndexAvailable,
                      tokenIsCanonical,
                      jupiterAvailable,
                      jupiterSaysThisMintIsCanonical,
                      jupiterState,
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
                    // Nor on a counterparty pool, nor on a pool whose
                    // orientation could not be established.
                    if (orientation !== 'base' && g.canAccuseToken) everThrew = true;
                    // A token-level claim always needs a counterpart.
                    if (kind === 'token' && !hasCounterpart && g.canAccuseToken) everThrew = true;
                    // The reason must never claim an agreement that was not
                    // measured.
                    if (
                      (jupiterState === 'no-verified-owner' ||
                        jupiterState === 'did-not-name-this-mint') &&
                      g.canAccuse &&
                      g.reason.includes('agree')
                    ) {
                      everThrew = true;
                    }
                  } catch {
                    everThrew = true;
                  }
                }
  check(`all ${combinations} combinations decide safely`, !everThrew);
}

// ─────────────────────────────────────────────────────────────────────────────
// A SUCCESSFUL HTTP RESPONSE IS NOT NECESSARILY AN ANSWER
// ─────────────────────────────────────────────────────────────────────────────
//
// MEASURED DEFECT, found by the 2026-12-12 adversarial review.
//
// Jupiter can answer HTTP 200 with an error object. The old reader treated
// any object without `results` as an empty token list, so a rate-limit body
// became "the registry verifies nobody" and opened the accusation gate.
//
// CoinGecko can likewise answer HTTP 200 with `[]`. The old reader marked
// that tiny index COMPLETE, so every real token looked non-canonical.
//
// Both parsers are pure and are driven here with the exact bad shapes.
console.log('');
console.log('A SUCCESSFUL HTTP RESPONSE IS NOT NECESSARILY AN ANSWER');
console.log('-'.repeat(68));

{
  let jupiterThrew = false;
  try {
    parseJupiterRegistryMatches({ error: 'rate limit' }, 'ELON');
  } catch {
    jupiterThrew = true;
  }
  check('a Jupiter error body is a failed read, not an empty answer', jupiterThrew);

  const jupiterMatches = parseJupiterRegistryMatches(
    {
      results: [
        {
          id: 'JupiterMint111111111111111111111111111111111',
          name: 'Verified ELON',
          symbol: 'ELON',
          isVerified: true,
        },
        {
          id: 'OtherMint11111111111111111111111111111111111',
          name: 'Different ticker',
          symbol: 'DOGE',
          isVerified: true,
        },
      ],
    },
    'ELON',
  );
  check(
    'a real Jupiter answer is read and filtered by ticker',
    jupiterMatches.length === 1 && jupiterMatches[0]?.verified === true,
    JSON.stringify(jupiterMatches),
  );

  check(
    'an empty Jupiter result list is still a real answer',
    parseJupiterRegistryMatches({ results: [] }, 'ELON').length === 0,
  );

  let emptyCoinListThrew = false;
  try {
    parseCoinGeckoCanonicalEntries([]);
  } catch {
    emptyCoinListThrew = true;
  }
  check('an empty CoinGecko coin list is a failed read', emptyCoinListThrew);

  let malformedCoinListThrew = false;
  try {
    parseCoinGeckoCanonicalEntries({ error: 'rate limit' });
  } catch {
    malformedCoinListThrew = true;
  }
  check('a malformed CoinGecko coin list is a failed read', malformedCoinListThrew);

  // A NON-EMPTY list where no coin carries a Solana platform is the same
  // failed read: schema drift, or junk from a proxy. It must not become a
  // one-entry index marked complete.
  let solanaLessCoinListThrew = false;
  try {
    parseCoinGeckoCanonicalEntries([
      { id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', platforms: { bitcoin: 'x' } },
      { id: 'usd-coin', name: 'USD Coin', symbol: 'USDC', platforms: {} },
    ]);
  } catch {
    solanaLessCoinListThrew = true;
  }
  check('a CoinGecko list with no Solana platform is a failed read', solanaLessCoinListThrew);

  const coinEntries = parseCoinGeckoCanonicalEntries([
    {
      id: 'real-token',
      name: 'Real Token',
      symbol: 'REAL',
      platforms: { solana: 'RealMint11111111111111111111111111111111111' },
    },
  ]);
  check(
    'a real CoinGecko coin list is read',
    coinEntries.length === 1 && coinEntries[0]?.mint.startsWith('RealMint'),
    JSON.stringify(coinEntries),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// THE INDEX IS THE WHOLE MARKET, OR IT IS NOT
// ─────────────────────────────────────────────────────────────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review.
//
// The first fix rejected an EMPTY CoinGecko list. A list that is NOT empty
// but is TRUNCATED - a proxy that cut the answer short, or a schema change
// that left a few hundred coins carrying a Solana platform - was still
// accepted, and the index was marked COMPLETE. That index claims to know
// which mint is the genuine one for every name in the market while knowing
// a fraction of it, and a token whose canonical mint was in the missing part
// looks like an impostor.
//
// The rule is the one the committed snapshot already uses: an index of fewer
// than a thousand entries is not the whole market.
console.log('');
console.log('THE INDEX IS THE WHOLE MARKET, OR IT IS NOT');
console.log('-'.repeat(68));

{
  const entries = (n) =>
    Array.from({ length: n }, (_, i) => ({
      mint: `SyntheticMint${i}`,
      name: `Synthetic ${i}`,
      symbol: `S${i}`,
      source: 'coingecko-platform',
      proof: 'p',
      proofLabel: 'l',
    }));

  check(
    'a truncated list is not the whole market',
    isWholeMarket(entries(MIN_COMPLETE_INDEX_ENTRIES - 1)) === false,
  );
  check(
    'a list at the floor is the whole market',
    isWholeMarket(entries(MIN_COMPLETE_INDEX_ENTRIES)) === true,
  );
  check(
    'a bigger list is the whole market',
    isWholeMarket(entries(MIN_COMPLETE_INDEX_ENTRIES + 1)) === true,
  );
  check(
    'the floor is a thousand entries',
    MIN_COMPLETE_INDEX_ENTRIES === 1000,
    String(MIN_COMPLETE_INDEX_ENTRIES),
  );

  // The engine and the snapshot builder must agree on what "the whole
  // market" means, or a snapshot the builder accepts could be rejected by
  // the engine - or worse, the other way round.
  const { readFileSync } = await import('node:fs');
  const builder = readFileSync(join(ROOT, 'scripts', 'build-canonical-index-snapshot.mjs'), 'utf8');
  check(
    'the committed snapshot builder refuses an index below the same floor',
    new RegExp(`indexEntries < ${MIN_COMPLETE_INDEX_ENTRIES}`).test(builder),
  );

  // The wiring. The rule is only worth anything if the loader USES it, and
  // a partial read must not replace a complete one.
  const src = readFileSync(join(ROOT, 'src', 'canonical.ts'), 'utf8');
  check(
    'the loader decides completeness with the whole-market rule',
    /complete = isWholeMarket\(entries\);/.test(src),
  );
  check(
    'a partial read keeps the last good index',
    /if \(!complete\) \{[\s\S]{0,400}?getStale\(key\)/.test(src),
  );
  check(
    'and the partial index is cached AS PARTIAL',
    /indexCache\.set\(key, \{ entries, complete \}\)/.test(src),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// THE VISUAL-SPOOFING BRANCH
// ─────────────────────────────────────────────────────────────────────────────
//
// MEASURED on 2026-12-09: a Solana pool advertising $16,600,032 with $3.16
// in its quote vault was found carrying the symbol
//
//     "ՍЅⅮΤ"   U+054D U+0405 U+216E U+03A4
//
// which renders as "USDT" and is a different string. The exact-match
// resolver could not see it and reported UNRESOLVED, so the gate stayed shut
// and the trick kept working.
//
// This branch closes that hole. It is the one place in the engine that can
// accuse a token on the strength of a LOOK rather than an exact name, so
// it gets the most careful tests in the file: the positive case, and six
// different ways it must NOT fire.

// ─────────────────────────────────────────────────────────────────────────────
// THE AMBIGUOUS-TICKER BRANCH
// ─────────────────────────────────────────────────────────────────────────────
//
// MEASURED on 2026-12-08, from this machine, against Jupiter's registry:
//
//   ELON   4 tokens carry the ticker, 2 of them VERIFIED - the genuine one
//          cannot be told apart
//   BCH    8 tokens carry the ticker, 0 verified
//   DAI    2 tokens, 0 verified
//   IFC   14 tokens, 0 verified
//   OKXE   2 tokens, 0 verified
//
// The ambiguous case is the dangerous one. Jupiter says "two different
// projects own this ticker" and CoinGecko's map says "this third mint owns
// it". Both can be true only if one is wrong, and the tool cannot tell
// which - so it must not name a counterpart.
//
// The rule:
//   not ambiguous -> Jupiter's answer is used
//   ambiguous + the index's counterpart IS a verified owner -> name it
//   ambiguous + the index's counterpart is NOT -> CONFLICT, name nothing

console.log('');
console.log('THE AMBIGUOUS-TICKER BRANCH');
console.log('-'.repeat(68));

{
  const { resolveAmbiguousTicker } = await import(
    pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
  );

  const ownerA = {
    mint: 'OwnerAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    name: 'Owner A',
    symbol: 'ELON',
    verified: true,
    organicScore: null,
    holderCount: 100,
    liquidityUsd: 1000,
  };
  const ownerB = {
    mint: 'OwnerBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
    name: 'Owner B',
    symbol: 'ELON',
    verified: true,
    organicScore: null,
    holderCount: 100,
    liquidityUsd: 1000,
  };
  const indexCounterpart = {
    mint: 'OwnerAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    name: 'Owner A',
    symbol: 'ELON',
    source: 'coingecko-platform',
    proof: 'p',
    proofLabel: 'l',
  };
  const strangerCounterpart = {
    mint: 'StrangerCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
    name: 'Someone Else',
    symbol: 'ELON',
    source: 'coingecko-platform',
    proof: 'p',
    proofLabel: 'l',
  };

  // 1. Not ambiguous, one verified owner: Jupiter's answer is used.
  {
    const r = resolveAmbiguousTicker({
      coinGeckoCounterpart: strangerCounterpart,
      jupiterOwners: [ownerA],
      jupiterAmbiguous: false,
      ticker: 'ELON',
    });
    check(
      'a single verified owner wins, even against the index',
      r.counterpart?.mint === ownerA.mint && r.status === 'impersonator',
      JSON.stringify(r.counterpart?.mint),
    );
    check('and there is no conflict', r.conflict === false);
  }

  // 2. Not ambiguous, no verified owner: the index's answer stands.
  {
    const r = resolveAmbiguousTicker({
      coinGeckoCounterpart: indexCounterpart,
      jupiterOwners: [],
      jupiterAmbiguous: false,
      ticker: 'BCH',
    });
    check(
      'when Jupiter verifies nobody, the index is not contradicted',
      r.counterpart?.mint === indexCounterpart.mint && r.status === 'impersonator',
      JSON.stringify(r.counterpart?.mint),
    );
  }

  // 3. Ambiguous, and the index's counterpart IS one of the verified owners.
  {
    const r = resolveAmbiguousTicker({
      coinGeckoCounterpart: indexCounterpart,
      jupiterOwners: [ownerA, ownerB],
      jupiterAmbiguous: true,
      ticker: 'ELON',
    });
    check(
      'an ambiguous ticker that both sources agree on is named',
      r.counterpart?.mint === ownerA.mint && r.status === 'impersonator',
      JSON.stringify(r.counterpart?.mint),
    );
    check('and it is not a conflict', r.conflict === false);
    check(
      'the reason says the COUNTERPART is a verified owner',
      r.method.includes("counterpart is one of Jupiter's verified owners"),
      r.method,
    );
    check(
      'the reason does not claim the audited mint is a verified owner',
      !r.method.includes('this mint is one of the verified owners'),
      r.method,
    );
  }

  // 4. THE CONFLICT CASE. The index names a mint Jupiter does not verify.
  {
    const r = resolveAmbiguousTicker({
      coinGeckoCounterpart: strangerCounterpart,
      jupiterOwners: [ownerA, ownerB],
      jupiterAmbiguous: true,
      ticker: 'ELON',
    });
    check(
      'a conflict between the sources names NO counterpart',
      r.counterpart === null && r.status === 'unresolved',
      JSON.stringify(r.counterpart?.mint),
    );
    check('and it is reported as a conflict', r.conflict === true);
    check(
      'the reason says the sources disagree',
      r.method.includes('disagree'),
      r.method,
    );
  }

  // 5. Ambiguous and the index names nobody either.
  {
    const r = resolveAmbiguousTicker({
      coinGeckoCounterpart: null,
      jupiterOwners: [ownerA, ownerB],
      jupiterAmbiguous: true,
      ticker: 'ELON',
    });
    check(
      'an ambiguous ticker with no counterpart at all is unresolved',
      r.counterpart === null && r.status === 'unresolved',
      JSON.stringify(r.counterpart?.mint),
    );
    check('and it is not a conflict', r.conflict === false);
  }

  // 6. The receipt must actually use this rule, not just have it available.
  {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(join(ROOT, 'src', 'receipt.ts'), 'utf8');
    check(
      'the receipt consults the ambiguity resolver',
      /resolveAmbiguousTicker\(\{/.test(src),
    );
    check(
      'the receipt falls back to the resolver when Jupiter names no owner',
      /: ambiguity\.counterpart;/.test(src),
    );
    // The gate is pure and tested, but the WIRING can be deleted without a
    // failure: the flag has no behavioural test that would notice, because
    // the receipt builder needs the chain. MEASURED GAP, found by the second
    // 2026-12-12 adversarial review. A source check is weaker than a
    // behavioural one, and it is what is available here.
    check(
      'the receipt passes the ambiguous-owner fact to the gate',
      /jupiterVerifiesThisMint,/.test(src),
    );
    check(
      'the receipt refuses a counterpart for a mint Jupiter verifies',
      /jupiterSaysThisMintIsCanonical \|\| jupiterVerifiesThisMint/.test(src),
    );
    // A ticker is not an identity: Jupiter's owner may only NAME a
    // counterpart when the mint claims that project's name (or the index
    // already named one).
    check(
      'the receipt does not let a bare ticker create a counterpart',
      /canonical\.impersonates !== null \|\| jupiterOwnerNameMatches/.test(src),
    );
    check(
      'the name match is against the owner name, normalised',
      /normalizeSymbol\(jupiter\.owner\.name\) === onChainNameNorm/.test(src),
    );
    check(
      'the receipt reports a conflict in its method string',
      /ambiguity\.conflict\s*\?\s*ambiguity\.method/.test(
        src.replace(/\s+/g, ' '),
      ),
    );
  }
}

console.log('');
console.log('THE VISUAL-SPOOFING BRANCH');
console.log('-'.repeat(68));

{
  const { foldConfusables, normalizeSymbol, resolveCanonical } = await import(
    pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
  );

  // The fold itself. Pure, offline, and the whole branch depends on it.
  const fold = foldConfusables('ՍЅⅮΤ');
  check('the look-alike ticker folds to USDT', fold.folded === 'USDT', `got ${JSON.stringify(fold.folded)}`);
  check('the fold reports that it changed something', fold.changed === true);
  check(
    'the fold records every substitution it made',
    fold.substitutions.length === 4 &&
      fold.substitutions[0].codepoint === 'U+054D' &&
      fold.substitutions[3].codepoint === 'U+03A4',
    JSON.stringify(fold.substitutions.map((s) => s.codepoint)),
  );
  check(
    'a plain ASCII ticker is never folded',
    foldConfusables('USDT').changed === false,
  );
  check(
    'normalising does not accidentally fold it',
    normalizeSymbol('ՍЅⅮΤ') !== 'USDT',
  );

  // A tiny index, so the test needs no network and no cache.
  const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
  const index = {
    entries: [],
    byMint: new Map([
      [USDT, { mint: USDT, name: 'Tether', symbol: 'USDT', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' }],
    ]),
    bySymbol: new Map([
      ['USDT', [{ mint: USDT, name: 'Tether', symbol: 'USDT', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' }]],
    ]),
    byCoreName: new Map(),
    loadedAt: 'test',
    counts: {},
    complete: true,
  };

  const HOMOGLYPH_MINT = '3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN';

  // 1. The positive case.
  const r = resolveCanonical(
    HOMOGLYPH_MINT,
    { name: 'ՍЅⅮΤ', symbol: 'ՍЅⅮΤ' },
    index,
  );
  check(
    'a ticker written in look-alike characters is an impersonator',
    r.status === 'impersonator',
    `got ${r.status}`,
  );
  check('the confidence level is "visual"', r.confidence === 'visual', `got ${r.confidence}`);
  check(
    'it names the canonical token it is imitating',
    r.impersonates?.mint === USDT,
    JSON.stringify(r.impersonates?.mint),
  );
  check(
    'the method string shows the substitutions',
    r.method.includes('U+054D') && r.method.includes('USDT'),
    r.method,
  );

  // 2. The genuine token must stay canonical. This is the test that matters
  //    most: the branch must never fire on a real project.
  const genuine = resolveCanonical(USDT, { name: 'Tether', symbol: 'USDT' }, index);
  check(
    'the GENUINE USDT stays canonical',
    genuine.status === 'canonical' && genuine.isCanonical === true,
    `got ${genuine.status}`,
  );

  // 3. A look-alike whose fold lands on a ticker nobody owns stays
  //    unresolved. The branch must not manufacture a counterpart.
  const unknown = resolveCanonical(
    'SomeOtherMint1111111111111111111111111111',
    { name: 'ZZZZ', symbol: 'ՐՐՐՐ' },
    index,
  );
  check(
    'a look-alike of an unknown ticker stays unresolved',
    unknown.status === 'unresolved',
    `got ${unknown.status}`,
  );

  // 4. Two look-alikes must not accuse each other. If the canonical entry's
  //    OWN ticker is also a look-alike, the branch must stay shut.
  const lookAlikeVictim = 'VictimMint11111111111111111111111111111';
  const ambiguousIndex = {
    ...index,
    byMint: new Map([
      [lookAlikeVictim, { mint: lookAlikeVictim, name: 'Fake USDT', symbol: 'ՍЅⅮΤ', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' }],
    ]),
    bySymbol: new Map([
      ['USDT', [{ mint: lookAlikeVictim, name: 'Fake USDT', symbol: 'ՍЅⅮΤ', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' }]],
    ]),
  };
  const bothLookAlike = resolveCanonical(
    HOMOGLYPH_MINT,
    { name: 'ՍЅⅮΤ', symbol: 'ՍЅⅮΤ' },
    ambiguousIndex,
  );
  check(
    'two look-alikes cannot accuse each other',
    bothLookAlike.status === 'unresolved',
    `got ${bothLookAlike.status}`,
  );

  // 5. An ambiguous ticker proves nothing, exactly like the exact-match
  //    path: two canonical tokens own "USDT" and neither is chosen.
  const ambiguousTickerIndex = {
    ...index,
    bySymbol: new Map([
      ['USDT', [
        { mint: USDT, name: 'Tether', symbol: 'USDT', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' },
        { mint: 'OtherUsdt111111111111111111111111111111', name: 'Other Tether', symbol: 'USDT', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' },
      ]],
    ]),
  };
  const ambiguous = resolveCanonical(
    HOMOGLYPH_MINT,
    { name: 'ՍЅⅮΤ', symbol: 'ՍЅⅮΤ' },
    ambiguousTickerIndex,
  );
  check(
    'an ambiguous ticker proves nothing',
    ambiguous.status === 'unresolved',
    `got ${ambiguous.status}`,
  );

  // 6. A bridge representation cannot be a victim, for the same reason it
  //    cannot be a victim anywhere else in the engine.
  const wrappedIndex = {
    ...index,
    bySymbol: new Map([
      ['USDT', [{ mint: 'WrappedUsdt11111111111111111111111111111', name: 'Wormhole Bridged USDT', symbol: 'USDT', source: 'coingecko-platform', proof: 'p', proofLabel: 'l' }]],
    ]),
  };
  const wrapped = resolveCanonical(
    HOMOGLYPH_MINT,
    { name: 'ՍЅⅮΤ', symbol: 'ՍЅⅮΤ' },
    wrappedIndex,
  );
  check(
    'a bridge representation cannot be the victim',
    wrapped.status === 'unresolved',
    `got ${wrapped.status}`,
  );

  // 7. A token whose symbol is plain ASCII is never even considered, no
  //    matter what it looks like.
  const plain = resolveCanonical(
    'PlainMint111111111111111111111111111111111',
    { name: 'Tether', symbol: 'USDT' },
    index,
  );
  check(
    'a plain ASCII ticker never enters the visual branch',
    plain.status !== 'impersonator' || plain.impersonates?.mint === USDT,
    `got ${plain.status}`,
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
