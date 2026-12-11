// impersonator-split.mjs - the published split between raw matches,
// confirmed collisions and ticker-only observations.
//
// WHY
//
// The sweep finds three different things and they must never be blurred:
//
//   1. a RAW name/ticker match       - the mint's on-chain name collides
//                                      with a canonical mint's name or
//                                      ticker;
//   2. a CONFIRMED name collision    - the match survived the
//                                      representation and ambiguity
//                                      filters, so the mint really is
//                                      spelling someone else's NAME;
//   3. a TICKER-ONLY observation     - the mint spells someone else's
//                                      TICKER. That is an observation, and
//                                      it is never published as fraud.
//
// The README publishes all three counts. They were typed by hand, and a
// typed count is a number with no source: the repository's committed data
// says 191 / 119 / 72, while the README used to tell a different story
// about "240" that no committed artefact ever supported.
//
// So the split is rendered from `data/impersonators.json`, and this script
// also checks that the document and the data agree.
//
//   node scripts/impersonator-split.mjs            # check
//   node scripts/impersonator-split.mjs --write    # rewrite README.md
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const START = '<!-- imp-table:ticker-only:start -->';
export const END = '<!-- imp-table:ticker-only:end -->';
export const DOCUMENT = 'README.md';

/** `9,053` - the thousands-separated form. */
function grouped(n) {
  if (!Number.isFinite(n)) return '?';
  return Math.round(n).toLocaleString('en-US');
}

/**
 * The ticker-only observations, grouped by the on-chain name they spell.
 *
 * Grouped by name because the NAME is the whole point: "TAO" spells
 * Bittensor's ticker, so those five matches are observations about a
 * ticker, not accusations about a token. The dollar figure is what those
 * matches advertised on the sweep's own date - the pools keep trading, so
 * it is a dated figure and it is labelled as one.
 */
export function tickerOnlyRows(impersonators) {
  const byName = new Map();
  for (const m of impersonators.tickerOnlyCollisions ?? []) {
    const name = String(m.name ?? '').trim();
    const row = byName.get(name) ?? { name, count: 0, usd: 0 };
    row.count++;
    row.usd += Number(m.liquidity ?? 0);
    byName.set(name, row);
  }
  return [...byName.values()].sort((a, b) => b.usd - a.usd || a.name.localeCompare(b.name));
}

/**
 * The rendered table.
 *
 * `operatorRegistry` is OPTIONAL, and that is a correctness requirement,
 * not a convenience: `data/operator-registry.json` is a 2.4 MB local sweep
 * artefact that is NOT committed, so CI does not have it. A test that
 * crashes there is a broken test; a test that silently passes is worse.
 *
 * So the registry figures get their OWN line: CI checks everything else
 * byte-for-byte and SKIPS that line with a printed reason.
 */
export function render(impersonators, operatorRegistry) {
  const rows = tickerOnlyRows(impersonators);
  const sweepDate = String(impersonators.generatedAt ?? '').slice(0, 10);

  const lines = [];
  lines.push('| on-chain name | matches | advertised on ' + sweepDate + ' |');
  lines.push('|---|---:|---:|');
  for (const r of rows) {
    lines.push(`| "${r.name}" | ${r.count} | $${grouped(r.usd)} |`);
  }
  lines.push(
    `| **${impersonators.tickerOnlyCollisions.length} ticker-only matches, ${rows.length} names** | | **$${grouped(
      rows.reduce((a, r) => a + r.usd, 0),
    )}** |`,
  );
  lines.push('');
  lines.push(
    `Raw name/ticker matches: **${impersonators.provenImpersonators.length}**. ` +
      `Confirmed name collisions: **${impersonators.confirmedImpersonators.length}**. ` +
      `Ticker-only observations: **${impersonators.tickerOnlyCollisions.length}** - none of them published as fraud. ` +
      `Clusters: **${impersonators.clusters.length}**.`,
  );
  if (operatorRegistry) {
    const opDate = String(operatorRegistry.generatedAt ?? '').slice(0, 10);
    lines.push(
      `Operator clusters in the registry: **${operatorRegistry.clusters.length}** ` +
        `(universe **${grouped(operatorRegistry.universeSize)}**, ` +
        `${grouped(operatorRegistry.tokensScanned)} with readable metadata, ` +
        `${operatorRegistry.tickersSearched} tickers searched, read **${opDate}**).`,
    );
  }
  return lines.join('\n');
}

/** The line that needs the uncommitted registry file. */
const REGISTRY_LINE_PREFIX = 'Operator clusters in the registry:';

function main() {
  const impersonators = JSON.parse(readFileSync(join(ROOT, 'data', 'impersonators.json'), 'utf8'));

  // The registry is a local sweep artefact and is NOT committed, so its
  // absence is normal (CI), not an error. `--registry=` exists so the CI
  // path can be exercised on a machine that HAS the file.
  const registryArg = process.argv.find((a) => a.startsWith('--registry='));
  const registryPath = registryArg
    ? registryArg.slice('--registry='.length)
    : join(ROOT, 'data', 'operator-registry.json');
  const operatorRegistry = existsSync(registryPath)
    ? JSON.parse(readFileSync(registryPath, 'utf8'))
    : null;
  const block = render(impersonators, operatorRegistry);

  const docPath = join(ROOT, DOCUMENT);
  const doc = readFileSync(docPath, 'utf8');
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);

  if (process.argv.includes('--write')) {
    if (start === -1 || end === -1 || end <= start) {
      throw new Error(`${DOCUMENT} has no ${START} ... ${END} block`);
    }
    const eol = doc.includes('\r\n') ? '\r\n' : '\n';
    const body = block.split('\n').join(eol);
    const next =
      doc.slice(0, start + START.length) +
      eol +
      eol +
      body +
      eol +
      eol +
      doc.slice(end);
    writeFileSync(docPath, next, 'utf8');
    console.log(`${DOCUMENT} rewritten from data/impersonators.json`);
    return;
  }

  // ── the check ──────────────────────────────────────────────────────────────
  let failures = 0;
  function check(name, ok, detail) {
    if (ok) {
      console.log(`  OK   ${name}`);
    } else {
      failures++;
      console.log(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`);
    }
  }

  check('the document has the generated-block markers', start !== -1 && end !== -1 && end > start);
  if (start === -1 || end === -1 || end <= start) process.exit(1);

  const normalize = (t) => t.replace(/\r\n/g, '\n');

  // When the registry is not in this checkout, its line cannot be checked.
  // It is dropped from BOTH sides and the skip is printed - a silent pass
  // would be a lie about what was verified.
  const withoutRegistry = (block) =>
    block
      .split('\n')
      .filter((line) => !line.startsWith(REGISTRY_LINE_PREFIX))
      .join('\n');

  const actualRaw = normalize(doc.slice(start + START.length, end)).trim();
  const expectedRaw = normalize(block).trim();
  const actual = operatorRegistry ? actualRaw : withoutRegistry(actualRaw);
  const expected = operatorRegistry ? expectedRaw : withoutRegistry(expectedRaw);
  if (actual !== expected) {
    console.log('  FAIL the rendered split is the committed data - first difference:');
    const a = actual.split('\n');
    const b = expected.split('\n');
    const at = a.findIndex((line, i) => line !== b[i]);
    console.log(`       DOC:  ${a[at] ?? '(missing)'}`);
    console.log(`       DATA: ${b[at] ?? '(missing)'}`);
    failures++;
  } else {
    console.log('  OK   the rendered split is the committed data');
  }
  if (!operatorRegistry) {
    console.log(
      `  SKIP ${REGISTRY_LINE_PREFIX} ... - data/operator-registry.json is a local sweep artefact and is not in this checkout`,
    );
  }

  // The three counts must add up: a raw match is either confirmed or
  // ticker-only, and nothing else.
  const raw = impersonators.provenImpersonators.length;
  const confirmed = impersonators.confirmedImpersonators.length;
  const tickerOnly = impersonators.tickerOnlyCollisions.length;
  check('the split adds up', raw === confirmed + tickerOnly, `${raw} != ${confirmed} + ${tickerOnly}`);
  check(
    'no confirmed collision is also a ticker-only observation',
    impersonators.confirmedImpersonators.every(
      (c) => !impersonators.tickerOnlyCollisions.some((t) => t.mint === c.mint),
    ),
  );
  check(
    'every ticker-only observation is a raw match',
    impersonators.tickerOnlyCollisions.every(
      (t) => impersonators.provenImpersonators.some((p) => p.mint === t.mint),
    ),
  );

  console.log('');
  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('all checks passed');
}

if (process.argv[1] && process.argv[1].endsWith('impersonator-split.mjs')) {
  main();
}
