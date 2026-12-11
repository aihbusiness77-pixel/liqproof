// test-control-tables.mjs - the control-group tables must be the data.
//
// WHY
//
// The control group is the part of this repository that keeps us honest:
// the same population, the same filters, the same engine, with only the
// ranking changed. It is also four tables of figures that a human typed
// by hand - the band comparison, the identity base rate, the high-band
// peer group and the emptied high-band pools.
//
// And on 2026-12-09 one of them was found to be WRONG: the SLUSD row
// claimed "$0.19" where the chain says "$1.08", a figure copied from the
// row above it. The prose beside the table had the right range; the
// table did not.
//
// A wrong number in a falsifiability table is the worst kind of wrong -
// it makes the tool look worse than it is, in the one place a judge is
// most likely to check. So the tables are RENDERED from the measurement
// files, and this test fails if the committed documents disagree with
// what the renderer produces.
//
// The test also checks the claims the tables make, directly against the
// measurement files, so that a table that is internally consistent but
// says something false still fails.
//
//   node scripts/test-control-tables.mjs
//
// Read-only, offline, no network.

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
console.log('THE CONTROL TABLES ARE THE DATA, NOT A COPY OF IT');
console.log('-'.repeat(68));

const mod = await import(
  pathToFileURL(join(ROOT, 'scripts', 'render-control-tables.mjs')).href
);
const { TABLES, BLOCKS, usdShort, shortMint, ascii, survival, control, highband, verified } = mod;

// ── 1: every document table matches the renderer ────────────────────────────
const TARGETS = [
  { file: 'README.md', tables: ['band', 'identity', 'highband', 'emptied', 'unresolved'] },
  { file: 'docs/HACKATHON-SUBMISSION.md', tables: ['band', 'identity', 'highband'] },
];

for (const target of TARGETS) {
  const path = join(ROOT, target.file);
  check(`${target.file} exists`, existsSync(path));
  if (!existsSync(path)) continue;
  const text = readFileSync(path, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  for (const name of target.tables) {
    const startMarker = `<!-- control-table:${name}:start -->`;
    const endMarker = `<!-- control-table:${name}:end -->`;
    const startAt = text.indexOf(startMarker);
    const endAt = text.indexOf(endMarker);
    if (startAt === -1 || endAt === -1) {
      check(`${target.file} has the ${name} table markers`, false);
      continue;
    }
    const body = text.slice(startAt + startMarker.length, endAt).trim();
    const expected = (BLOCKS[name] ?? TABLES[name]).trim();
    // Line endings are not content. Git restores CRLF on Windows and LF on
    // Linux, and the renderer preserves whatever the file already had, so
    // the comparison is made on the lines, not on the bytes.
    const bodyLines = body.split(/\r?\n/);
    const expectedLines = expected.split(/\r?\n/);
    const same =
      bodyLines.length === expectedLines.length &&
      bodyLines.every((line, i) => line === expectedLines[i]);
    if (same) {
      check(`${target.file} — ${name} table matches the measurement files`, true);
    } else {
      let at = 0;
      while (at < bodyLines.length && at < expectedLines.length && bodyLines[at] === expectedLines[at]) at++;
      check(
        `${target.file} — ${name} table matches the measurement files`,
        false,
        `first difference at line ${at + 1}: document=${JSON.stringify(bodyLines[at])}, data=${JSON.stringify(expectedLines[at])}`,
      );
    }
  }
}

// ── 2: the claims the tables make, checked against the data ─────────────────
{
  // The identity base rate: not one ordinary token is an impersonator.
  const controlImpostors = control.rows.filter(
    (r) => r.identityStatus === 'impersonator',
  ).length;
  const controlN = control.rows.length;
  check(
    `the control group really contains no impersonator (${controlImpostors} of ${controlN})`,
    controlImpostors === 0,
    `${controlImpostors} ordinary token(s) were classified as impersonators`,
  );

  const suspectImpostors = verified.results.filter(
    (r) => r.canonicalStatus === 'impersonator',
  ).length;
  const suspectN = verified.results.length;
  check(
    `every verified suspect is an impersonator (${suspectImpostors} of ${suspectN})`,
    suspectImpostors === suspectN && suspectN > 0,
    `${suspectImpostors} of ${suspectN}`,
  );

  // Every suspect is still accusatory - DRAINED counts.
  const notAccusatory = verified.results.filter(
    (r) => !['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict),
  );
  check(
    'every verified suspect carries an accusatory verdict',
    notAccusatory.length === 0,
    notAccusatory.map((r) => `${r.mint}=${r.verdict}`).join(', '),
  );

  // The honest limit: below $1M the control is emptied at least as often.
  const suspectLow = survival.summary.byClaimedBand.find(
    (b) => b.band === 'under $1M',
  );
  const controlLow = control.summary.strata.find((b) => b.band === 'under $1M');
  check(
    `below $1M the control is emptied at least as often as the suspect cohort (${(controlLow.emptiedPct * 100).toFixed(1)}% vs ${(suspectLow.emptiedPct * 100).toFixed(1)}%)`,
    controlLow.emptiedPct >= suspectLow.emptiedPct,
    'the document must not claim discrimination it does not have',
  );

  // The high band: canonical tokens are funded.
  const hbCanonical = highband.summary.identity.byIdentity.canonical ?? {};
  check(
    `every canonical token in the high band is funded (${hbCanonical.alive} of ${hbCanonical.measured})`,
    hbCanonical.measured > 0 && hbCanonical.alive === hbCanonical.measured,
  );

  // The $50M+ band is empty on both sides.
  const suspectTop = survival.summary.byClaimedBand.find(
    (b) => b.band === '$50M and over',
  );
  const hbTop = highband.summary.strata.find((b) => b.band === '$50M and over');
  check(
    `the $50M+ band is emptied on both sides (${suspectTop.emptied}/${suspectTop.measured} and ${hbTop.emptied}/${hbTop.measured})`,
    suspectTop.emptied === suspectTop.measured && hbTop.emptied === hbTop.measured,
  );
}

// ── 3: the emptied high-band table quotes the chain ────────────────────────
{
  const emptied = highband.rows.filter((r) => r.state === 'emptied');
  const table = TABLES.emptied;
  let allPresent = true;
  for (const r of emptied) {
    const dollars = `$${r.depositedUsd.toFixed(2)}`;
    if (!table.includes(dollars)) {
      allPresent = false;
      check(
        `the emptied table quotes ${dollars} for ${r.baseSymbol}`,
        false,
        'the figure is not in the rendered table',
      );
    }
  }
  if (allPresent) {
    check(
      `the emptied high-band table quotes every on-chain deposit (${emptied.length} pools)`,
      true,
    );
  }

  // The range sentence around the table is generated from the same rows,
  // so the range and the table can never disagree.
  const claimed = emptied.map((r) => r.claimedUsd);
  const deposited = emptied.map((r) => r.depositedUsd);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  check(
    'the range sentence matches the table rows',
    (BLOCKS.emptied ?? '').includes(usdShort(Math.min(...claimed))) &&
      (BLOCKS.emptied ?? '').includes(usdShort(Math.max(...claimed))) &&
      (BLOCKS.emptied ?? '').includes(usdShort(Math.min(...deposited))) &&
      (BLOCKS.emptied ?? '').includes(usdShort(Math.max(...deposited))),
    'the generated range does not cover the table',
  );
  check(
    'the README carries the generated range sentence',
    readme.includes((BLOCKS.emptied ?? '').split('\n')[0].trim()),
    'run `node scripts/render-control-tables.mjs --write`',
  );

  // The homoglyph ticker is written as CODEPOINTS, never as the characters.
  const homoglyph = emptied.find((r) => /[^\x00-\x7F]/.test(r.baseSymbol ?? ''));
  check(
    'a non-ASCII ticker is written as codepoints, never as the raw characters',
    !homoglyph || !table.includes(homoglyph.baseSymbol),
    'the document would itself look like a spoof',
  );
}

// ── 4: the unresolved table says WHY, and never names a counterpart ───────
{
  const unresolved = highband.rows.filter((r) => r.identityStatus === 'unresolved');
  const table = TABLES.unresolved;
  const missing = unresolved.filter((r) => !table.includes(shortMint(r.mint)));
  check(
    `the unresolved table lists every unresolved high-band member (${unresolved.length})`,
    missing.length === 0,
    missing.map((r) => r.baseSymbol).join(', '),
  );
  check(
    'every unresolved row carries a written reason',
    unresolved.every((r) => String(r.identityMethod ?? '').trim().length >= 12),
    unresolved.filter((r) => String(r.identityMethod ?? '').trim().length < 12).map((r) => r.mint).join(', '),
  );
  check(
    'the unresolved table voices every reason',
    unresolved.every((r) => table.includes(ascii(r.identityMethod).trim())),
  );
  check(
    'the unresolved table carries no non-ASCII except the mint abbreviation',
    [...table].every((c) => /[\x20-\x7E\r\n]/.test(c) || c === '\u2026'),
    [...new Set([...table].filter((c) => !/[\x20-\x7E\r\n]/.test(c) && c !== '\u2026'))].join(' '),
  );
  // The point of the table: the pool is measured, the TOKEN is not accused.
  check(
    'every unresolved row still states its measured deposit',
    unresolved.every((r) => table.includes(`$${r.depositedUsd.toFixed(2)}`)),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
