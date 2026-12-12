// mutation-proof-published-surfaces.mjs - prove that the published-surfaces
// test actually catches the defects it claims to catch.
//
// WHY THIS EXISTS
//
// A test that passes is worth nothing until you have seen it FAIL for the
// right reason. This script takes the committed published surfaces, copies
// them into a scratch directory, injects ONE defect at a time, and checks
// that `scripts/test-published-surfaces.mjs` rejects each one.
//
// The committed artefacts are never touched. Every mutation happens in a
// temporary copy under the OS temp directory, which is removed at the end.
//
// The defects, one at a time:
//
//   1. a receipt's VERDICT is changed          -> the one-verdict rule fires
//   2. a dataset row loses its DATE             -> the dating rule fires
//   3. out/ and data/receipts/ diverge          -> the one-generation rule fires
//   4. the timelines file is edited by hand     -> the derived-file rule fires
//   5. a dataset row's MONEY is changed         -> the row-agreement rule fires
//   6. nothing is changed                       -> the test still passes
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST = join(ROOT, 'scripts', 'test-published-surfaces.mjs');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

/** Build a scratch root holding a copy of everything the test reads. */
function scratchRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'liqproof-surfaces-'));
  mkdirSync(join(dir, 'out'), { recursive: true });
  mkdirSync(join(dir, 'data', 'receipts'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'dist'), { recursive: true });

  cpSync(join(ROOT, 'out', 'dataset.csv'), join(dir, 'out', 'dataset.csv'));
  for (const f of ['out', 'data/receipts']) {
    const src = join(ROOT, f);
    if (!existsSync(src)) continue;
    for (const name of readdirSafe(src)) {
      if (!name.endsWith('.json')) continue;
      cpSync(join(src, name), join(dir, f, name));
    }
  }
  cpSync(join(ROOT, 'data', 'timelines.json'), join(dir, 'data', 'timelines.json'));
  cpSync(
    join(ROOT, 'data', 'verified-impersonators.json'),
    join(dir, 'data', 'verified-impersonators.json'),
  );
  // Copy the WHOLE scripts directory, not just the builder.
  //
  // MEASURED DEFECT, found on 2026-12-10: the builder gained an import of
  // `scripts/history-status.mjs` (the shared rule both the builder and the
  // test use, so they cannot drift). The scratch copy listed the builder by
  // name, so the import had nothing to resolve and the builder died - and
  // the mutation proof reported that failure as "the test did not catch the
  // mutation", which is the worst possible way for it to fail: it looked
  // like the guardrail was working when it was actually broken.
  //
  // Copying the directory means a new import cannot break the proof.
  cpSync(join(ROOT, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(ROOT, 'dist', 'csv.js'), join(dir, 'dist', 'csv.js'));
  return dir;
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Run the test against a scratch root. Returns the exit code and output. */
function runTest(dir) {
  try {
    const out = execFileSync('node', [TEST, `--root=${dir}`], {
      cwd: dir,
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

/** A mint that is in every surface, so a mutation lands in all of them. */
function findSharedMint(dir) {
  const csv = readFileSync(join(dir, 'out', 'dataset.csv'), 'utf8');
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  const header = lines[0].split(',');
  const mintAt = header.indexOf('mint');
  for (const line of lines.slice(1)) {
    const mint = line.split(',')[mintAt]?.trim();
    if (!mint) continue;
    if (
      existsSync(join(dir, 'out', `${mint}.json`)) &&
      existsSync(join(dir, 'data', 'receipts', `${mint}.json`))
    ) {
      return mint;
    }
  }
  return null;
}

console.log('\nMUTATION PROOF - published surfaces');
console.log('-'.repeat(64));

// ── the baseline: an untouched copy must PASS ────────────────────────────────
const base = scratchRoot();
const baseRun = runTest(base);
check('an untouched copy of the published surfaces passes', baseRun.code === 0, baseRun.output.slice(-300));

const MINT = findSharedMint(base);
check('found a mint that is in every published surface', Boolean(MINT), String(MINT));

// ── 1. a changed VERDICT ─────────────────────────────────────────────────────
{
  const dir = scratchRoot();
  const p = join(dir, 'data', 'receipts', `${MINT}.json`);
  const r = JSON.parse(readFileSync(p, 'utf8'));
  r.verdict = r.verdict === 'DRAINED' ? 'FAKE_LIQUIDITY' : 'DRAINED';
  writeFileSync(p, JSON.stringify(r, null, 2) + '\n', 'utf8');
  const run = runTest(dir);
  check(
    'a receipt whose verdict was changed is rejected',
    run.code !== 0 && /different verdicts/i.test(run.output),
    run.output.slice(-300),
  );
  rmSync(dir, { recursive: true, force: true });
}

// ── 2. a lost DATE ───────────────────────────────────────────────────────────
{
  const dir = scratchRoot();
  const p = join(dir, 'out', 'dataset.csv');
  const csv = readFileSync(p, 'utf8');
  const lines = csv.split(/\r?\n/);
  const header = lines[0].split(',');
  const at = header.indexOf('measured_at');
  if (at < 0) {
    check('the dataset has a measured_at column', false, 'no measured_at column');
  } else {
    const parts = lines[1].split(',');
    parts[at] = '';
    lines[1] = parts.join(',');
    writeFileSync(p, lines.join('\n'), 'utf8');
    const run = runTest(dir);
    check(
      'a dataset row that lost its date is rejected',
      run.code !== 0 && /date/i.test(run.output),
      run.output.slice(-300),
    );
  }
  rmSync(dir, { recursive: true, force: true });
}

// ── 3. two generations of the receipt file ───────────────────────────────────
{
  const dir = scratchRoot();
  const p = join(dir, 'out', `${MINT}.json`);
  const r = JSON.parse(readFileSync(p, 'utf8'));
  r.generatedAt = '2020-01-01T00:00:00.000Z';
  writeFileSync(p, JSON.stringify(r, null, 2) + '\n', 'utf8');
  const run = runTest(dir);
  check(
    'a receipt file that differs between out/ and data/receipts/ is rejected',
    run.code !== 0 && /receipt files in out\//i.test(run.output),
    run.output.slice(-300),
  );
  rmSync(dir, { recursive: true, force: true });
}

// ── 4. a hand-edited timelines file ──────────────────────────────────────────
{
  const dir = scratchRoot();
  const p = join(dir, 'data', 'timelines.json');
  const t = JSON.parse(readFileSync(p, 'utf8'));
  const first = Object.keys(t.timelines ?? {})[0];
  if (!first) {
    check('the timelines file has an entry', false, 'no entries');
  } else {
    t.timelines[first].claimedUsd = (t.timelines[first].claimedUsd ?? 0) + 1;
    writeFileSync(p, JSON.stringify(t, null, 2) + '\n', 'utf8');
    const run = runTest(dir);
    check(
      'a timelines file that was not produced by its builder is rejected',
      run.code !== 0 && /builder/i.test(run.output),
      run.output.slice(-300),
    );
  }
  rmSync(dir, { recursive: true, force: true });
}

// ── 5. a dataset row whose money was changed ─────────────────────────────────
{
  const dir = scratchRoot();
  const p = join(dir, 'out', 'dataset.csv');
  const csv = readFileSync(p, 'utf8');
  const lines = csv.split(/\r?\n/);
  const header = lines[0].split(',');
  const at = header.indexOf('claimed_usd');
  const atCoverage = header.indexOf('coverage');
  const atDeposited = header.indexOf('deposited_usd');
  const parts = lines[1].split(',');
  // The claim AND the coverage that follows from it. Changing only the claim
  // makes the row internally inconsistent, and the CSV parser now skips such
  // a row - so the mutation would be absorbed by a DIFFERENT guard and would
  // prove nothing about the surfaces check. MEASURED, 2026-12-12.
  const claim = Number(parts[at]) + 1000;
  parts[at] = String(claim);
  parts[atCoverage] = String(Number(parts[atDeposited]) / claim);
  lines[1] = parts.join(',');
  writeFileSync(p, lines.join('\n'), 'utf8');
  const run = runTest(dir);
  check(
    'a dataset row whose claimed amount was changed is rejected',
    run.code !== 0 && /agrees with/i.test(run.output),
    run.output.slice(-300),
  );
  rmSync(dir, { recursive: true, force: true });
}

rmSync(base, { recursive: true, force: true });

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the published-surfaces test catches every defect it claims to catch');
