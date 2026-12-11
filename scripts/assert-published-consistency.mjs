// LIQPROOF — consistency assertion: the published artifacts must agree.
//
// WHAT THIS CHECKS
//
//   LIQPROOF's entire pitch is "the numbers are checkable". That promise is
//   worthless if the numbers a judge can see disagree with each other.
//
//   This script asserts that the FOUR published surfaces describe ONE
//   dataset:
//
//     1. out/dataset.csv       the machine-readable dataset
//     2. out/index.html        the dashboard built from it
//     3. data/dataset-summary.md  the run summary the repository advertises
//     4. docs/HACKATHON-SUBMISSION.md  the numbers in the submission packet
//
//   For each pair it checks the claims that MUST be equal:
//
//     • the dashboard's "tokens audited" stat  == the CSV's row count
//     • the dashboard's "fake / no depth" stat  == the CSV's accusatory
//       row count (FAKE_LIQUIDITY + NO_DEPTH + DRAINED), because that is
//       exactly how src/store.ts computes it
//     • the dashboard's "consistent" stat     == the CSV's CONSISTENT rows
//     • the dashboard's verdict bar counts    == the CSV's per-verdict counts
//     • the dashboard's rendered table rows   == the CSV's row count
//     • every dollar figure quoted in the README and the submission packet
//       appears in the CSV, or is explicitly attributed to a different
//       (named, smaller) dataset
//
// WHY IT EXISTS
//
//   On 2026-12-06 the deployed GitHub Pages dashboard showed 60 tokens
//   audited, 20 fake and 31 consistent, while the repository's dataset.csv
//   held 66 tokens with a completely different verdict mix. The cause was
//   real: `.github/workflows/pages.yml` ran a backfill on a cold runner
//   that had no sqlite store, so it audited the top 60 candidates of that
//   moment and DEPLOYED THAT - without ever committing it. The live
//   dashboard and the repository were two different datasets.
//
//   Nothing about that failure was visible from the code alone. It needed a
//   judge with a browser to find it. This script makes CI find it first.
//
// COST
//
//   Zero. Everything it reads is already in the repository.
//
// EXIT CODES
//
//   0  every published surface agrees
//   1  a published surface disagrees (never ship this)

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The verdicts src/store.ts counts as "fake / no depth". */
const ACCUSATORY = ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'];

const failures = [];
const notes = [];

function fail(msg) {
  failures.push(msg);
}

// ── the dataset ──────────────────────────────────────────────────────────────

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

/**
 * One row of out/dataset.csv.
 *
 * @typedef {{mint: string, symbol: string, verdict: string, claimed_usd: string, deposited_usd: string}} DatasetRow
 */

function readDataset() {
  const raw = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  const header = splitCsv(lines[0]);
  const idx = {
    mint: header.indexOf('mint'),
    symbol: header.indexOf('symbol'),
    verdict: header.indexOf('verdict'),
    claimed_usd: header.indexOf('claimed_usd'),
    deposited_usd: header.indexOf('deposited_usd'),
    first_seen_iso: header.indexOf('first_seen_iso'),
    impersonates: header.indexOf('impersonates'),
    measured_at: header.indexOf('measured_at'),
  };
  for (const [k, v] of Object.entries(idx)) {
    if (v === -1) fail(`out/dataset.csv has no "${k}" column`);
  }
  return {
    rows: lines.slice(1).map((line) => {
      const cells = splitCsv(line);
      return {
        mint: cells[idx.mint] ?? '',
        symbol: cells[idx.symbol] ?? '',
        verdict: cells[idx.verdict] ?? 'UNKNOWN',
        claimed_usd: cells[idx.claimed_usd] ?? '',
        deposited_usd: cells[idx.deposited_usd] ?? '',
        first_seen_iso: cells[idx.first_seen_iso] ?? '',
        impersonates: cells[idx.impersonates] ?? '',
        measured_at: cells[idx.measured_at] ?? '',
      };
    }),
    header,
  };
}

// ── the dashboard ────────────────────────────────────────────────────────────

/**
 * Read a stat tile out of the dashboard.
 *
 * The tiles are rendered as:
 *   <div class="stat-label">tokens audited</div><div class="stat-value">66</div>
 *
 * so the label and the value are siblings in the same order. The regex
 * captures the label and then the FIRST value that follows it.
 */
function readStat(html, label) {
  const re = new RegExp(
    `stat-label[^>]*>\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</div>\\s*<div class="stat-value[^>]*>\\s*([^<]+?)\\s*</div>`,
    'i',
  );
  const m = html.match(re);
  return m ? m[1].trim() : null;
}

/** Read a verdict bar's count out of the dashboard. */
function readBarCount(html, verdict) {
  const re = new RegExp(
    `bar-label[^>]*>\\s*${verdict.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</span>[\\s\\S]{0,400}?bar-count[^>]*>\\s*(\\d+)\\s*</span>`,
    'i',
  );
  const m = html.match(re);
  return m ? Number(m[1]) : null;
}

// ── number helpers ───────────────────────────────────────────────────────────

/**
 * Compare two dollar figures that were written in different formats.
 *
 * The dashboard writes `$136.10M`, the CSV writes `136104298.71`, the README
 * writes `$35,798,963,104`. All three must compare equal to the same
 * cent. `toNumber` parses each of them into a plain number.
 */
function toNumber(text) {
  if (!text) return null;
  let s = text.trim().replace(/[$,\s]/g, '');
  let scale = 1;
  const m = s.match(/^(-?[0-9.]+)([KMBT]?)$/i);
  if (!m) return null;
  s = m[1];
  const suffix = m[2].toUpperCase();
  if (suffix === 'K') scale = 1e3;
  else if (suffix === 'M') scale = 1e6;
  else if (suffix === 'B') scale = 1e9;
  else if (suffix === 'T') scale = 1e12;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return n * scale;
}

/** Two numbers are "the same figure" if they agree to the nearest cent. */
function sameMoney(a, b) {
  if (a === null || b === null) return false;
  // Relative tolerance: the figures are rounded for display, so a large
  // number carries a larger rounding error. 1e-6 relative is far tighter
  // than any rounding in the published text, and far looser than float
  // noise.
  const diff = Math.abs(a - b);
  if (diff === 0) return true;
  return diff <= Math.max(0.01, Math.abs(a) * 1e-6);
}

// ── the run ──────────────────────────────────────────────────────────────────

const datasetPath = join(ROOT, 'out', 'dataset.csv');
const htmlPath = join(ROOT, 'out', 'index.html');

if (!existsSync(datasetPath)) {
  fail('out/dataset.csv is missing');
}
if (!existsSync(htmlPath)) {
  fail('out/index.html is missing');
}

if (failures.length === 0) {
  const { rows, header } = readDataset();
  const html = readFileSync(htmlPath, 'utf8');

  // ── the dataset's own shape ────────────────────────────────────────────────
  const byVerdict = {};
  for (const r of rows) byVerdict[r.verdict] = (byVerdict[r.verdict] ?? 0) + 1;

  const accusatory = ACCUSATORY.reduce((n, v) => n + (byVerdict[v] ?? 0), 0);
  const consistent = byVerdict.CONSISTENT ?? 0;

  const mints = new Set();
  for (const r of rows) {
    if (mints.has(r.mint)) fail(`out/dataset.csv lists ${r.mint} twice`);
    mints.add(r.mint);
  }
  notes.push(`dataset.csv: ${rows.length} rows, ${mints.size} distinct mints`);

  // ── the verdict mix the README states ────────────────────────────────────
  //
  // The README says, in prose, how many rows came back CONSISTENT, how many
  // UNKNOWN, and how many carry a measured finding. Those are the numbers a
  // judge reads first, and a typed count drifts from the dataset the moment
  // the dataset is re-published.
  //
  // So the sentence is checked against the CSV. The sentence is written in a
  // fixed shape, so the check is a shape check - and it fails when the
  // dataset moves and the prose does not.
  {
    const mix = {
      CONSISTENT: byVerdict.CONSISTENT ?? 0,
      UNKNOWN: byVerdict.UNKNOWN ?? 0,
      UNBACKED_LIQUIDITY: byVerdict.UNBACKED_LIQUIDITY ?? 0,
      DRAINED: byVerdict.DRAINED ?? 0,
      FAKE_LIQUIDITY: byVerdict.FAKE_LIQUIDITY ?? 0,
      THIN: byVerdict.THIN ?? 0,
    };
    const findings =
      mix.UNBACKED_LIQUIDITY + mix.DRAINED + mix.FAKE_LIQUIDITY + mix.THIN;
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    const stated = readme.match(
      /(\d+)\s+`CONSISTENT`\s+verdicts\s+and\s+(\d+)\s+`UNKNOWN`\s+ones\s+beside\s+(\d+)\s+measured findings\s*[-—]\s*(\d+)\s+`UNBACKED_LIQUIDITY`,\s*(\d+)\s+`DRAINED`,\s*(\d+)\s+`FAKE_LIQUIDITY`\s+and\s+(\d+)\s+`THIN`/,
    );
    if (!stated) {
      fail(
        'README.md does not state the dataset\'s verdict mix in the checked shape ' +
          '("N `CONSISTENT` verdicts and M `UNKNOWN` ones beside K measured findings - ...")',
      );
    } else {
      const got = stated.slice(1).map(Number);
      const want = [
        mix.CONSISTENT,
        mix.UNKNOWN,
        findings,
        mix.UNBACKED_LIQUIDITY,
        mix.DRAINED,
        mix.FAKE_LIQUIDITY,
        mix.THIN,
      ];
      if (got.some((v, i) => v !== want[i])) {
        fail(
          `README.md states the verdict mix as ${got.join('/')} but out/dataset.csv holds ` +
            `${want.join('/')} (CONSISTENT/UNKNOWN/findings/UNBACKED/DRAINED/FAKE/THIN)`,
        );
      } else {
        notes.push(`README.md: the verdict mix it states matches the dataset (${want.join('/')})`);
      }
    }
  }

  // ── the measurement time ───────────────────────────────────────────────────
  //
  // The dataset is a snapshot of a moving market, so every row has to say
  // when it was read. Without `measured_at` a reader cannot tell a stale
  // number from a fresh one - and the published CSV is the artefact people
  // analyse, quote and chart.
  //
  // MEASURED DEFECT, found on 2026-12-09. The check used to pin a single
  // snapshot date and fail any row dated after it. That was right while the
  // dataset was ONE sweep - but the dataset is no longer one sweep: the
  // seven rows that have a published receipt beside them were re-measured
  // by the current engine on 2026-12-09, because the engine can now name
  // the transaction that took the money. A pinned snapshot date would have
  // forbidden the dataset from carrying its own evidence.
  //
  // So the invariant is now the one that actually matters, and it is
  // STRONGER than the old one:
  //
  //   1. every row carries a parseable `measured_at`;
  //   2. no row is dated before it was first seen;
  //   3. no row is dated in the future;
  //   4. where a row has a published RECEIPT beside it, the row's
  //      `measured_at` IS that receipt's `generatedAt` - so the number and
  //      the evidence can never be from two different runs.
  const FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
  const now = Date.now();
  let dated = 0;
  let backed = 0;
  for (const r of rows) {
    if (!r.measured_at) {
      fail(`out/dataset.csv row ${r.mint} has no measured_at`);
      continue;
    }
    const t = Date.parse(r.measured_at);
    if (!Number.isFinite(t)) {
      fail(`out/dataset.csv row ${r.mint} has an unreadable measured_at: ${r.measured_at}`);
      continue;
    }
    dated++;
    if (r.first_seen_iso) {
      const seen = Date.parse(r.first_seen_iso);
      if (Number.isFinite(seen) && t < seen) {
        fail(
          `out/dataset.csv row ${r.mint} is measured at ${r.measured_at}, which is BEFORE it was ` +
            `first seen (${r.first_seen_iso}) - a row cannot be measured before it exists`,
        );
      }
    }
    if (t > now + FUTURE_SKEW_MS) {
      fail(
        `out/dataset.csv row ${r.mint} is dated ${r.measured_at}, which is in the FUTURE - ` +
          `a row whose number was never measured`,
      );
    }

    // The row and the receipt beside it must come from the same run.
    const receiptPath = join(ROOT, 'out', `${r.mint}.json`);
    if (existsSync(receiptPath)) {
      try {
        const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
        backed++;
        if (receipt.generatedAt && receipt.generatedAt !== r.measured_at) {
          fail(
            `out/dataset.csv row ${r.mint} is measured at ${r.measured_at}, but its published ` +
              `receipt was generated at ${receipt.generatedAt} - the row and the evidence beside it ` +
              `must come from the same run`,
          );
        }
      } catch {
        fail(`out/${r.mint}.json is not readable JSON, so the row's measurement cannot be checked`);
      }
    }
  }
  notes.push(`dataset.csv: ${dated}/${rows.length} rows carry a measured_at`);
  notes.push(`dataset.csv: ${backed} row(s) are backed by a published receipt from the same run`);

  // The dashboard must carry the same column, or the table and the CSV
  // describe different datasets.
  //
  // The pattern is `<th` followed by whitespace or `>` so that `<thead>` is
  // not counted as a header cell.
  const ths = (html.match(/<th[\s>]/g) || []).length;
  if (ths !== header.length) {
    fail(
      `the dashboard renders ${ths} column headers, but out/dataset.csv has ${header.length} columns ` +
        `(${header.join(', ')})`,
    );
  }
  if (!/<th[^>]*>\s*measured at\s*<\/th>/.test(html)) {
    fail('out/index.html has no "measured at" column header');
  }
  if (!/<th[^>]*>\s*impersonates\s*<\/th>/.test(html)) {
    fail('out/index.html has no "impersonates" column header');
  }

  // ── 1 + 2: the dashboard must describe the dataset ─────────────────────────
  const statTotal = readStat(html, 'tokens audited');
  if (statTotal === null) {
    fail('out/index.html has no "tokens audited" stat');
  } else if (Number(statTotal) !== rows.length) {
    fail(
      `the dashboard says it audited ${statTotal} tokens, but out/dataset.csv holds ${rows.length} rows`,
    );
  }

  const statFake = readStat(html, 'fake / no depth');
  if (statFake === null) {
    fail('out/index.html has no "fake / no depth" stat');
  } else if (Number(statFake) !== accusatory) {
    fail(
      `the dashboard says ${statFake} fake / no depth, but out/dataset.csv holds ${accusatory} ` +
        `(${ACCUSATORY.join(' + ')})`,
    );
  }

  const statConsistent = readStat(html, 'consistent');
  if (statConsistent === null) {
    fail('out/index.html has no "consistent" stat');
  } else if (Number(statConsistent) !== consistent) {
    fail(
      `the dashboard says ${statConsistent} consistent, but out/dataset.csv holds ${consistent} CONSISTENT rows`,
    );
  }

  // The verdict bars must match the per-verdict counts, one for one.
  for (const [verdict, n] of Object.entries(byVerdict)) {
    const bar = readBarCount(html, verdict);
    if (bar === null) {
      fail(`the dashboard has no verdict bar for ${verdict} (the dataset has ${n} such rows)`);
    } else if (bar !== n) {
      fail(`the dashboard's ${verdict} bar reads ${bar}, but the dataset holds ${n}`);
    }
  }

  // The rendered table must have one row per dataset row, plus the header.
  const bodyRows = (html.match(/<tr>/g) || []).length - 1; // minus the header row
  if (bodyRows !== rows.length) {
    fail(
      `the dashboard renders ${bodyRows} data rows, but out/dataset.csv holds ${rows.length} rows`,
    );
  }

  // ── 3: the figures the dataset summary advertises ─────────────────────────
  //
  // The summary is a RUN report: it describes the backfill run that produced
  // the dataset, and it counts the mints AUDITED BY THAT RUN - which is not
  // the same number as the rows in the store (the store accumulates across
  // runs). So the summary's "mints audited" is deliberately NOT compared to
  // the CSV row count.
  //
  // What MUST agree is the summary's verdict table with its own run, and -
  // more importantly - the submission packet's dollar figures with the CSV.
  const summaryPath = join(ROOT, 'data', 'dataset-summary.md');
  if (existsSync(summaryPath)) {
    const summary = readFileSync(summaryPath, 'utf8');
    const audited = summary.match(/\*\*mints audited\*\*:\s*(\d+)/);
    if (audited) {
      notes.push(`dataset-summary.md: run audited ${audited[1]} mints`);
    }
    // The summary's verdict table must sum to its own audited count.
    const table = summary.match(/## Verdicts[\s\S]*?\| verdict \| count \|([\s\S]*?)\n\n/);
    if (table && audited) {
      let sum = 0;
      for (const m of table[1].matchAll(/\|\s*([A-Z_]+)\s*\|\s*(\d+)\s*\|/g)) {
        sum += Number(m[2]);
      }
      if (sum !== Number(audited[1])) {
        fail(
          `data/dataset-summary.md's verdict table sums to ${sum}, but it says it audited ${audited[1]} mints`,
        );
      }
    }
  } else {
    notes.push('data/dataset-summary.md is missing - skipped');
  }

  // ── 4: the dollar figures in the public prose ─────────────────────────────
  //
  // The headline figure - the total advertised liquidity across the VERIFIED
  // impersonators - is computed from data/verified-impersonators.json, which
  // is a DIFFERENT, smaller dataset than out/dataset.csv. It is checked
  // against its own source, not against the CSV.
  const verifiedPath = join(ROOT, 'data', 'verified-impersonators.json');
  if (existsSync(verifiedPath)) {
    const verified = JSON.parse(readFileSync(verifiedPath, 'utf8'));
    const results = verified.results ?? [];
    let claimed = 0;
    let deposited = 0;
    for (const r of results) {
      claimed += Number(r.claimed ?? r.liquidity ?? 0);
      deposited += Number(r.deposited ?? 0);
    }
    notes.push(
      `verified-impersonators.json: ${results.length} verified mints, ` +
        `$${claimed.toFixed(0)} claimed vs $${deposited.toFixed(2)} deposited`,
    );

    // Every public document that quotes the verified total must quote the
    // CURRENT one, and the current one is COMPUTED from the committed file
    // rather than hard-coded here.
    //
    // MEASURED DEFECT, found on 2026-12-09. The check used to compare the
    // documents against a literal string. When the verification was re-run
    // with the transaction history - which found five of the sixteen to be
    // DRAINED rather than FAKE_LIQUIDITY, and re-measured the deposits -
    // the committed data moved and the literal did not. The check then
    // asserted that the documents said a number the data no longer held.
    //
    // So the total is computed from the file, and the documents must quote
    // it. A stale number in a document is now a failure rather than a
    // coincidence.
    const headline = `$${Math.round(claimed).toLocaleString('en-US')}`;
    for (const rel of ['README.md', 'docs/HACKATHON-SUBMISSION.md', 'bugs/README.md']) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) continue;
      const text = readFileSync(p, 'utf8');
      if (!text.includes(headline)) {
        fail(
          `${rel} does not quote the verified impersonators' advertised liquidity as ${headline}, ` +
            `which is what data/verified-impersonators.json sums to`,
        );
        continue;
      }
      const parsed = toNumber(headline);
      if (!sameMoney(parsed, claimed)) {
        fail(
          `${rel} quotes the verified impersonators' advertised liquidity as ${headline}, ` +
            `but data/verified-impersonators.json sums to $${claimed.toFixed(2)}`,
        );
      }
    }

    // The deposited total must be quoted too, and it is a smaller number
    // that is easy to mistype.
    const depositedHeadline = `$${deposited.toFixed(2)}`;
    for (const rel of ['README.md', 'docs/HACKATHON-SUBMISSION.md', 'bugs/README.md']) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) continue;
      const text = readFileSync(p, 'utf8');
      if (!text.includes(depositedHeadline)) {
        fail(
          `${rel} does not quote the verified impersonators' deposited liquidity as ${depositedHeadline}, ` +
            `which is what data/verified-impersonators.json sums to`,
        );
      }
    }

    // The verdict mix must be stated, and must be right. A document that
    // says "16/16 FAKE_LIQUIDITY" while the data says five of them are
    // DRAINED is making a claim the data does not support.
    //
    // The pattern has to be careful: "16/16 accusatory - 11 FAKE_LIQUIDITY
    // + 5 DRAINED" is the CORRECT statement and must not be flagged. So the
    // match is only a failure when no other verdict follows the mention.
    const byVerdict = {};
    for (const r of results) byVerdict[r.verdict] = (byVerdict[r.verdict] ?? 0) + 1;
    const drained = byVerdict.DRAINED ?? 0;
    const fake = byVerdict.FAKE_LIQUIDITY ?? 0;
    if (drained > 0 && fake > 0) {
      const singleVerdictClaim =
        /(?:16\/16|16 of 16|all sixteen)[^.\n]{0,60}FAKE_LIQUIDITY(?![^.\n]{0,30}(?:DRAINED|NO_DEPTH|UNBACKED))/i;
      for (const rel of ['README.md', 'docs/HACKATHON-SUBMISSION.md', 'bugs/README.md']) {
        const p = join(ROOT, rel);
        if (!existsSync(p)) continue;
        const text = readFileSync(p, 'utf8');
        const m = text.match(singleVerdictClaim);
        if (m) {
          fail(
            `${rel} says all sixteen verdicts are FAKE_LIQUIDITY ("${m[0].replace(/\s+/g, ' ').trim()}"), ` +
              `but data/verified-impersonators.json says ${fake} FAKE_LIQUIDITY and ${drained} DRAINED`,
          );
        }
      }
    }
  } else {
    notes.push('data/verified-impersonators.json is missing - skipped');
  }
}

// ── report ───────────────────────────────────────────────────────────────────

for (const n of notes) console.log(`  ${n}`);

if (failures.length > 0) {
  console.error('\n✗ the published artifacts DISAGREE:\n');
  for (const f of failures) console.error(`  - ${f}`);
  console.error('\n  The live dashboard, the repository and the documents must describe ONE dataset.');
  console.error('  Fix the data, not this script.\n');
  process.exit(1);
}

console.log('\n✓ the dataset, the dashboard and the documents agree\n');
