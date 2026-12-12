// regrade-ticker-only.mjs - regrade the receipts whose identity rested on a
// bare ticker.
//
// WHY
//
// The 2026-12-09 generation graded a mint as an impersonator when Jupiter's
// verified owner of the TICKER was the only link - even though the mint's
// on-chain name was just the ticker. The engine rule was tightened on
// 2026-12-12 ("a bare ticker cannot create a counterpart"), and this script
// applies the same rule to the already-published artefacts.
//
// WHAT IT CHANGES, AND WHAT IT DOES NOT
//
// It changes the IDENTITY judgement only: the status, the confidence, the
// named counterpart, the impersonation flag, the verdict that depended on it,
// and the sentences that stated it. It never touches a measured value - the
// claim, the deposit, the coverage, the curve, the dates - because those were
// read from the chain and they are right.
//
//   node scripts/regrade-ticker-only.mjs            # show what would change
//   node scripts/regrade-ticker-only.mjs --write    # apply

import { readFileSync, writeFileSync } from 'node:fs';

const WRITE = process.argv.includes('--write');
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function isTickerOnly(r) {
  const c = r.identity?.canonical;
  if (!c || c.status !== 'impersonator') return false;
  if (!/gives the ticker/i.test(String(c.method ?? ''))) return false;
  const ticker = norm(r.identity?.onChainSymbol);
  const name = norm(r.identity?.onChainName);
  const ownerName = norm(c.impersonates?.name);
  // The name is the ticker, and it is not the project's name.
  return name.length > 0 && name === ticker && name !== ownerName;
}

const DATASET = 'out/dataset.csv';
const csv = readFileSync(DATASET, 'utf8');
const lines = csv.split('\n');
const header = lines[0].replace(/\r$/, '').split(',');
const atMint = header.indexOf('mint');
const atVerdict = header.indexOf('verdict');
const atImpersonates = header.indexOf('impersonates');

const targets = [];
for (const line of lines.slice(1)) {
  const parts = line.replace(/\r$/, '').split(',');
  const mint = parts[atMint];
  if (!mint) continue;
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(`out/${mint}.json`, 'utf8'));
  } catch {
    continue;
  }
  if (isTickerOnly(receipt)) targets.push({ mint, receipt, verdict: parts[atVerdict] });
}

console.log(`ticker-only accusations: ${targets.length}`);
for (const t of targets) {
  const r = t.receipt;
  console.log(
    `  ${t.mint.slice(0, 10)}  verdict ${r.verdict} -> ${
      r.verdict === 'DRAINED' ? 'DRAINED (a pool fact, unchanged)' : 'UNBACKED_LIQUIDITY'
    }  was impersonating ${r.identity.canonical.impersonates?.name}`,
  );
}

if (!WRITE) {
  console.log('\n(dry run - pass --write to apply)');
  process.exit(0);
}

// ── the receipts ────────────────────────────────────────────────────────────
for (const t of targets) {
  const r = t.receipt;
  const c = r.identity.canonical;
  const owner = c.impersonates?.name ?? 'another project';
  const symbol = r.identity.onChainSymbol ?? r.symbol ?? '';

  c.method =
    `The on-chain name is "${r.identity.onChainName ?? ''}" and its symbol is "${symbol}". ` +
    `Jupiter's registry gives the TICKER ${symbol} to ${owner}, verified - but a shared ticker is not an identity claim, ` +
    `so no impersonation is asserted. Regraded on 2026-12-12 under the rule that a bare ticker cannot create a counterpart.`;
  c.status = 'unresolved';
  c.isCanonical = false;
  c.confidence = 'unresolved';
  delete c.impersonates;

  r.flags = (r.flags ?? []).filter((f) => f !== 'IMPERSONATION');
  if (r.verdict === 'FAKE_LIQUIDITY' || r.verdict === 'NO_DEPTH') {
    r.verdict = 'UNBACKED_LIQUIDITY';
  }

  r.headline = String(r.headline ?? '').replace(
    new RegExp(`\\s*This mint is not ${owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.?$`),
    ` The ticker ${symbol} is shared with ${owner}; a ticker is not an identity claim.`,
  );
  r.summary = String(r.summary ?? '')
    .replace('IMPERSONATION + ', '')
    .replace(' + IMPERSONATION', '');

  r.provenance = r.provenance ?? { consulted: [], limitations: [] };
  r.provenance.limitations = [
    ...(r.provenance.limitations ?? []),
    `Regraded 2026-12-12: the identity rested on Jupiter's verified owner of the TICKER ${symbol} alone, and the on-chain name is the ticker itself. A ticker collision is not an impersonation, so the finding stays about the pool. The measured values are unchanged from the 2026-12-09 read.`,
  ];

  writeFileSync(`out/${t.mint}.json`, JSON.stringify(r, null, 2) + '\n', 'utf8');
  console.log(`  rewrote out/${t.mint}.json`);
}

// ── the dataset rows (line endings preserved) ───────────────────────────────
const patched = lines.map((line) => {
  const bare = line.replace(/\r$/, '');
  const cr = line.endsWith('\r') ? '\r' : '';
  const parts = bare.split(',');
  const mint = parts[atMint];
  const t = targets.find((x) => x.mint === mint);
  if (!t) return line;
  if (parts[atVerdict] === 'FAKE_LIQUIDITY' || parts[atVerdict] === 'NO_DEPTH') {
    parts[atVerdict] = 'UNBACKED_LIQUIDITY';
  }
  parts[atImpersonates] = '';
  return parts.join(',') + cr;
});
writeFileSync(DATASET, patched.join('\n'), 'utf8');
console.log(`  patched ${targets.length} row(s) in ${DATASET}`);
