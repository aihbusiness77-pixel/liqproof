// LIQPROOF — safety assertion: a canonical token can never be accused.
//
// WHAT THIS CHECKS
//
//   The published dataset (out/dataset.csv, and the dashboard built from it)
//   may contain an ACCUSATORY verdict — FAKE_LIQUIDITY, DRAINED or
//   NO_DEPTH — only for a mint that is NOT the canonical token.
//
//   For every accusatory row, this script re-derives the canonical answer
//   from scratch, the way an outside reviewer would:
//
//     1. read the mint's OWN Metaplex metadata account (the on-chain name);
//     2. load the canonical index (first-party documentation + CoinGecko's
//        coin→Solana-mint map, both keyless);
//     3. ask the resolver whether this mint IS the canonical token.
//
//   If the answer is "yes, it is canonical", the row is a false accusation
//   and this script FAILS (exit 1). The check does not trust the dataset's
//   own verdict, its flags, or the receipt that produced it — it re-reads
//   the chain and the index.
//
// WHY IT EXISTS
//
//   On 2026-12-04 the canonical USDB mint
//   (9GV3oZL4p5uGFhtSxS4JsyP64Dqvw4ZuvzgX7FzJ7eTD) reached the published
//   dataset as NO_DEPTH on a $500M claim, because the accusation gate in
//   the receipt engine protected FAKE_LIQUIDITY only, and the canonical
//   guard that did exist lived inside one mining script instead of at store
//   time. Both are fixed. This script is the third line of defence: even if
//   a future change opens the gate again, CI goes red before a reviewer can
//   find the mistake.
//
// COST
//
//   Zero. One CoinGecko request for the index (cached for 6h) and one RPC
//   account read per accusatory row — six rows today.
//
// EXIT CODES
//
//   0  the published dataset is clean
//   1  a canonical mint carries an accusatory verdict  (never ship this)

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const ACCUSATORY = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);

// ── the published dataset ────────────────────────────────────────────────────

function readDataset() {
  const raw = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  const header = splitCsv(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsv(line);
    const row = {};
    header.forEach((h, i) => {
      row[h] = cells[i] ?? '';
    });
    return row;
  });
}

/** Minimal RFC-4180 field splitter — the CSV is written by our own exporter. */
function splitCsv(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

// ── the engine's own readers ─────────────────────────────────────────────────

// Windows note: an absolute path is NOT a valid ES module URL. Every import
// has to go through pathToFileURL, or the loader throws
// ERR_UNSUPPORTED_ESM_URL_SCHEME. (The project hit this exact trap before
// in scripts/check-wallet.mjs.)
const { RpcPool } = await import(pathToFileURL(join(ROOT, 'dist', 'rpc.js')).href);
const { loadCanonicalIndex, resolveCanonical, resolveJupiterTicker } = await import(
  pathToFileURL(join(ROOT, 'dist', 'canonical.js')).href
);
const { tokenMetadata } = await import(
  pathToFileURL(join(ROOT, 'dist', 'tokenmeta.js')).href
);

const rows = readDataset();
const accusatory = rows.filter((r) => ACCUSATORY.has((r.verdict ?? '').trim()));

console.log('LIQPROOF SAFETY ASSERTION');
console.log('─'.repeat(64));
console.log(`  published rows        ${rows.length}`);
console.log(`  accusatory rows       ${accusatory.length}`);
console.log(`  checked verdicts      ${[...ACCUSATORY].join(', ')}`);
console.log('');

if (accusatory.length === 0) {
  console.log('  nothing to accuse — the dataset makes no adverse claim.');
  process.exit(0);
}

const rpc = new RpcPool({ verbose: false });
let index = null;
try {
  index = await loadCanonicalIndex();
  console.log(`  canonical index       ${index.entries.length} entries`);
} catch (err) {
  console.error(`  FAIL  could not load the canonical index: ${err.message}`);
  console.error('        Without the index this assertion cannot run, and a');
  console.error('        dataset that accuses without one is not publishable.');
  process.exit(1);
}

// ── THE INDEX MUST BE COMPLETE ───────────────────────────────────────────────
//
// MEASURED DEFECT, found on 2026-12-10. `loadCanonicalIndex` catches a
// network failure INTERNALLY and returns a PARTIAL index (the first-party
// tier only) instead of throwing. The old assertion caught only a thrown
// error, so it ran happily against a partial map - and with a partial map a
// real project's canonical mint is simply MISSING, which is exactly how the
// Bittensor hole was exploited in the first place.
//
// A partial index cannot support the assertion, so the assertion refuses to
// run on one. It fails CLOSED, like every other guard in this project.
if (!index.complete) {
  console.error('  FAIL  the canonical index is PARTIAL.');
  console.error('        Only part of the market map could be read, so a real');
  console.error("        project's canonical mint could be missing from it - which");
  console.error('        is how a real token gets accused. This assertion cannot');
  console.error('        run on a partial index and will not pretend to have run.');
  process.exit(1);
}
if (!index.entries.length) {
  console.error('  FAIL  the canonical index is EMPTY.');
  process.exit(1);
}
console.log('  index completeness    complete (the whole market map was read)');

const violations = [];
const checked = [];
/** Rows whose second source could not be consulted at all. */
const unreachable = [];

for (const row of accusatory) {
  const mint = (row.mint ?? '').trim();
  if (!mint) continue;

  let name = '';
  let symbol = (row.symbol ?? '').trim();
  try {
    const meta = await tokenMetadata(rpc, mint);
    if (meta) {
      name = meta.name ?? '';
      symbol = meta.symbol || symbol;
    }
  } catch {
    // A metadata read that fails does not make the row safe. We fall back to
    // the symbol the dataset carries and let the resolver decide.
  }

  const resolution = resolveCanonical(mint, { name, symbol }, index);

  // ── THE SECOND SOURCE MUST ALSO BE CONSULTED ───────────────────────────────
  //
  // MEASURED DEFECT, found on 2026-12-10. This assertion re-derived the
  // canonical answer from the index alone. The ENGINE, since the Bittensor
  // incident, requires BOTH sources - and the reason is exactly that the
  // index alone can be wrong: CoinGecko's Solana platform map did not carry
  // Bittensor, so the real Bittensor mint was absent from the index and
  // "not in the index" was read as "not canonical".
  //
  // An assertion that checks one source while the engine requires two can
  // pass on a dataset the engine would refuse to produce. It has to ask
  // Jupiter's registry too, and it has to fail CLOSED when that source
  // cannot be reached: an unreachable source is not a source that said
  // yes, so the assertion cannot declare the row safe.
  const jupiter = await resolveJupiterTicker(symbol);
  // The OWNERS list, not the single-owner field: when Jupiter verifies
  // several tokens for a ticker, `owner` is null and `owner?.mint === mint`
  // is false for every one of them - the assertion would declare each of
  // them safe. MEASURED DEFECT, found by the second 2026-12-12 adversarial
  // review, using the repository's own cached Jupiter answers.
  const jupiterNamesThisMint =
    jupiter.owner?.mint === mint || jupiter.owners.some((o) => o.mint === mint);

  checked.push({
    mint,
    symbol,
    verdict: row.verdict,
    status: resolution.status,
    jupiter: jupiter.available
      ? jupiterNamesThisMint
        ? 'names-this-mint'
        : jupiter.owner
          ? 'names-an-owner'
          : jupiter.ambiguous || jupiter.owners.length > 1
            ? 'ambiguous'
            : 'no-verified-owner'
      : 'unavailable',
  });

  if (!jupiter.available) {
    unreachable.push({ mint, symbol, verdict: row.verdict, name, method: jupiter.method });
  }

  if (resolution.status === 'canonical' || resolution.isCanonical) {
    violations.push({
      mint,
      symbol,
      verdict: row.verdict,
      name,
      method: `${resolution.method} (canonical index)`,
    });
    continue;
  }

  if (jupiterNamesThisMint) {
    violations.push({
      mint,
      symbol,
      verdict: row.verdict,
      name,
      method: `${jupiter.method} (Jupiter's token registry)`,
    });
  }
}

console.log('');
for (const c of checked) {
  const mark = c.status === 'canonical' ? 'VIOLATION' : 'ok';
  console.log(
    `  ${mark.padEnd(10)} ${c.mint.slice(0, 44).padEnd(44)} ${c.verdict.padEnd(18)} canonical=${c.status} · jupiter=${c.jupiter}`,
  );
}

console.log('');

if (violations.length > 0) {
  console.error('  FAIL  a canonical mint carries an accusatory verdict:');
  for (const v of violations) {
    console.error(
      `        ${v.mint} (${v.symbol}) → ${v.verdict} · on-chain name "${v.name}" · ${v.method}`,
    );
  }
  console.error('');
  console.error('  A real project was published as fake. Fix the gate, rebuild the');
  console.error('  dataset, and do not publish this until the assertion is green.');
  process.exit(1);
}

// ── THE SECOND SOURCE MUST HAVE ANSWERED ─────────────────────────────────────
//
// The engine refuses to accuse when Jupiter's registry cannot be reached.
// This assertion refuses to PASS in the same situation, for the same
// reason: it cannot declare a row safe on the strength of one source when
// the rule requires two. It says exactly what it could not check.
if (unreachable.length > 0) {
  console.error(`  FAIL  the second canonical source could not be consulted for ${unreachable.length} row(s):`);
  for (const u of unreachable) {
    console.error(`        ${u.mint} (${u.symbol}) → ${u.verdict} · ${u.method}`);
  }
  console.error('');
  console.error("  The engine requires BOTH canonical sources for an accusation. This");
  console.error('  assertion cannot declare a row safe on one source alone, so it fails');
  console.error('  rather than pretending the check was complete. Re-run it when the');
  console.error("  registry is reachable.");
  process.exit(1);
}

console.log(`  PASS  ${checked.length} accusatory rows re-checked against the chain, the`);
console.log('        canonical index and Jupiter\'s token registry — none of them is a');
console.log('        canonical token, and every second-source lookup answered.');
console.log('');
process.exit(0);
