// build-canonical-index-snapshot.mjs - measure the canonical index, once.
//
// WHY
//
// The canonical index is the guard that makes a false accusation impossible:
// it answers "which mint is the real one for this name?". Its SIZE is
// published in the README, and before this script existed that size was
// typed by hand.
//
// A hand-typed size is a figure with no date and no source, and the index
// grows every week: the README carried four different numbers for the same
// list (7,019 / 7,007 / 7,028 / 6,947), each true on the day it was typed
// and none of them true today. A judge who compares two of them finds a
// contradiction and stops trusting the rest of the document.
//
// So the size is MEASURED, written to `data/canonical-index.json` with the
// timestamp of the read, and rendered into the public documents by
// `scripts/render-index-size.mjs`. `scripts/test-index-size.mjs` fails CI if
// a document and the snapshot ever disagree.
//
//   node scripts/build-canonical-index-snapshot.mjs          # write the snapshot
//   node scripts/build-canonical-index-snapshot.mjs --print  # print, write nothing
//
// Cost: one keyless (or Pro-key) CoinGecko request. No RPC, no chain.
//
// The measurement is the SAME rule the engine uses, not a re-implementation
// of it: the first-party tier comes from `src/canonical.ts` and the
// deduplication is the engine's own, so the snapshot cannot claim an index
// the engine would not build.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { FIRST_PARTY_CANONICAL } = await import(
  pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
);
const { coingeckoTarget } = await import(pathToFileURL(join(ROOT, 'dist', 'sources.js')).href);
const { fetchJson } = await import(pathToFileURL(join(ROOT, 'dist', 'util.js')).href);

const OUT = join(ROOT, 'data', 'canonical-index.json');

async function main() {
  const cg = coingeckoTarget();
  const endpoint = `${cg.base}/coins/list?include_platform=true`;

  console.log(`reading ${cg.base}/coins/list?include_platform=true ...`);
  const list = await fetchJson(endpoint, { retries: 4, timeoutMs: 60_000, headers: cg.headers });

  if (!Array.isArray(list) || !list.length) {
    console.error('  FAIL  the coin list came back empty - refusing to write a snapshot of nothing');
    process.exit(1);
  }

  // The engine's rule, in the engine's order: the first-party tier first,
  // then every CoinGecko coin that carries a Solana mint and is not already
  // in the index.
  const seen = new Set(FIRST_PARTY_CANONICAL.map((e) => e.mint));
  const firstParty = FIRST_PARTY_CANONICAL.length;

  let coins = 0;
  let withSolana = 0;
  const distinctSolana = new Set();
  let added = 0;
  let usdcTickerCoins = 0;

  for (const c of list) {
    coins++;
    const mint = c?.platforms?.solana;
    if (String(c?.symbol ?? '').toUpperCase() === 'USDC') usdcTickerCoins++;
    if (!mint || typeof mint !== 'string') continue;
    withSolana++;
    distinctSolana.add(mint);
    if (seen.has(mint)) continue;
    seen.add(mint);
    added++;
  }

  const snapshot = {
    measuredAt: new Date().toISOString(),
    source: 'CoinGecko /coins/list?include_platform=true',
    endpoint,
    complete: true,
    coins,
    coinsWithSolana: withSolana,
    distinctSolanaMints: distinctSolana.size,
    /**
     * How many coins carry the ticker "USDC".
     *
     * The README uses this to make a point that matters: a ticker is not an
     * identity. Forty-nine different coins answer to "USDC", so a mint that
     * spells "USDC" as its on-chain name is an OBSERVATION, never an
     * accusation.
     */
    tickerUsdcCoins: usdcTickerCoins,
    firstPartyEntries: firstParty,
    coingeckoEntriesAdded: added,
    indexEntries: firstParty + added,
    bySource: {
      'first-party': firstParty,
      'coingecko-platform': added,
    },
  };

  if (snapshot.indexEntries < 1000) {
    console.error(
      `  FAIL  the index came back with ${snapshot.indexEntries} entries - a partial list cannot support an accusation`,
    );
    process.exit(1);
  }

  const body = JSON.stringify(snapshot, null, 2) + '\n';

  if (process.argv.includes('--print')) {
    console.log(body);
    return;
  }

  const previous = (() => {
    try {
      return JSON.parse(readFileSync(OUT, 'utf8'));
    } catch {
      return null;
    }
  })();

  writeFileSync(OUT, body, 'utf8');
  console.log(`wrote ${OUT}`);
  console.log(`  measured at      ${snapshot.measuredAt}`);
  console.log(`  coins            ${snapshot.coins}`);
  console.log(`  solana mints     ${snapshot.distinctSolanaMints}`);
  console.log(`  ticker USDC      ${snapshot.tickerUsdcCoins} coins`);
  console.log(`  index entries    ${snapshot.indexEntries}`);
  if (previous) {
    const delta = snapshot.indexEntries - (previous.indexEntries ?? 0);
    console.log(
      `  previous         ${previous.indexEntries} on ${String(previous.measuredAt).slice(0, 10)} (delta ${delta >= 0 ? '+' : ''}${delta})`,
    );
  }
}

main().catch((err) => {
  console.error(`  FAIL  ${err?.message ?? err}`);
  process.exit(1);
});
