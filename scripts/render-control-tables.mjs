// render-control-tables.mjs - render the control-group tables from the
// committed measurement files.
//
// WHY
//
// The control group is the part of this repository that keeps us honest:
// the same population, the same filters, the same engine, with only the
// ranking changed. It is also four tables of hand-typed figures - the
// band comparison, the identity base rate, the high-band peer group and
// the emptied high-band pools.
//
// And they were WRONG. On 2026-12-09 the rendered table was compared with
// the measurement file and the SLUSD row was found to claim "$0.19" where
// the chain says "$1.08" - a figure copied from the row above it. The
// text beside the table had the right range; the table did not.
//
// A wrong number in a falsifiability table is the worst kind of wrong: it
// is a number that makes the tool look worse than it is, in the one place
// a judge is most likely to check. So the tables are rendered from the
// measurement files, and a CI test fails if the two ever disagree.
//
//   node scripts/render-control-tables.mjs          print the tables
//   node scripts/render-control-tables.mjs --write  rewrite the documents
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The newest dated measurement file that matches a pattern.
 *
 * The studies are dated, so there is more than one file per study and the
 * newest one is the current one. The date is part of the filename, so the
 * newest is also the last in sorted order - and picking it by pattern
 * means a new run does not require editing this script.
 */
function latestDated(pattern) {
  const dir = join(ROOT, 'data');
  const names = readdirSync(dir)
    .filter((n) => pattern.test(n))
    .sort();
  if (names.length === 0) throw new Error(`no file in data/ matches ${pattern}`);
  return `data/${names[names.length - 1]}`;
}

const SURVIVAL = latestDated(/^survival-\d{4}-\d{2}-\d{2}\.json$/);
const CONTROL = latestDated(/^control-sample-\d{4}-\d{2}-\d{2}\.json$/);
const HIGHBAND = latestDated(/^control-highband-\d{4}-\d{2}-\d{2}\.json$/);
const VERIFIED = 'data/verified-impersonators.json';

function readJson(rel) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) throw new Error(`${rel} is missing`);
  return JSON.parse(readFileSync(p, 'utf8'));
}

const survival = readJson(SURVIVAL);
const control = readJson(CONTROL);
const highband = readJson(HIGHBAND);
const verified = readJson(VERIFIED);

/** One decimal place, as a percentage. */
function pct(x) {
  if (x === null || x === undefined || !Number.isFinite(x)) return 'n/a';
  return `${(x * 100).toFixed(1)}%`;
}

/**
 * A ticker that is not plain ASCII is written as its CODEPOINTS.
 *
 * One of the peer-group tokens carries a symbol made of four characters
 * from four different Unicode blocks that render as "USDT" in a monospace
 * font. Writing those characters into a document would make the document
 * itself look like a spoof, so the codepoints are written instead - and a
 * reader can check every one of them.
 */
function safeTicker(symbol) {
  const s = String(symbol ?? '').trim();
  if (!s) return '(no ticker)';
  if (/^[\x20-\x7E]+$/.test(s)) return s;
  return [...s]
    .map((ch) => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
    .join(' ');
}

/** `4` -> `4`, `4.5` -> `4.5`. */
function n(x) {
  return Number.isInteger(x) ? String(x) : String(x);
}

/**
 * Plain ASCII.
 *
 * The documents are ASCII, and the reason strings in the measurement files
 * are prose written by a human - they contain typographic dashes. The
 * characters are folded to their ASCII meaning, and anything with no ASCII
 * meaning becomes `?` rather than being silently dropped, so a reader can
 * see that something was there.
 */
export function ascii(s) {
  return String(s ?? '')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, '?');
}

/** The short mint, the way the documents show it: the head and the tail. */
function shortMint(mint) {
  return `${mint.slice(0, 8)}…${mint.slice(-4)}`;
}
export { shortMint };

/**
 * A money figure, short.
 *
 * $15,944,952 becomes $15.9M and $0.19355403 becomes $0.19. The ranges in
 * the prose around the tables are generated from these, so they cannot
 * drift away from the table underneath them.
 */
function usdShort(x) {
  const v = Math.abs(Number(x) || 0);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}k`;
  return `$${v.toFixed(2)}`;
}

export { usdShort };

// ── table A: the band comparison ────────────────────────────────────────────
const suspectBands = survival.summary.byClaimedBand ?? [];
const controlBands = control.summary.strata ?? [];

const bandRows = [];
for (const band of suspectBands) {
  const c = controlBands.find((x) => x.band === band.band);
  const suspect =
    band.measured > 0
      ? `${band.emptied} of ${band.measured} = **${pct(band.emptiedPct)}**`
      : '*no members*';
  const ctrl =
    c && c.measured > 0
      ? `${c.emptied} of ${c.measured} = **${pct(c.emptiedPct)}**`
      : '*no control members*';
  bandRows.push(`| ${band.band} | ${suspect} | ${ctrl} |`);
}
const bandTable = [
  '| band | suspect cohort emptied | random control emptied |',
  '|---|---:|---:|',
  ...bandRows,
].join('\n');

// ── table B: the identity base rate ──────────────────────────────────────────
const suspectIdentity = { impersonator: 0, canonical: 0, unresolved: 0 };
for (const r of verified.results ?? []) {
  const s = r.canonicalStatus ?? 'unresolved';
  if (suspectIdentity[s] === undefined) suspectIdentity[s] = 0;
  suspectIdentity[s]++;
}
const controlIdentity = { impersonator: 0, canonical: 0, unresolved: 0 };
for (const r of control.rows ?? []) {
  const s = r.identityStatus ?? 'unresolved';
  if (controlIdentity[s] === undefined) controlIdentity[s] = 0;
  controlIdentity[s]++;
}
const suspectN = (verified.results ?? []).length;
const controlN = (control.rows ?? []).length;

const identityTable = [
  '| | suspect cohort | random control |',
  '|---|---:|---:|',
  `| mints classified as **impersonators** | **${suspectIdentity.impersonator} of ${suspectN}** | **${controlIdentity.impersonator} of ${controlN}** |`,
  `| classified as **canonical** (a real project) | ${suspectIdentity.canonical} of ${suspectN} | ${controlIdentity.canonical} of ${controlN} |`,
  `| **unresolved** (no verdict, because we would not name a counterpart) | ${suspectIdentity.unresolved} of ${suspectN} | ${controlIdentity.unresolved} of ${controlN} |`,
].join('\n');

// ── table C: the high-band peer group ────────────────────────────────────────
const byIdentity = highband.summary?.identity?.byIdentity ?? {};
const hbStrata = highband.summary?.strata ?? [];
const hbBand = (name) => hbStrata.find((x) => x.band === name) ?? {};

function identityLine(label, key) {
  const row = byIdentity[key] ?? { measured: 0, alive: 0, emptied: 0 };
  const emptied =
    row.emptied > 0 && row.measured > 0
      ? `**${row.emptied} = ${pct(row.emptied / row.measured)}**`
      : `**${row.emptied}**`;
  return `| ${label} | ${row.measured} | **${row.alive}** | ${emptied} |`;
}

function bandLine(label, band) {
  const row = hbBand(band);
  const emptied =
    row.emptied > 0 && row.measured > 0
      ? `${row.emptied} = ${pct(row.emptied / row.measured)}`
      : `${row.emptied}`;
  return `| ${label} | ${row.measured} | ${row.alive} | **${emptied}** |`;
}

const highbandTable = [
  '| peer group ($10M and over) | n | alive | emptied |',
  '|---|---:|---:|---:|',
  identityLine('**canonical** tokens (a real project)', 'canonical'),
  identityLine('**unresolved** tokens (no counterpart we would name)', 'unresolved'),
  identityLine('**impersonators**', 'impersonator'),
  bandLine('**$50M and over**', '$50M and over'),
  bandLine('**$10M - $50M**', '$10M - $50M'),
].join('\n');

// ── table D: the emptied high-band pools ─────────────────────────────────────
const emptiedRows = (highband.rows ?? [])
  .filter((r) => r.state === 'emptied')
  .sort((a, b) => (b.claimedUsd ?? 0) - (a.claimedUsd ?? 0));

const emptiedTable = [
  '| mint | ticker | advertised | actually deposited |',
  '|---|---|---:|---:|',
  ...emptiedRows.map(
    (r) =>
      `| \`${shortMint(r.mint)}\` | ${safeTicker(r.baseSymbol)} | $${Math.round(r.claimedUsd).toLocaleString('en-US')} | **$${r.depositedUsd.toFixed(2)}** |`,
  ),
].join('\n');

// The range sentence in the prose is generated too, because it is the
// same two numbers as the table and a hand-typed range is a hand-typed
// range.
const emptiedRange = emptiedRows.length
  ? (() => {
      const claimed = emptiedRows.map((r) => r.claimedUsd);
      const deposited = emptiedRows.map((r) => r.depositedUsd);
      return (
        `They advertise **${usdShort(Math.min(...claimed))} to ${usdShort(Math.max(...claimed))}** ` +
        `and hold **${usdShort(Math.min(...deposited))} to ${usdShort(Math.max(...deposited))}**:`
      );
    })()
  : '';

// ── table E: the unresolved high-band members, by name ──────────────────────
//
// The high-band table above says "unresolved: 6, emptied 5". A reader is
// owed the reason. An unresolved identity is not a failure of the money
// test - it is the gate REFUSING to name a counterpart, which is the
// behaviour that makes a false accusation impossible. So each member is
// listed with the measurement and the plain reason the gate gave.
const unresolvedRows = (highband.rows ?? [])
  .filter((r) => r.identityStatus === 'unresolved')
  .sort((a, b) => (b.claimedUsd ?? 0) - (a.claimedUsd ?? 0));

const unresolvedTable = [
  '| mint | ticker | state | advertised | actually deposited | why no token verdict |',
  '|---|---|---|---:|---:|---|',
  ...unresolvedRows.map(
    (r) =>
      `| \`${shortMint(r.mint)}\` | ${safeTicker(r.baseSymbol)} | ${r.state} | $${Math.round(r.claimedUsd).toLocaleString('en-US')} | **$${r.depositedUsd.toFixed(2)}** | ${ascii(r.identityMethod ?? 'no counterpart named')} |`,
  ),
].join('\n');

export const TABLES = { band: bandTable, identity: identityTable, highband: highbandTable, emptied: emptiedTable, unresolved: unresolvedTable };

/** The emptied block: the generated range sentence, then the table. */
export const BLOCKS = { emptied: emptiedRange ? emptiedRange + '\n\n' + emptiedTable : emptiedTable };

// ── write into the documents ─────────────────────────────────────────────────
const TARGETS = [
  { file: 'README.md', tables: ['band', 'identity', 'highband', 'emptied', 'unresolved'] },
  { file: 'docs/HACKATHON-SUBMISSION.md', tables: ['band', 'identity', 'highband'] },
];

/**
 * Rewrite the marked tables in the documents.
 *
 * The markers are part of the document, so a table can be regenerated
 * without a parser that has to guess where a table starts and ends. The
 * line endings of the file are preserved: git restores CRLF on Windows and
 * LF on Linux, and a rewrite that silently changed them would make the
 * whole file show up in the diff.
 */
export function renderIntoDocuments() {
  for (const target of TARGETS) {
    const path = join(ROOT, target.file);
    let text = readFileSync(path, 'utf8');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    for (const name of target.tables) {
      const startMarker = `<!-- control-table:${name}:start -->`;
      const endMarker = `<!-- control-table:${name}:end -->`;
      const startAt = text.indexOf(startMarker);
      const endAt = text.indexOf(endMarker);
      if (startAt === -1 || endAt === -1) {
        throw new Error(`${target.file} has no ${startMarker} / ${endMarker} markers`);
      }
      const before = text.slice(0, startAt + startMarker.length);
      const after = text.slice(endAt);
      const body = (BLOCKS[name] ?? TABLES[name]).split('\n').join(eol);
      text = before + eol + body + eol + after;
    }
    writeFileSync(path, text, 'utf8');
    console.log(`  rewrote ${target.file} (${target.tables.join(', ')})`);
  }
}

// Only when this file is run directly. The test imports the TABLES and
// must not have the documents rewritten as a side effect of importing.
if (process.argv[1] && process.argv[1].endsWith('render-control-tables.mjs')) {
  if (process.argv.includes('--write')) {
    renderIntoDocuments();
  } else {
    for (const [name, table] of Object.entries(TABLES)) {
      console.log(`\n=== ${name}\n${table}`);
    }
  }
}

export { survival, control, highband, verified };
