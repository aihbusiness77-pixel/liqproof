// mutation-proof-published-parsers.mjs - prove that the published dataset is
// read by NAME, and that the old POSITIONAL reader was the defect.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D11, found on 2026-12-09.
//
// The hosted MCP tools parsed the published dataset by position and counted
// its columns. When the dataset grew from ten columns to twelve, the hosted
// server answered `total: 0, fake: 0` and `findings: []` for a file of
// sixty-six rows.
//
// A proof that a test FAILS is not the same as a proof that a fix WORKS. So
// this script does both:
//
//   1. it REORDERS the columns of the published dataset and checks that the
//      real code still reads the RIGHT numbers - a positional reader would
//      still return sixty-six rows, just the wrong ones;
//
//   2. it runs the OLD positional reader against the same reordered file and
//      checks that it returns the WRONG numbers - which is the defect, made
//      visible rather than merely described;
//
//   3. it moves a column to the MIDDLE of the header and checks that the
//      real code is still right, and the old reader is still wrong;
//
//   4. it rescales `self_denominated_pct` by a hundred and checks that the
//      published receipt still holds a FRACTION and still prints a
//      percentage - defect D13, made visible.
//
// The committed artefacts are never touched. Every mutation happens in a
// temporary file under the OS temp directory, which is removed at the end.
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { parsePublishedCsv } = await import(
  pathToFileURL(join(ROOT, 'dist', 'csv.js')).href
);
const TEST = join(ROOT, 'scripts', 'test-published-parsers.mjs');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

const csv = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8');
const lines = csv.split(/\r?\n/).filter((l) => l.trim());
const header = lines[0].split(',');
const dataRows = lines.slice(1);
const { rows } = parsePublishedCsv(csv);

const scratch = mkdtempSync(join(tmpdir(), 'liqproof-parsers-'));

/** Write a CSV with a new header order. */
function writeVariant(name, order, transform) {
  const path = join(scratch, name);
  const out = [order.join(',')];
  for (const line of dataRows) {
    const parts = line.split(',');
    const reordered = order.map((col) => parts[header.indexOf(col)] ?? '');
    out.push(transform ? transform(reordered, parts) : reordered.join(','));
  }
  writeFileSync(path, out.join('\n'), 'utf8');
  return path;
}

/** Run the real test against a dataset file. */
function runTest(path) {
  try {
    const out = execFileSync('node', [TEST, `--dataset=${path}`], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output: out };
  } catch (e) {
    return {
      code: typeof e.status === 'number' ? e.status : 1,
      output: `${e.stdout ?? ''}${e.stderr ?? ''}`,
    };
  }
}

/**
 * Run the real test against one mutated COMPILED reader.
 *
 * The committed build is never touched. The scratch tree receives the whole
 * compiled project and the committed dataset, one compiled file is changed,
 * and the real behavioural test is run there.
 */
function runSourceMutation(name, relativeFile, find, replace, expect) {
  const dir = mkdtempSync(join(tmpdir(), 'liqproof-parser-mutation-'));
  try {
    cpSync(join(ROOT, 'dist'), join(dir, 'dist'), { recursive: true });
    cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'out'), { recursive: true });
    cpSync(join(ROOT, 'out', 'dataset.csv'), join(dir, 'out', 'dataset.csv'));

    const path = join(dir, relativeFile);
    const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    if (!source.includes(find)) {
      check(`${name} - the mutation applies`, false, `the pattern was not found in ${relativeFile}`);
      return;
    }
    writeFileSync(path, source.replace(find, replace), 'utf8');

    let code = 0;
    let output = '';
    try {
      output = execFileSync('node', [join(dir, 'scripts', 'test-published-parsers.mjs')], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      code = typeof e.status === 'number' ? e.status : 1;
      output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }

    check(
      `${name} - the real test CATCHES it`,
      code !== 0 && expect.test(output),
      `exit ${code}; output tail: ${output.slice(-400)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The OLD reader, verbatim in behaviour.
 *
 * It counts the columns and reads them by position. This is the code that
 * shipped and produced `total: 0` on the hosted server.
 */
function oldPositionalReader(text) {
  const ls = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const rows = [];
  let malformed = 0;
  for (let i = 1; i < ls.length; i++) {
    const parts = ls[i].split(',');
    if (parts.length !== 10) {
      malformed++;
      continue;
    }
    const num = (s) => {
      const n = Number(s);
      return Number.isFinite(n) ? n : 0;
    };
    rows.push({
      mint: parts[0].trim(),
      symbol: parts[1].trim(),
      verdict: parts[2].trim(),
      claimedUsd: num(parts[3]),
      depositedUsd: num(parts[4]),
      coverage: num(parts[5]),
      selfDenominatedPct: num(parts[6]),
    });
  }
  return { rows, malformed };
}

/** The value the old reader gives for one mint, or null when it drops it. */
function oldValueFor(text, mint) {
  const { rows } = oldPositionalReader(text);
  return rows.find((r) => r.mint === mint) ?? null;
}

/** The value the header-driven reader gives for one mint. */
function newValueFor(text, mint) {
  const lines2 = text.split(/\r?\n/).filter((l) => l.trim());
  const h = lines2[0].split(',').map((x) => x.trim());
  const at = (n) => h.indexOf(n);
  for (const line of lines2.slice(1)) {
    const p = line.split(',');
    if ((p[at('mint')] ?? '').trim() !== mint) continue;
    return {
      verdict: (p[at('verdict')] ?? '').trim(),
      claimedUsd: Number(p[at('claimed_usd')]),
      depositedUsd: Number(p[at('deposited_usd')]),
    };
  }
  return null;
}

const probeMint = dataRows[0].split(',')[header.indexOf('mint')].trim();
const truth = newValueFor(csv, probeMint);

console.log('\nMUTATION PROOF - published dataset parsers');
console.log('-'.repeat(64));

// ── the baseline ─────────────────────────────────────────────────────────────
{
  const run = runTest(join(ROOT, 'out', 'dataset.csv'));
  check('the committed dataset passes the real test', run.code === 0, run.output.slice(-300));
}

// ── the malformed-measurement rules are guarded by the real test ──────────────
//
// MEASURED DEFECT, found in the 2026-12-12 continuation audit: the parser
// turned missing or malformed required money fields into zero. These
// mutations put that defect back - one hole at a time - and require the real
// behavioural test to catch it.
{
  runSourceMutation(
    'a malformed required money field is admitted again',
    join('dist', 'csv.js'),
    'if (claimedUsd === null ||',
    'if (false ||',
    /one valid row|four malformed rows|malformed claim/i,
  );

  runSourceMutation(
    'an invalid number is repaired to zero again',
    join('dist', 'csv.js'),
    'return Number.isFinite(n) ? n : null;',
    'return Number.isFinite(n) ? n : 0;',
    /one valid row|four malformed rows|malformed claim/i,
  );

  runSourceMutation(
    'the malformed count leaks across dataset sources again',
    join('dist', 'published.js'),
    'return datasetCache.get(datasetUrl)?.value.malformed ?? 0;',
    'let total = 0; for (const entry of datasetCache.values()) total = Math.max(total, entry.value.malformed); return total;',
    /clean source is not charged/i,
  );

  runSourceMutation(
    'a spreadsheet formula in attacker-controlled text is emitted again',
    join('dist', 'dashboard.js'),
    "if (typeof value === 'string' && /^[=+\\-@\\t\\r\\n]/.test(s))",
    'if (false)',
    /formula is neutralised|formula with/i,
  );

  runSourceMutation(
    'an unknown verdict in a published receipt file is served again',
    join('dist', 'published.js'),
    'if (!CSV_VERDICTS.includes(verdict))\n            continue;',
    'if (false)\n            continue;',
    /unknown verdict is NOT served/i,
  );

  runSourceMutation(
    'a published receipt file bypasses the accusation gate again',
    join('dist', 'published.js'),
    'if (gate.servedVerdict !== verdict) {',
    'if (false) {',
    /canonical token is NOT served/i,
  );

  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
  // file with a non-accusatory verdict could still carry an accusing
  // headline and an IMPERSONATION flag against the canonical token, and was
  // served untouched.
  runSourceMutation(
    'a published receipt file accuses through its flags again',
    join('dist', 'published.js'),
    'if (canonicalStatus === \'canonical\' && accusingFlag) {',
    'if (false) {',
    /in its FLAGS is NOT served/i,
  );

  // The same review: a receipt file missing the fields a reader
  // dereferences renders fine as JSON and crashes as Markdown.
  runSourceMutation(
    'a published receipt file without a readable shape is served again',
    join('dist', 'published.js'),
    'if (!shapeOk) {',
    'if (false) {',
    /shape/i,
  );
}

// ── 1. the columns are REORDERED ─────────────────────────────────────────────
{
  const reversed = [...header].reverse();
  const path = writeVariant('reordered.csv', reversed);
  const text = readFileSync(path, 'utf8');

  const run = runTest(path);
  check(
    'the real code reads a REORDERED dataset correctly',
    run.code === 0,
    run.output.slice(-400),
  );

  const old = oldValueFor(text, probeMint);
  // The defect was not always "the wrong number": on a twelve-column file
  // the old reader DROPPED the row entirely. Both are failures, and both
  // are what the hosted server measured.
  check(
    'the OLD positional reader fails on a reordered dataset',
    old === null || old.claimedUsd !== truth.claimedUsd,
    `old claimed ${old?.claimedUsd} vs truth ${truth.claimedUsd}`,
  );

  rmSync(path, { force: true });
}

// ── 2. a column is MOVED TO THE MIDDLE ───────────────────────────────────────
{
  const moved = [...header];
  const [last] = moved.splice(moved.length - 1);
  moved.splice(4, 0, last);
  const path = writeVariant('middle.csv', moved);
  const text = readFileSync(path, 'utf8');

  const run = runTest(path);
  check('the real code reads a dataset with a MOVED column correctly', run.code === 0, run.output.slice(-400));

  const old = oldValueFor(text, probeMint);
  check(
    'the OLD positional reader fails on a moved column',
    old === null || old.claimedUsd !== truth.claimedUsd,
    `old claimed ${old?.claimedUsd} vs truth ${truth.claimedUsd}`,
  );

  rmSync(path, { force: true });
}

// ── 3. the old ten-column file still reads ───────────────────────────────────
{
  // The ten-column snapshot predates `impersonates` and `measured_at`. A
  // reader that counts columns rejects it; a reader that looks up names
  // reads it.
  const ten = header.filter((h) => h !== 'impersonates' && h !== 'measured_at');
  const path = writeVariant('ten.csv', ten);
  const run = runTest(path);
  check('the real code still reads the OLDER ten-column file', run.code === 0, run.output.slice(-400));
  rmSync(path, { force: true });
}

// ── 3b. the DASHBOARD consumer ──────────────────────────────────────────────
//
// MEASURED GAP, found in the 2026-12-10 audit. The hosted MCP tools and
// the published fallback share `src/csv.ts` and were covered; the DASHBOARD
// - the HTML artefact people open - has its own consumer and was not. A
// dashboard that read the columns by POSITION would still render
// sixty-six rows, just with the wrong numbers in them, and the proof above
// would not have noticed.
//
// So the proof drives the dashboard too, against the SAME mutated file, and
// checks that it renders the right numbers.
{
  const { buildPublishedDashboard, plainNumber } = await import(
    pathToFileURL(join(ROOT, 'dist', 'dashboard.js')).href
  );

  const baseline = buildPublishedDashboard(csv, '');
  const probe = rows[0];

  const reversed = [...header].reverse();
  const path = writeVariant('reordered.csv', reversed);
  const reordered = buildPublishedDashboard(readFileSync(path, 'utf8'), '');
  check(
    'the dashboard reads a REORDERED dataset correctly',
    reordered.result.html.includes(`data-sort="${plainNumber(probe.claimedUsd)}"`) &&
      reordered.result.html.includes(probe.mint) &&
      reordered.result.html.includes(probe.verdict),
    'the dashboard rendered the wrong values',
  );
  check(
    'the dashboard renders the same ROW COUNT on a reordered dataset',
    reordered.rows === baseline.rows,
    `${reordered.rows} vs ${baseline.rows}`,
  );
  check(
    'the dashboard writes the CANONICAL column order even when it reads a reordered file',
    reordered.result.csv.split(/\r?\n/)[0] === baseline.result.csv.split(/\r?\n/)[0],
    reordered.result.csv.split(/\r?\n/)[0],
  );
  rmSync(path, { force: true });
}

// ── 4. the percentage column is rescaled (D13) ───────────────────────────────
//
// The published CSV stores a PERCENTAGE and the receipt carries a FRACTION.
// The conversion is what makes the two agree. Scale the stored percentage
// by a hundred and the fraction is a hundred times too large - which the
// real test must notice.
{
  const at = header.indexOf('self_denominated_pct');
  const path = writeVariant('scaled.csv', header, (reordered, original) => {
    const out = [...reordered];
    out[at] = String(Number(original[at]) * 100);
    return out.join(',');
  });
  const run = runTest(path);
  check(
    'a rescaled percentage column is CAUGHT by the real test',
    run.code !== 0 && /FRACTION|percentage/i.test(run.output),
    run.output.slice(-400),
  );
  rmSync(path, { force: true });
}

// ── 5. the older ten-column file still reads ─────────────────────────────────
{
  // Already checked above; kept here so the numbering reads in the order the
  // proofs run.
}

rmSync(scratch, { recursive: true, force: true });

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the dataset is read by name, and the old positional reader is shown to be wrong');
