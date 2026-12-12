// test-published-parsers.mjs - the published dataset is read correctly by
// every reader.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT D11, found on 2026-12-09.
//
// The published dataset grew from ten columns to twelve. `src/mcp.ts` still
// counted the columns (`parts.length !== 10`) and read them by position, so
// it rejected EVERY row of the committed file. The hosted server then
// answered:
//
//   survival_stats      -> total: 0, fake: 0, consistent: 0, byVerdict: {}
//   find_fake_liquidity -> findings: [], candidatesConsidered: 0
//
// while the file it had just downloaded held sixty-six rows, five of them
// accusatory. A tool that answers "there is nothing here" when there is
// something is worse than a tool that fails loudly.
//
// MEASURED DEFECT D13, same day: the published CSV stores
// `self_denominated_pct` as a PERCENTAGE, and the published receipt carried
// it straight through as if it were a fraction. The receipt rendered
// "9999.998%" and its flag thresholds fired on a value a hundred times too
// large.
//
// MEASURED DEFECT D14, same day: `provenance.origin` and
// `provenance.measuredAt` were DOCUMENTED in `src/published.ts` and did not
// exist. Across all twenty-seven committed published receipts the count was
// zero.
//
// WHAT THE TEST DOES
//
// It serves the committed `out/dataset.csv` from a LOCAL HTTP server (a
// loopback socket, no egress, no account) and then calls the REAL hosted
// code paths against it:
//
//   • `dispatchTool('survival_stats', ...)`      -> must count the rows
//   • `dispatchTool('find_fake_liquidity', ...)` -> must find the findings
//   • `fetchPublishedEvidence(mint)`             -> the fallback receipt
//   • `publishedReceipt(evidence)`               -> the receipt's own shape
//
// and checks the numbers, the units and the provenance labels.
//
// The test is offline: the only socket it opens is on 127.0.0.1.

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchTool } from '../dist/mcp.js';
import { fetchPublishedEvidence, fetchPublishedReceipt, publishedReceipt } from '../dist/published.js';
import { parsePublishedCsv, splitCsvLine, splitCsvRecords } from '../dist/csv.js';
import { buildPublishedDashboard } from '../dist/dashboard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// The dataset can be pointed somewhere else with `--dataset=`, so that the
// mutation proof can run this test against a REORDERED or RESCALED copy of
// the published file. The committed artefact is never touched.
const DATASET_PATH = (
  process.argv.find((a) => a.startsWith('--dataset='))?.slice(10) ??
  join(ROOT, 'out', 'dataset.csv')
).replace(/\\/g, '/');
const IS_COMMITTED = DATASET_PATH.endsWith('out/dataset.csv');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// ── the committed file ───────────────────────────────────────────────────────

console.log('\nPUBLISHED DATASET PARSERS');
console.log('-'.repeat(64));

const csv = readFileSync(DATASET_PATH, 'utf8');
const { rows, skipped } = parsePublishedCsv(csv);

check('the shared parser reads the committed dataset', rows.length > 0, `${rows.length} rows`);
check('the shared parser skips nothing', skipped === 0, `${skipped} skipped`);

const headerNames = csv.split(/\r?\n/)[0].split(',').map((h) => h.trim());
for (const needed of ['mint', 'verdict', 'claimed_usd', 'deposited_usd', 'self_denominated_pct']) {
  check(`the dataset has a "${needed}" column`, headerNames.includes(needed), headerNames.join(','));
}
if (IS_COMMITTED) {
  check(
    'the committed dataset has twelve columns',
    headerNames.length === 12,
    `${headerNames.length} columns`,
  );
}

// ── A MALFORMED MEASUREMENT IS SKIPPED, NEVER REPAIRED ───────────────────────
//
// MEASURED DEFECT, found in the 2026-12-12 continuation audit.
//
// The shared parser used to turn every missing or malformed money field into
// ZERO. Zero is not a neutral fallback in this product: it is the statement
// "the pool holds no money". A corrupt `deposited_usd` cell could therefore
// turn a funded pool into an empty one. The dashboard rendered the same cell
// as an em dash, while the hosted receipt rendered it as zero - two public
// surfaces disagreeing about one committed row.
//
// A measurement row is now all-or-nothing. These cases drive the real parser
// and prove that it skips the bad row and counts it.
console.log('\nA MALFORMED MEASUREMENT IS SKIPPED, NEVER REPAIRED');
console.log('-'.repeat(64));

/** One synthetic CSV line, using the committed header by name. */
function syntheticLine(overrides = {}) {
  const values = {
    mint: 'SyntheticMint1111111111111111111111111111111',
    symbol: 'TEST',
    verdict: 'CONSISTENT',
    claimed_usd: '1000',
    deposited_usd: '500',
    coverage: '0.5',
    self_denominated_pct: '50',
    price_impact: '',
    first_seen_iso: '2026-12-12T00:00:00.000Z',
    last_seen_iso: '2026-12-12T00:00:00.000Z',
    impersonates: '',
    measured_at: '2026-12-12T00:00:00.000Z',
    ...overrides,
  };
  return headerNames.map((name) => values[name] ?? '').join(',');
}

{
  const valid = syntheticLine({ mint: 'ValidMint11111111111111111111111111111111111' });
  // Each malformed row is broken in ONE way only. A row that is broken in
  // two ways at once proves neither rule: it is skipped by whichever rule
  // catches it first, so removing that rule changes nothing.
  //
  // The malformed claim and the missing deposit are accompanied by numbers
  // that AGREE with each other, so the coverage relation (deposited /
  // claimed) holds and cannot be the rule that skips them.
  const badClaim = syntheticLine({
    mint: 'BadClaim11111111111111111111111111111111111',
    claimed_usd: 'not-a-number',
    deposited_usd: '0',
    coverage: '0',
  });
  const badDeposit = syntheticLine({
    mint: 'BadDeposit111111111111111111111111111111111',
    deposited_usd: '',
    coverage: '0',
  });
  const badShare = syntheticLine({ mint: 'BadShare11111111111111111111111111111111111', self_denominated_pct: '101' });
  const badImpact = syntheticLine({ mint: 'BadImpact1111111111111111111111111111111111', price_impact: 'not-a-number' });

  const parsed = parsePublishedCsv(
    [headerNames.join(','), valid, badClaim, badDeposit, badShare, badImpact].join('\n'),
  );

  check(
    'the one valid row is kept',
    parsed.rows.length === 1 && parsed.rows[0]?.mint.startsWith('ValidMint'),
    `${parsed.rows.length} rows`,
  );
  check(
    'the four malformed rows are counted',
    parsed.skipped === 4,
    `${parsed.skipped} skipped`,
  );
  check(
    'a malformed claim is never repaired to zero',
    !parsed.rows.some((r) => r.mint.startsWith('BadClaim')),
  );
  check(
    'a missing deposit is never repaired to zero',
    !parsed.rows.some((r) => r.mint.startsWith('BadDeposit')),
  );
  check(
    'an impossible self-denominated share is rejected',
    !parsed.rows.some((r) => r.mint.startsWith('BadShare')),
  );
  check(
    'a malformed PRESENT impact is rejected, while an absent one is allowed',
    !parsed.rows.some((r) => r.mint.startsWith('BadImpact')) &&
      parsed.rows[0]?.priceImpact === null,
  );
}

// ── THE COVERAGE MUST BE THE COVERAGE ────────────────────────────────────────
//
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// parser checked that the three money cells were numbers, but not that they
// agreed with each other. A row that claimed $100, deposited $0 and reported
// 999 was admitted, and the receipt printed it as "coverage 99900%". A row is
// ONE measurement seen three ways: the claim, the deposit and the ratio
// between them. When they contradict each other the row is broken.
console.log('\nTHE COVERAGE MUST BE THE COVERAGE');
console.log('-'.repeat(64));

{
  const valid = syntheticLine({ mint: 'GoodCoverage11111111111111111111111111111111' });
  const absurd = syntheticLine({
    mint: 'AbsurdCoverage11111111111111111111111111111111',
    claimed_usd: '100',
    deposited_usd: '0',
    coverage: '999',
  });
  const wrong = syntheticLine({
    mint: 'WrongCoverage111111111111111111111111111111111',
    claimed_usd: '1000',
    deposited_usd: '500',
    coverage: '0.6',
  });
  const zeroClaim = syntheticLine({
    mint: 'ZeroClaim111111111111111111111111111111111111',
    claimed_usd: '0',
    deposited_usd: '0',
    coverage: '0',
  });
  const zeroClaimWithDeposit = syntheticLine({
    mint: 'ZeroClaimDeposit1111111111111111111111111111111',
    claimed_usd: '0',
    deposited_usd: '5',
    coverage: '0',
  });
  const rounded = syntheticLine({
    mint: 'RoundedCoverage1111111111111111111111111111111',
    claimed_usd: '1000',
    deposited_usd: '500',
    coverage: '0.5003',
  });

  const parsed = parsePublishedCsv(
    [
      headerNames.join(','),
      valid,
      absurd,
      wrong,
      zeroClaim,
      zeroClaimWithDeposit,
      rounded,
    ].join('\n'),
  );

  check(
    'a coverage that contradicts the claim and the deposit is skipped',
    !parsed.rows.some((r) => r.mint.startsWith('AbsurdCoverage')),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'a coverage that is merely WRONG is skipped too',
    !parsed.rows.some((r) => r.mint.startsWith('WrongCoverage')),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'a claim of zero with a deposit is skipped',
    !parsed.rows.some((r) => r.mint.startsWith('ZeroClaimDeposit')),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'a rounded coverage is still admitted',
    parsed.rows.some((r) => r.mint.startsWith('RoundedCoverage')),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'a claim of zero with no deposit is admitted',
    parsed.rows.some((r) => r.mint.startsWith('ZeroClaim111')),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'the broken rows are counted',
    parsed.skipped === 3,
    `${parsed.skipped} skipped`,
  );
}

// ── a quoted newline is CONTENT, not a row break ─────────────────────────────
//
// MEASURED DEFECT, found by the 2026-12-12 adversarial review: the parser
// split the file on newlines before unquoting, so a token whose on-chain
// symbol contained a newline forged a second dataset row. The symbol comes
// from the chain and is attacker-controlled.
{
  const header =
    'mint,symbol,verdict,claimed_usd,deposited_usd,coverage,self_denominated_pct,price_impact,first_seen_iso,last_seen_iso,impersonates,measured_at';
  const rowA =
    'AAA,"EVIL\nBBB,FAKE,FAKE_LIQUIDITY",CONSISTENT,1000,10,0.01,50,,2026-01-01,2026-01-01,,2026-01-01T00:00:00Z';
  const rowC =
    'CCC,USDC,CONSISTENT,1000,10,0.01,50,,2026-01-01,2026-01-01,,2026-01-01T00:00:00Z';
  const text = [header, rowA, rowC].join('\n');

  check(
    'the record splitter keeps a quoted newline inside its record',
    splitCsvRecords(text).length === 3,
    `${splitCsvRecords(text).length} records`,
  );
  const parsed = parsePublishedCsv(text);
  check('a quoted newline does not forge a row', parsed.rows.length === 2, `${parsed.rows.length} rows`);
  check(
    'the newline stays inside the symbol',
    parsed.rows[0]?.symbol === 'EVIL\nBBB,FAKE,FAKE_LIQUIDITY',
    JSON.stringify(parsed.rows[0]?.symbol),
  );
  check(
    'the injected mint never becomes a row',
    !parsed.rows.some((r) => r.mint === 'BBB'),
    parsed.rows.map((r) => r.mint).join(','),
  );
  check(
    'the row after it is still read',
    parsed.rows[1]?.mint === 'CCC',
    parsed.rows[1]?.mint,
  );

  // A truncated file (an odd quote) must not swallow the tail.
  const truncated = [header, rowA, 'BBB,"an unterminated quote', rowC].join('\n');
  const tail = parsePublishedCsv(truncated);
  check(
    'an unbalanced quote does not swallow the rows after it',
    tail.rows.some((r) => r.mint === 'CCC'),
    `rows: ${tail.rows.map((r) => r.mint).join(',')}`,
  );
  check(
    'and the broken row is counted, not guessed at',
    tail.skipped >= 1,
    `${tail.skipped} skipped`,
  );
}

/**
 * The RAW value of one cell, read by header name from the CSV text.
 */
function rawCell(text, mint, column) {
  const ls = text.split(/\r?\n/).filter((l) => l.trim());
  const h = ls[0].split(',').map((x) => x.trim());
  const at = h.indexOf(column);
  const ma = h.indexOf('mint');
  if (at < 0 || ma < 0) return '';
  for (const line of ls.slice(1)) {
    const p = line.split(',');
    if ((p[ma] ?? '').trim() !== mint) continue;
    return (p[at] ?? '').trim();
  }
  return '';
}

// A row that exists, with a verdict and money in it.
const accusatory = rows.find((r) => ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict));
check('the committed dataset has an accusatory row', Boolean(accusatory), String(accusatory?.mint));

// ── a local server for the hosted code to read ───────────────────────────────

// A second source with ONE corrupt measurement. It exercises the count that
// travels with every published receipt, and it proves that the count belongs
// to this source rather than to the largest malformed file the process has
// happened to read.
const csvLines = csv.split(/\r?\n/).filter((l) => l.trim());
const corruptParts = splitCsvLine(csvLines[1]);
const claimedColumn = headerNames.indexOf('claimed_usd');
corruptParts[claimedColumn] = 'not-a-number';
const malformedCsv = [csvLines[0], corruptParts.join(','), ...csvLines.slice(2)].join('\n');

const server = createServer((req, res) => {
  if (req.url && req.url.includes('malformed') && req.url.includes('dataset.csv')) {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end(malformedCsv);
    return;
  }
  if (req.url && req.url.includes('dataset.csv')) {
    res.writeHead(200, { 'content-type': 'text/csv' });
    res.end(csv);
    return;
  }
  // The receipt-file gate: one file that accuses the canonical token, one
  // with an unknown verdict, one that is legitimate.
  const receiptFile = (r) => {
    if (req.url && req.url.startsWith(r.base)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body));
      return true;
    }
    return false;
  };
  if (receiptFile(RECEIPT_BAD)) return;
  if (receiptFile(RECEIPT_UNKNOWN)) return;
  if (receiptFile(RECEIPT_GOOD)) return;
  if (receiptFile(RECEIPT_FLAGGED)) return;
  if (receiptFile(RECEIPT_SHAPELESS)) return;
  res.writeHead(404);
  res.end('not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const datasetUrl = `http://127.0.0.1:${port}/out/dataset.csv`;
const malformedDatasetUrl = `http://127.0.0.1:${port}/malformed/dataset.csv`;
// Keep the detail lookup on the loopback server too. The detail file is not
// what this test is measuring, and the test must not depend on the public
// GitHub URL being reachable.
const detailUrl = `http://127.0.0.1:${port}/data/details.json`;

// ── the receipt-file gate ───────────────────────────────────────────────────
//
// MEASURED DEFECT, found by the 2026-12-12 adversarial review: the receipt
// file path - the default answer of the hosted server - was served before
// any accusation gate ran. These three files are the exact cases.
const RECEIPT_BAD = {
  base: '/receipts-bad/',
  mint: 'GateBad111111111111111111111111111111111111',
  body: {
    mint: 'GateBad111111111111111111111111111111111111',
    verdict: 'FAKE_LIQUIDITY',
    generatedAt: '2026-12-09T00:00:00.000Z',
    identity: {
      canonical: {
        status: 'canonical',
        impersonates: { name: 'Tether', symbol: 'USDT', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
      },
    },
    // The file is otherwise WELL SHAPED: only the accusation is wrong, so
    // the file is refused by the accusation gate and not by the shape check.
    // A fixture that is broken in two ways at once proves neither.
    claimed: { liquidityUsd: 1000, sources: [], priceUsd: 0 },
    real: { depositedUsd: 10 },
  },
};
const RECEIPT_UNKNOWN = {
  base: '/receipts-unknown/',
  mint: 'GateUnknown1111111111111111111111111111111111',
  body: {
    mint: 'GateUnknown1111111111111111111111111111111111',
    verdict: 'TOTALLY_FAKE',
    generatedAt: '2026-12-09T00:00:00.000Z',
    // Well shaped on purpose: only the VERDICT is unknown, so the file is
    // refused by the verdict check and not by the shape check.
    claimed: { liquidityUsd: 1000, sources: [], priceUsd: 0 },
    real: { depositedUsd: 10 },
  },
};
const RECEIPT_GOOD = {
  base: '/receipts-good/',
  mint: 'GateGood1111111111111111111111111111111111111',
  body: {
    mint: 'GateGood1111111111111111111111111111111111111',
    verdict: 'DRAINED',
    generatedAt: '2026-12-09T00:00:00.000Z',
    identity: { canonical: { status: 'impersonator' } },
    claimed: { liquidityUsd: 1000, sources: [], priceUsd: 0 },
    real: { depositedUsd: 10 },
  },
};
// MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
// gate checked the VERDICT, but the file carries more than a verdict. A file
// that resolves the mint to the CANONICAL token and still carries an
// IMPERSONATION flag is an accusation against the genuine project, and it
// was served untouched.
//
// The verdict here makes NO accusation, so the accusation gate does not
// apply: the FLAG is the only thing wrong with this file. A fixture that
// is wrong in two ways at once proves neither rule.
const RECEIPT_FLAGGED = {
  base: '/receipts-flagged/',
  mint: 'GateFlagged11111111111111111111111111111111111',
  body: {
    mint: 'GateFlagged11111111111111111111111111111111111',
    verdict: 'UNBACKED_LIQUIDITY',
    generatedAt: '2026-12-09T00:00:00.000Z',
    identity: { canonical: { status: 'canonical' } },
    flags: ['IMPERSONATION'],
    claimed: { liquidityUsd: 1000, sources: [], priceUsd: 0 },
    real: { depositedUsd: 10 },
  },
};
// The same review: a receipt file missing the fields a reader dereferences
// renders fine as JSON and CRASHES as Markdown. It is not a receipt.
const RECEIPT_SHAPELESS = {
  base: '/receipts-shapeless/',
  mint: 'GateShapeless1111111111111111111111111111111111',
  body: {
    mint: 'GateShapeless1111111111111111111111111111111111',
    verdict: 'DRAINED',
    generatedAt: '2026-12-09T00:00:00.000Z',
    identity: { canonical: { status: 'impersonator' } },
    // `claimed` and `real` are missing on purpose.
  },
};

try {
  // ── D11: the hosted tools must SEE the rows ───────────────────────────────
  console.log('\nTHE HOSTED TOOLS SEE THE ROWS (D11)');
  console.log('-'.repeat(64));

  const stats = JSON.parse(
    await dispatchTool('survival_stats', { days: 3650 }, { hosted: true, datasetUrl }),
  );
  check(
    `survival_stats counts every row (${stats.total})`,
    stats.total === rows.length,
    `expected ${rows.length}, got ${stats.total}`,
  );
  check(
    'survival_stats skips no rows',
    stats.malformedRowsSkipped === 0,
    `${stats.malformedRowsSkipped} skipped`,
  );
  check(
    'survival_stats reports a non-empty verdict breakdown',
    Object.keys(stats.byVerdict ?? {}).length > 0,
    JSON.stringify(stats.byVerdict),
  );
  check(
    'survival_stats counts the accusatory verdicts',
    (stats.fake ?? 0) > 0,
    `fake=${stats.fake}`,
  );

  const sweep = JSON.parse(
    await dispatchTool('find_fake_liquidity', { limit: 25, min_claimed_usd: 0 }, { hosted: true, datasetUrl }),
  );
  check(
    `find_fake_liquidity finds the accusatory rows (${sweep.findings.length})`,
    sweep.findings.length > 0,
    JSON.stringify(sweep).slice(0, 200),
  );
  check(
    'find_fake_liquidity skips no rows',
    sweep.malformedRowsSkipped === 0,
    `${sweep.malformedRowsSkipped} skipped`,
  );
  check(
    'find_fake_liquidity considers every row',
    sweep.candidatesConsidered === rows.length,
    `expected ${rows.length}, got ${sweep.candidatesConsidered}`,
  );

  // The values must be RIGHT, not merely present. A parser that reads by
  // POSITION would still return sixty-six rows from a reordered file - it
  // would just return the wrong numbers, which is worse.
  const target = [...rows]
    .filter((r) => ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'].includes(r.verdict))
    .sort((a, b) => (b.claimedUsd ?? 0) - (a.claimedUsd ?? 0))[0];
  const found = sweep.findings.find((f) => f.mint === target?.mint);
  check(
    'the hosted sweep reports the amount from the claimed_usd column',
    Boolean(found) && found.claimedUsd === target.claimedUsd,
    found ? `${found.claimedUsd} vs ${target?.claimedUsd}` : 'not found',
  );
  check(
    'the hosted sweep reports the verdict from the verdict column',
    Boolean(found) && found.verdict === target.verdict,
    found ? `${found.verdict} vs ${target?.verdict}` : 'not found',
  );
  check(
    'the hosted sweep reports the deposit from the deposited_usd column',
    Boolean(found) && found.depositedUsd === target.depositedUsd,
    found ? `${found.depositedUsd} vs ${target?.depositedUsd}` : 'not found',
  );

  // ── D13: the units ────────────────────────────────────────────────────────
  console.log('\nTHE UNITS ARE FRACTIONS (D13)');
  console.log('-'.repeat(64));

  const csvPct = rows.find((r) => r.selfDenominatedPct !== null && r.selfDenominatedPct > 0);
  check(
    'the shared parser returns a FRACTION for self_denominated_pct',
    Boolean(csvPct) && csvPct.selfDenominatedPct <= 1,
    csvPct ? `${csvPct.selfDenominatedPct}` : 'no row',
  );

  const evidence = await fetchPublishedEvidence(accusatory.mint, { datasetUrl, detailUrl });
  check('the published fallback covers the accusatory mint', Boolean(evidence), String(accusatory.mint));

  // ── THE MALFORMED COUNT BELONGS TO ONE SOURCE ──────────────────────────────
  //
  // MEASURED DEFECT, found in the 2026-12-12 continuation audit: the
  // accessor returned the LARGEST malformed count seen in any cached
  // dataset. Once a corrupt source had been read, every later receipt -
  // including one from a clean source - said that rows had been skipped.
  // The count is a property of the file, so it must be looked up by the
  // exact source URL.
  {
    const malformedEvidence = await fetchPublishedEvidence(accusatory.mint, {
      datasetUrl: malformedDatasetUrl,
      detailUrl,
    });
    check(
      'the corrupt source reports its own malformed row',
      malformedEvidence?.malformedRowsSkipped === 1,
      `${malformedEvidence?.malformedRowsSkipped} skipped`,
    );

    const cleanEvidenceAgain = await fetchPublishedEvidence(accusatory.mint, { datasetUrl, detailUrl });
    check(
      'a clean source is not charged for another source\'s malformed rows',
      cleanEvidenceAgain?.malformedRowsSkipped === 0,
      `${cleanEvidenceAgain?.malformedRowsSkipped} skipped`,
    );
  }

  const receipt = publishedReceipt(evidence);

  // EXACTLY the raw CSV percentage divided by a hundred. A range check would
  // pass on a value that is a hundred times too small as well as one that is
  // a hundred times too large; this does not.
  const rawPct = Number(rawCell(csv, accusatory.mint, 'self_denominated_pct'));
  const expectedFraction = rawPct / 100;
  check(
    'the published receipt carries EXACTLY the CSV percentage divided by 100',
    Number.isFinite(expectedFraction) &&
      Math.abs(receipt.real.selfDenominatedPct - expectedFraction) < 1e-12,
    `${receipt.real.selfDenominatedPct} vs ${expectedFraction}`,
  );
  check(
    'the shared parser agrees with the receipt',
    Math.abs((rows.find((r) => r.mint === accusatory.mint)?.selfDenominatedPct ?? -1) - expectedFraction) < 1e-12,
    `${rows.find((r) => r.mint === accusatory.mint)?.selfDenominatedPct} vs ${expectedFraction}`,
  );
  check(
    'the published receipt carries a FRACTION in real.selfDenominatedPct',
    receipt.real.selfDenominatedPct >= 0 && receipt.real.selfDenominatedPct <= 1,
    String(receipt.real.selfDenominatedPct),
  );

  const pctText = receipt.summary.match(/([\d.]+)% of the claim is the token itself/)?.[1];
  check(
    'the published receipt summary prints a percentage, not a scaled one',
    pctText !== undefined && Number(pctText) <= 100,
    `printed ${pctText}%`,
  );

  // The hosted sweep must carry the same fraction.
  const finding = sweep.findings.find((f) => f.mint === accusatory.mint) ?? sweep.findings[0];
  check(
    'the hosted sweep carries a FRACTION for selfDenominatedPct',
    finding && finding.selfDenominatedPct >= 0 && finding.selfDenominatedPct <= 1,
    finding ? String(finding.selfDenominatedPct) : 'no finding',
  );

  // ── THE DASHBOARD CONSUMER READS IT THE SAME WAY ──────────────────────────
  //
  // MEASURED GAP, found in the 2026-12-10 audit. The hosted MCP tools and
  // the published fallback share `src/csv.ts`, and they were tested. The
  // DASHBOARD - the HTML artefact people actually open - has its own
  // consumer, and it was not covered by the mutation proof: a dashboard
  // that read the columns by POSITION would still render sixty-six rows,
  // just with the wrong numbers in them, and the mutation proof would not
  // have noticed.
  //
  // So the dashboard is driven here with the SAME file the hosted tools
  // read, and the numbers it renders are compared with the numbers the
  // parser produced.
  console.log('\nTHE DASHBOARD READS THE DATASET THE SAME WAY');
  console.log('-'.repeat(64));

  const dash = buildPublishedDashboard(csv, '');
  check(
    `the dashboard renders every row (${dash.rows})`,
    dash.rows === rows.length,
    `expected ${rows.length}, got ${dash.rows}`,
  );
  check('the dashboard skips no rows', dash.skipped === 0, `${dash.skipped} skipped`);

  const dashHtml = dash.result.html;
  const target2 = rows.find((r) => r.verdict === 'FAKE_LIQUIDITY') ?? rows[0];
  check(
    'the dashboard renders the verdict from the verdict column',
    dashHtml.includes(target2.verdict),
    `${target2.verdict} is not in the HTML`,
  );
  check(
    'the dashboard renders the mint from the mint column',
    dashHtml.includes(target2.mint),
    `${target2.mint} is not in the HTML`,
  );

  // The dashboard renders the money in a COMPACT form ($5.55B) and keeps the
  // exact number in a `data-sort` attribute, which is what the table's
  // sorting reads. The exact number is what the test checks: a dashboard
  // that read the wrong column would render a plausible-looking amount, and
  // only the exact value shows that it read the wrong one.
  const { plainNumber } = await import('../dist/dashboard.js');
  check(
    'the dashboard renders the claimed amount from the claimed_usd column',
    dashHtml.includes(`data-sort="${plainNumber(target2.claimedUsd)}"`),
    `${plainNumber(target2.claimedUsd)} is not in the HTML`,
  );
  check(
    'the dashboard renders the deposit from the deposited_usd column',
    dashHtml.includes(`data-sort="${plainNumber(target2.depositedUsd)}"`),
    `${plainNumber(target2.depositedUsd)} is not in the HTML`,
  );

  // The dashboard's own CSV output must carry the CANONICAL column order -
  // `CSV_HEADER` from `src/csv.ts` - whatever order it read the file in.
  // That is why a reordered file still produces the same published dataset.
  const { CSV_HEADER } = await import('../dist/csv.js');
  const rebuiltHeader = dash.result.csv.split(/\r?\n/)[0].split(',');
  check(
    'the dashboard writes the canonical column order',
    rebuiltHeader.join(',') === CSV_HEADER.join(','),
    `${rebuiltHeader.join(',')} vs ${CSV_HEADER.join(',')}`,
  );
  if (IS_COMMITTED) {
    check(
      'the canonical order is the order the committed file uses',
      headerNames.join(',') === CSV_HEADER.join(','),
      `${headerNames.join(',')} vs ${CSV_HEADER.join(',')}`,
    );
  }

  // The dashboard must carry the measurement date of the row it renders. It
  // prints it in a short form (the `T` becomes a space, the milliseconds
  // are dropped), so the test checks that form.
  const shortMeasuredAt = target2.measuredAt.replace('T', ' ').replace(/\.\d+Z$/, 'Z');
  check(
    'the dashboard renders the measured_at of the row',
    dashHtml.includes(shortMeasuredAt),
    `${shortMeasuredAt} is not in the HTML`,
  );

  // ── D14: the provenance labels exist ───────────────────────────────────────
  console.log('\nTHE PROVENANCE LABELS EXIST (D14)');
  console.log('-'.repeat(64));

  check(
    'the published receipt carries provenance.origin',
    receipt.provenance?.origin === 'published-dataset',
    String(receipt.provenance?.origin),
  );
  check(
    'the published receipt carries provenance.measuredAt',
    typeof receipt.provenance?.measuredAt === 'string' && receipt.provenance.measuredAt.length > 0,
    String(receipt.provenance?.measuredAt),
  );
  check(
    'the published receipt carries measured_at',
    typeof receipt.measured_at === 'string' && receipt.measured_at.length > 0,
    String(receipt.measured_at),
  );
  check(
    'measured_at is the measurement date, not the render date',
    receipt.measured_at !== receipt.generatedAt || receipt.generatedAt.startsWith(receipt.measured_at.slice(0, 10)),
    `${receipt.measured_at} vs ${receipt.generatedAt}`,
  );

  // ── the receipt-file gate ─────────────────────────────────────────────────
  console.log('\nA PUBLISHED RECEIPT FILE IS GATED TOO');
  console.log('-'.repeat(64));

  const base = (r) => `http://127.0.0.1:${port}${r.base}`;
  const bad = await fetchPublishedReceipt(RECEIPT_BAD.mint, {
    receiptsBaseUrl: base(RECEIPT_BAD),
    outBaseUrl: `${base(RECEIPT_BAD)}second`,
  });
  check(
    'a receipt file that accuses the canonical token is NOT served',
    bad === null,
    bad ? `served ${bad.verdict}` : '',
  );

  const unknown = await fetchPublishedReceipt(RECEIPT_UNKNOWN.mint, {
    receiptsBaseUrl: base(RECEIPT_UNKNOWN),
    outBaseUrl: `${base(RECEIPT_UNKNOWN)}second`,
  });
  check('a receipt file with an unknown verdict is NOT served', unknown === null, unknown?.verdict);

  const good = await fetchPublishedReceipt(RECEIPT_GOOD.mint, {
    receiptsBaseUrl: base(RECEIPT_GOOD),
    outBaseUrl: `${base(RECEIPT_GOOD)}second`,
  });
  check(
    'a receipt file that passes its gate IS served',
    good !== null && good.verdict === 'DRAINED',
    good?.verdict,
  );

  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
  // file that calls the canonical token an impostor in its FLAGS was served
  // as long as its verdict looked harmless.
  const flagged = await fetchPublishedReceipt(RECEIPT_FLAGGED.mint, {
    receiptsBaseUrl: base(RECEIPT_FLAGGED),
    outBaseUrl: `${base(RECEIPT_FLAGGED)}second`,
  });
  check(
    'a receipt file that accuses the canonical token in its FLAGS is NOT served',
    flagged === null,
    flagged ? `served ${flagged.verdict}` : '',
  );

  // The same review: a file without the shape a reader dereferences is not
  // a receipt - it renders as JSON and crashes as Markdown.
  const shapeless = await fetchPublishedReceipt(RECEIPT_SHAPELESS.mint, {
    receiptsBaseUrl: base(RECEIPT_SHAPELESS),
    outBaseUrl: `${base(RECEIPT_SHAPELESS)}second`,
  });
  check(
    'a receipt file without a readable shape is NOT served',
    shapeless === null,
    shapeless ? `served ${shapeless.verdict}` : '',
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}

// ── the CSV is a spreadsheet input, so it must not carry a formula ─────────
//
// A token's on-chain symbol is attacker-controlled text, and it lands in a
// published CSV that a judge opens in Excel. A symbol like
// `=HYPERLINK("http://evil","click")` is a live formula there (CSV formula
// injection, CWE-1236). The writer neutralises it with the spreadsheet
// convention - a leading apostrophe - and only for TEXT, because a negative
// number legitimately starts with "-".
{
  const { csvField } = await import('../dist/dashboard.js');
  const exact = [
    ['a text cell that looks like a formula is neutralised', '=1+1', "'=1+1"],
    ['a text cell starting with + is neutralised', '+1+1', "'+1+1"],
    ['a text cell starting with @ is neutralised', '@SUM(A1)', "'@SUM(A1)"],
    ['a text cell starting with a tab is neutralised', '\tcmd', "'\tcmd"],
    ['a text cell starting with a newline is neutralised', '\n=1+1', '"\'\n=1+1"'],
    ['a text cell starting with a carriage return is neutralised', '\r=1+1', '"\'\r=1+1"'],
    [
      'a formula with a comma is quoted AND neutralised, as ONE quoted field',
      '=A1,B1',
      '"\'=A1,B1"',
    ],
    [
      'a formula with quotes is escaped AND neutralised',
      '=HYPERLINK("x","y")',
      '"\'=HYPERLINK(""x"",""y"")"',
    ],
    ['a negative NUMBER is not touched', -12.5, '-12.5'],
    ['an ordinary text cell is not touched', 'USDC', 'USDC'],
    ['a field with a comma is still quoted', 'a,b', '"a,b"'],
    ['a field with a quote is still escaped', 'a"b', '"a""b"'],
  ];
  for (const [name, input, expected] of exact) {
    check(name, csvField(input) === expected, `${JSON.stringify(csvField(input))} != ${JSON.stringify(expected)}`);
  }

  // And the output must still parse: the apostrophe is INSIDE the quotes.
  check(
    'a neutralised field round-trips through the parser',
    splitCsvLine(csvField('=A1,B1'))[0] === "'=A1,B1",
    JSON.stringify(splitCsvLine(csvField('=A1,B1'))),
  );
}

console.log('');
if (failures.length) {
  console.log(`  ${failures.length} FAILURE(S)`);
  for (const f of failures) console.log(`    - ${f}`);
  process.exit(1);
}
console.log('  every reader reads the published dataset the same way');
