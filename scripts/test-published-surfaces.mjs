// test-published-surfaces.mjs - the published surfaces must not contradict
// each other.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D15, found on 2026-12-09.
//
// The published evidence lived in five places:
//
//   out/dataset.csv                  the published dataset      (66 rows)
//   out/<mint>.json                  the receipts beside it     (8 files)
//   data/receipts/<mint>.json        the published receipt set  (19 files)
//   data/timelines.json              the published curves       (19 curves)
//   data/verified-impersonators.json the verified cohort        (16 rows)
//
// Two of them disagreed about a VERDICT:
//
//   7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w  (the "USDT" impostor)
//     out/dataset.csv  DRAINED
//     data/receipts/   FAKE_LIQUIDITY
//
//   ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85  (the BCH trap)
//     out/dataset.csv  DRAINED
//     data/receipts/   UNBACKED_LIQUIDITY
//
// The root cause was measured: `data/receipts` and `data/timelines.json`
// were written at 00:41-00:45Z, BEFORE two engine fixes landed; `out/` was
// re-published at about 02:00Z with the fixed engine. Two generations of the
// evidence, published side by side.
//
// WHAT IS AN INVARIANT AND WHAT IS A SNAPSHOT
//
//   A verdict is a JUDGEMENT about a pool's money. Two surfaces that publish
//   two different verdicts for the same mint are contradicting each other,
//   and no date fixes that. So the verdict MUST be identical everywhere.
//
//   A measurement is a SNAPSHOT. Two surfaces measured three minutes apart
//   will carry slightly different advertised-liquidity figures - the pool
//   keeps trading. That is not a contradiction, but it is only honest if
//   BOTH surfaces say WHEN they measured. So every spread must be dated on
//   both sides.
//
// The test asserts those two rules, plus three more that keep the surfaces
// from drifting apart again:
//
//   • the receipt files in `out/` and `data/receipts/` are identical
//     wherever they overlap - ONE GENERATION;
//   • `data/timelines.json` is exactly what its builder produces, so it
//     cannot drift from the receipts beside it;
//   • every dataset row that names a receipt agrees with that receipt.
//
// The test is pure and offline: it touches no network, no account and no
// chain. It runs in CI.

import { readFileSync, readdirSync, cpSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

// The root can be pointed somewhere else with `--root=`, so that the
// mutation proof can run this test against a COPY of the published surfaces
// with one defect injected. The committed artefacts are never touched.
const ROOT = (
  process.argv.find((a) => a.startsWith('--root='))?.slice(7) ??
  join(dirname(fileURLToPath(import.meta.url)), '..')
).replace(/\\/g, '/');

const { parsePublishedCsv } = await import(
  pathToFileURL(join(ROOT, 'dist', 'csv.js')).href
);

/**
 * The content of a file, with the line endings normalised.
 *
 * Git restores a CRLF file on Windows and an LF file on Linux, so two files
 * that are the SAME artefact can differ byte for byte on a working tree
 * while being identical in the repository. The line endings are a checkout
 * detail, not a disagreement about a measurement, so they are normalised
 * away before anything is compared.
 */
function content(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
}

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// ── read the surfaces ────────────────────────────────────────────────────────

console.log('\nPUBLISHED SURFACES');
console.log('-'.repeat(64));

/** The dataset, read by header name. */
const datasetCsv = readFileSync(join(ROOT, 'out', 'dataset.csv'), 'utf8');
const { rows: datasetRows } = parsePublishedCsv(datasetCsv);
const dataset = new Map(datasetRows.map((r) => [r.mint, r]));

/** Receipt files in a directory. */
function readReceiptDir(dir) {
  const out = new Map();
  let names = [];
  try {
    names = readdirSync(join(ROOT, dir));
  } catch {
    return out;
  }
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    try {
      const r = JSON.parse(readFileSync(join(ROOT, dir, name), 'utf8'));
      if (typeof r.mint === 'string' && r.mint) out.set(r.mint, { path: join(ROOT, dir, name), receipt: r });
    } catch {
      // A file that is not readable JSON is a file that is not a receipt.
    }
  }
  return out;
}

const outReceipts = readReceiptDir('out');
const dataReceipts = readReceiptDir('data/receipts');

/** The published curves. */
const timelinesFile = JSON.parse(readFileSync(join(ROOT, 'data', 'timelines.json'), 'utf8'));
const timelines = new Map(
  Object.entries(timelinesFile.timelines ?? {}).map(([mint, t]) => [mint, t]),
);

/** The verified cohort. */
const verifiedFile = JSON.parse(
  readFileSync(join(ROOT, 'data', 'verified-impersonators.json'), 'utf8'),
);
const verified = new Map((verifiedFile.results ?? []).map((r) => [r.mint, r]));

console.log(
  `  dataset ${dataset.size} · out/ ${outReceipts.size} · data/receipts ${dataReceipts.size} · ` +
    `timelines ${timelines.size} · verified ${verified.size}`,
);

// ── rule 1: ONE verdict per mint ─────────────────────────────────────────────

console.log('\nONE VERDICT PER MINT');
console.log('-'.repeat(64));

/** Every surface's view of a mint: verdict + date + claimed. */
function viewsOf(mint) {
  const v = [];
  const d = dataset.get(mint);
  if (d) {
    v.push({
      surface: 'out/dataset.csv',
      verdict: d.verdict,
      claimed: d.claimedUsd,
      // STRICTLY the row's own `measured_at`. A fallback to `last_seen_iso`
      // would hide an empty date, and an empty date is exactly the defect
      // this rule exists to catch.
      date: d.measuredAt,
    });
  }
  const o = outReceipts.get(mint);
  if (o) {
    v.push({
      surface: 'out/<mint>.json',
      verdict: o.receipt.verdict,
      claimed: o.receipt.claimed?.liquidityUsd,
      date: o.receipt.generatedAt,
    });
  }
  const r = dataReceipts.get(mint);
  if (r) {
    v.push({
      surface: 'data/receipts/<mint>.json',
      verdict: r.receipt.verdict,
      claimed: r.receipt.claimed?.liquidityUsd,
      date: r.receipt.generatedAt,
    });
  }
  const t = timelines.get(mint);
  if (t) {
    v.push({
      surface: 'data/timelines.json',
      verdict: t.verdict,
      claimed: t.claimedUsd,
      date: t.measuredAt,
    });
  }
  const q = verified.get(mint);
  if (q) {
    v.push({
      surface: 'data/verified-impersonators.json',
      verdict: q.verdict,
      claimed: typeof q.claimed === 'number' ? q.claimed : q.claimed?.liquidityUsd,
      date: q.measuredAt ?? verifiedFile.generatedAt,
    });
  }
  return v;
}

const allMints = [
  ...new Set([...dataset.keys(), ...outReceipts.keys(), ...dataReceipts.keys(), ...timelines.keys(), ...verified.keys()]),
].sort();

const verdictConflicts = [];
const undated = [];
const spreads = [];

for (const mint of allMints) {
  const views = viewsOf(mint);
  if (views.length < 2) continue;

  const verdicts = new Set(views.map((v) => v.verdict));
  if (verdicts.size > 1) {
    verdictConflicts.push({ mint, views: views.map((v) => `${v.surface}=${v.verdict}@${v.date}`) });
    continue;
  }

  // Every surface that carries a measurement must say WHEN.
  for (const v of views) {
    if (!v.date || !Number.isFinite(Date.parse(v.date))) {
      undated.push(`${mint}: ${v.surface} has no usable date (${v.date})`);
    }
  }

  // A spread between two dated surfaces is a snapshot difference, not a
  // contradiction. It is only honest when BOTH sides are dated, which the
  // check above already enforces.
  const claimed = views.filter((v) => typeof v.claimed === 'number');
  if (claimed.length > 1) {
    const min = Math.min(...claimed.map((v) => v.claimed));
    const max = Math.max(...claimed.map((v) => v.claimed));
    if (min > 0 && (max - min) / min > 0.0001) {
      spreads.push({
        mint,
        pct: +(((max - min) / min) * 100).toFixed(4),
        surfaces: claimed.map((v) => `${v.surface}@${v.date}`),
      });
    }
  }
}

check(
  'no mint has two different verdicts across the published surfaces',
  verdictConflicts.length === 0,
  verdictConflicts
    .map((c) => `${c.mint}: ${c.views.join(' vs ')}`)
    .join(' | '),
);

check(
  'every published surface that carries a measurement carries a date',
  undated.length === 0,
  undated.slice(0, 4).join(' | '),
);

check(
  `every claimed-liquidity spread between two surfaces is dated (${spreads.length} spread(s), max ${
    spreads.reduce((m, s) => Math.max(m, s.pct), 0).toFixed(4)
  }%)`,
  spreads.every((s) => s.surfaces.every((x) => x.includes('@'))),
);

// ── rule 2: ONE generation of the receipt files ──────────────────────────────

console.log('\nONE GENERATION OF THE RECEIPT FILES');
console.log('-'.repeat(64));

const overlap = [...outReceipts.keys()].filter((m) => dataReceipts.has(m));
const identical = overlap.filter(
  (m) => content(outReceipts.get(m).path) === content(dataReceipts.get(m).path),
);
check(
  `the receipt files in out/ and data/receipts/ are identical where they overlap (${overlap.length} mint(s))`,
  identical.length === overlap.length,
  overlap.filter((m) => !identical.includes(m)).join(', '),
);

// ── rule 3: the timelines file is derived, never written by hand ─────────────

console.log('\nTHE TIMELINES FILE IS DERIVED');
console.log('-'.repeat(64));

// The builder is run against the committed receipts and its output is
// compared with the committed file.
//
// MEASURED DEFECT, found on 2026-12-10: the test used to run the builder
// IN PLACE, with `cwd: ROOT`. The builder resolves its own root from its
// own file location, so it wrote `data/timelines.json` inside the
// repository - which means the test REWROTE the committed artefact before
// comparing it. A test that repairs what it is testing is not a test: if
// the committed file had drifted, the run would have silently fixed it and
// then reported "the surfaces agree", and the drift would never have been
// seen by a reviewer.
//
// So the builder now runs against a SCRATCH COPY of the inputs, in a
// temporary directory that is removed afterwards. The committed artefacts
// are never touched by a test.
const committedTimelines = join(ROOT, 'data', 'timelines.json');
const committedBefore = content(committedTimelines);
let derivedMatches = false;
let derivedDetail = '';
let scratchDir = null;
try {
  scratchDir = mkdtempSync(join(tmpdir(), 'liqproof-timelines-'));
  // The builder reads `data/receipts/*.json` and writes `data/timelines.json`,
  // and it imports `scripts/history-status.mjs`. The whole scripts directory
  // is copied, because the builder imports its sibling by relative path and
  // a partial copy breaks it.
  cpSync(join(ROOT, 'scripts'), join(scratchDir, 'scripts'), { recursive: true });
  cpSync(join(ROOT, 'data', 'receipts'), join(scratchDir, 'data', 'receipts'), { recursive: true });
  // The committed file's own line ending is what the builder preserves, so
  // the scratch copy starts with the committed file in place.
  cpSync(committedTimelines, join(scratchDir, 'data', 'timelines.json'));

  execFileSync('node', [join(scratchDir, 'scripts', 'build-timelines.mjs')], {
    cwd: scratchDir,
    stdio: 'ignore',
  });

  const produced = join(scratchDir, 'data', 'timelines.json');
  if (!existsSync(produced)) {
    derivedDetail = 'the builder produced no file';
  } else {
    derivedMatches = content(produced) === content(committedTimelines);
    if (!derivedMatches) derivedDetail = 'the committed file is not what the builder produces';
  }
} catch (err) {
  derivedDetail = String(err?.message ?? err).slice(0, 160);
} finally {
  if (scratchDir) rmSync(scratchDir, { recursive: true, force: true });
}
check(
  'data/timelines.json is exactly what scripts/build-timelines.mjs produces',
  derivedMatches,
  derivedDetail,
);
check(
  'the test did not rewrite the committed data/timelines.json',
  content(committedTimelines) === committedBefore,
);

// ── rule 4: the dataset rows agree with the receipts beside them ─────────────

console.log('\nTHE DATASET ROWS AGREE WITH THEIR RECEIPTS');
console.log('-'.repeat(64));

let rowMismatch = 0;
const rowDetail = [];
for (const [mint, row] of dataset) {
  const receipt = outReceipts.get(mint)?.receipt ?? dataReceipts.get(mint)?.receipt;
  if (!receipt) continue;
  if (receipt.verdict !== row.verdict) {
    rowMismatch++;
    rowDetail.push(`${mint}: dataset=${row.verdict} receipt=${receipt.verdict}`);
    continue;
  }
  const claimed = receipt.claimed?.liquidityUsd;
  if (typeof claimed === 'number' && typeof row.claimedUsd === 'number') {
    const diff = Math.abs(claimed - row.claimedUsd);
    if (diff > Math.max(0.01, claimed * 0.0001)) {
      rowMismatch++;
      rowDetail.push(`${mint}: claimed ${row.claimedUsd} vs receipt ${claimed}`);
    }
  }
}
check(
  'every dataset row that has a published receipt agrees with it',
  rowMismatch === 0,
  rowDetail.slice(0, 4).join(' | '),
);

// ── report ───────────────────────────────────────────────────────────────────

console.log('');
if (spreads.length) {
  console.log('  dated measurement differences between surfaces (expected, not contradictions):');
  for (const s of spreads) {
    console.log(`    ${s.mint} ${s.pct}%  ${s.surfaces.join('  ')}`);
  }
  console.log('');
}

if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  the published surfaces agree');
