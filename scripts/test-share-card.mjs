// test-share-card.mjs - the share card must be the data.
//
// WHY
//
// The card is the one artefact a judge sees without reading anything, so
// it carries the most risk of a wrong number. And a card cannot be
// checked by reading it - there is no source to compare it with.
//
// So the card embeds its own numbers inside the PNG as text metadata, and
// this test reads that metadata back and compares it with the committed
// measurement files. If a pixel and a number ever disagree, this fails.
//
// It also rebuilds the expected numbers from the data and compares them
// with `data/share-card.json`, so the card cannot drift from the data
// either.
//
//   node scripts/test-share-card.mjs
//
// Read-only, offline, no network. It does NOT need Python: it reads the
// committed PNG, it does not rebuild it.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The artefacts under test.
 *
 * They can be pointed at another pair of files, which is how the mutation
 * proof works: it mutates a COPY and runs this test against the copy, so
 * the committed artefacts are never touched.
 */
function arg(prefix, fallback) {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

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
console.log('THE SHARE CARD IS THE DATA');
console.log('-'.repeat(68));

const cardPath = arg('--json=', join(ROOT, 'data', 'share-card.json'));
const pngPath = arg('--png=', join(ROOT, 'out', 'share-card.png'));

check('data/share-card.json exists', existsSync(cardPath));
check('out/share-card.png exists', existsSync(pngPath));
if (!existsSync(cardPath) || !existsSync(pngPath)) {
  console.log('');
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}

const card = JSON.parse(readFileSync(cardPath, 'utf8'));
const png = readFileSync(pngPath);

// ── read the PNG's own text metadata ────────────────────────────────────────
//
// A PNG is a sequence of chunks: a length, a four-character type, the
// data and a CRC. The text chunks are type "tEXt" and their data is a
// keyword, a NUL, and the text.
function readPngText(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buffer.subarray(0, 8).equals(signature)) return null;

  const out = {};
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        out[data.toString('latin1', 0, nul)] = data.toString('latin1', nul + 1);
      }
    }
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  return out;
}

function readPngSize(buffer) {
  // IHDR is always the first chunk: width and height are 4 bytes each,
  // big-endian, at offset 16 and 20.
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const meta = readPngText(png);
const size = readPngSize(png);

check('the PNG carries text metadata', meta !== null);
check(
  `the card is 1200x630 (got ${size ? `${size.width}x${size.height}` : 'unknown'})`,
  size && size.width === 1200 && size.height === 630,
);
check(
  `the card stays under 1 MB (${(png.length / 1024).toFixed(1)} KB)`,
  png.length < 1024 * 1024,
);

// ── the numbers in the PNG are the numbers in the JSON ──────────────────────
if (meta) {
  const mismatches = [];
  for (const [key, value] of Object.entries(card.numbers ?? {})) {
    const raw = meta[`liqproof:${key}`];
    if (raw === undefined) {
      mismatches.push(`${key}: missing from the PNG`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      mismatches.push(`${key}: not parseable`);
      continue;
    }
    if (parsed !== value) {
      mismatches.push(`${key}: PNG=${parsed} JSON=${value}`);
    }
  }
  check(
    `the PNG's own metadata matches data/share-card.json (${Object.keys(card.numbers ?? {}).length} numbers)`,
    mismatches.length === 0,
    mismatches.join('; '),
  );
  check(
    'the PNG says what software produced it',
    meta.Software === 'scripts/build-share-card.py',
    meta.Software ?? '(none)',
  );

  // ── the attribution ────────────────────────────────────────────────────────
  //
  // The hackathon requires CoinGecko to be credited wherever its data is
  // shown, and this card shows it. The attribution is a DATA field in
  // data/share-card.json and is embedded in the PNG, so a later edit that
  // drops the credit fails here rather than shipping an uncredited card.
  {
    const attribution = card.attribution;
    check('the card records an attribution', attribution !== undefined);
    if (attribution) {
      check(
        'the attribution credits GeckoTerminal',
        typeof attribution.geckoterminal === 'string' &&
          attribution.geckoterminal.includes('GeckoTerminal'),
        JSON.stringify(attribution.geckoterminal),
      );
      check(
        'the attribution credits CoinGecko',
        typeof attribution.coingecko === 'string' &&
          attribution.coingecko.includes('CoinGecko'),
        JSON.stringify(attribution.coingecko),
      );
      check(
        'the attribution names the CoinGecko API',
        typeof attribution.api === 'string' &&
          attribution.api.includes('CoinGecko API'),
        JSON.stringify(attribution.api),
      );
      check(
        'the PNG carries the same attribution text as the JSON',
        meta.Attribution === attribution.text,
        `PNG=${meta.Attribution ?? '(none)'} | JSON=${attribution.text}`,
      );
    }
  }
}

// ── the numbers are the numbers in the MEASUREMENT FILES ────────────────────
{
  const verified = JSON.parse(
    readFileSync(join(ROOT, 'data', 'verified-impersonators.json'), 'utf8'),
  );
  const chart = JSON.parse(
    readFileSync(join(ROOT, 'data', 'survival-chart.json'), 'utf8'),
  );
  const coverage = JSON.parse(
    readFileSync(join(ROOT, 'data', 'identity-coverage.json'), 'utf8'),
  );
  const harness = JSON.parse(
    readFileSync(join(ROOT, 'data', 'falsifiability-run.json'), 'utf8'),
  );

  const results = verified.results ?? [];
  const claimed = results.reduce(
    (a, r) => a + Number(r.claimed ?? r.liquidity ?? 0),
    0,
  );
  const deposited = results.reduce((a, r) => a + Number(r.deposited ?? 0), 0);
  const n = card.numbers ?? {};

  check(
    `the card's claimed total is the measurement file's (${claimed})`,
    n.claimedUsd === claimed,
    `${n.claimedUsd}`,
  );
  check(
    `the card's deposited total is the measurement file's (${deposited})`,
    n.depositedUsd === deposited,
    `${n.depositedUsd}`,
  );
  check(
    'the card counts the verdicts the measurement file records',
    n.fakeLiquidity ===
      results.filter((r) => r.verdict === 'FAKE_LIQUIDITY').length &&
      n.drained === results.filter((r) => r.verdict === 'DRAINED').length &&
      n.verifiedImpersonators === results.length,
  );
  check(
    'the card states the measured safety claim',
    n.accusationsAgainstCanonicalMints ===
      coverage.summary.accusationsAgainstCanonicalMints &&
      n.adverseFindingsWithheld === coverage.summary.adverseButWithheld,
  );
  check(
    'the card states the harness result',
    n.harnessTrapsCaught === harness.summary.trapsCaught &&
      n.harnessFalsePositives === harness.summary.falsePositives &&
      n.harnessCleanCases === harness.summary.cleanTotal,
  );
  check(
    'the card states the window',
    n.windowDays === chart.window.days &&
      n.windowFrom === chart.window.from &&
      n.windowTo === chart.window.to,
  );
  check(
    'the card states the unflattering band',
    n.lowBandControlPct >= n.lowBandSuspectPct,
    `control=${n.lowBandControlPct} suspect=${n.lowBandSuspectPct}`,
  );
  check(
    'the card states the identity base rate',
    n.suspectImpersonators === chart.identity.suspectImpersonators &&
      n.controlImpersonators === chart.identity.controlImpersonators,
  );
}

// ── the card must say the honest thing ──────────────────────────────────────
{
  const n = card.numbers ?? {};
  check(
    'the card says there were zero accusations against a canonical mint',
    n.accusationsAgainstCanonicalMints === 0,
  );
  check(
    'the card says at least one adverse finding was withheld',
    n.adverseFindingsWithheld >= 1,
  );
  check(
    'the card names the verdict split it is claiming',
    n.fakeLiquidity + n.drained === n.verifiedImpersonators,
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
