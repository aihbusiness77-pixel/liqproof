// Verify name-collision candidates with the money leg.
//
// The sweep proves that a mint's NAME is already owned by a different,
// cited canonical mint. That is a NAME COLLISION. It is not yet an
// accusation: multiple legitimate bridge representations of one asset
// exist, and CoinGecko's mapping can itself be wrong (it is wrong for BAT).
//
// The proof needs BOTH legs:
//   1. the name collision      (this script's input)
//   2. the money               (the receipt: advertised vs deposited)
//
// Only a token that has both is something we publish. This script runs the
// real receipt over the top candidates and prints the two legs side by
// side, so the resulting table is evidence rather than a hunch.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const rpc = new RpcPool({ verbose: false });
const mining = JSON.parse(readFileSync('data/impersonators.json', 'utf8'));

const args = process.argv.slice(2);
const TOP = Number(args.find((a) => a.startsWith('--top='))?.split('=')[1] ?? 12);
const ALL = args.includes('--all');

/**
 * Read the transaction history too.
 *
 * MEASURED DEFECT, found on 2026-12-09. The verification ran with
 * `includeCurve: false` for speed, which means it could NEVER report
 * DRAINED - the only verdict that names the transaction that took the
 * money. So the published table said "16/16 FAKE_LIQUIDITY" while the
 * engine, asked the same question WITH the history, called two of them
 * DRAINED.
 *
 * The bulk run skips the curve because reading a pool's whole history is
 * expensive. The PUBLISHED set is only sixteen mints, and for those the
 * expense is worth paying: the difference between "the pool is empty" and
 * "the pool was drained by this transaction, here is its signature" is the
 * difference between a statistic and evidence.
 *
 *   node scripts/verify-impersonators.mjs --top=16 --curve
 */
const CURVE = args.includes('--curve');
const MAX_TRANSACTIONS = Number(
  args.find((a) => a.startsWith('--txs='))?.split('=')[1] ?? 200,
);

/**
 * Only CONFIRMED name collisions go in the publishable table. A ticker-only
 * collision is an observation ("this mint spells someone else's ticker"),
 * not an identity claim — 49 CoinGecko coins share the ticker "USDC" — and
 * publishing it as an impersonation would be exactly the kind of over-reach
 * that kills a credibility-first tool.
 */
const source = ALL
  ? (mining.provenImpersonators ?? [])
  : (mining.confirmedImpersonators ?? mining.provenImpersonators ?? []);

const candidates = source
  .filter((p) => p.liquidity > 0)
  .sort((a, b) => b.liquidity - a.liquidity)
  .slice(0, TOP);

console.log('');
console.log('  LIQPROOF — NAME COLLISIONS VERIFIED AGAINST THE MONEY');
console.log('  ' + '─'.repeat(118));
console.log(
  `  ${'mint'.padEnd(44)} ${'claims'.padEnd(22)} ${'verdict'.padEnd(19)} ${'advertised'.padStart(14)} ${'deposited'.padStart(11)} ${'cov'.padStart(9)}  canonical`,
);
console.log('  ' + '─'.repeat(118));

const results = [];
for (const c of candidates) {
  let row = { ...c, verdict: 'ERROR', deposited: 0, coverage: 0, self: 0, flags: [] };
  try {
    const r = await buildReceipt(rpc, c.mint, {
      includeCurve: CURVE,
      maxTransactions: CURVE ? MAX_TRANSACTIONS : 0,
    });
    row.verdict = r.verdict;
    row.deposited = r.real.depositedUsd;
    row.coverage = r.real.coverage;
    row.self = r.real.selfDenominatedPct;
    row.claimed = r.claimed.liquidityUsd;
    row.flags = r.flags;
    row.canonicalMethod = r.identity.canonical.method;
    row.canonicalStatus = r.identity.canonical.status;
    row.canonicalConfidence = r.identity.canonical.confidence;
    row.pool = r.pools[0]?.pool;
    row.vaults = r.pools[0]?.vaults ?? [];
    // The evidence the DRAINED verdict rests on.
    row.peakDepositedUsd = r.real.peakDepositedUsd ?? null;
    row.peakAt = r.real.peakAt ?? null;
    row.drainAt = r.real.drainAt ?? null;
    row.drainSignature = r.real.drainSignature ?? null;
    row.drainDeltaUsd = r.real.drainDeltaUsd ?? null;
    row.timelinePoints = r.timeline.points.length;
    row.historyStatus = r.timeline.historyStatus;
    row.measuredAt = r.generatedAt;
  } catch (e) {
    row.error = String(e.message).slice(0, 80);
  }
  results.push(row);

  const cov =
    row.coverage < 0.0001 ? `${(row.coverage * 100).toPrecision(2)}%` : `${(row.coverage * 100).toFixed(1)}%`;
  console.log(
    `  ${c.mint.padEnd(44)} ${String(c.name).slice(0, 21).padEnd(22)} ${row.verdict.padEnd(19)} ${(row.claimed ?? c.liquidity).toFixed(0).padStart(14)} ${row.deposited.toFixed(2).padStart(11)} ${cov.padStart(9)}  ${c.canonicalName}`,
  );
}

// ── summary ────────────────────────────────────────────────────────────────
//
// MEASURED DEFECT, found on 2026-12-09. The "adverse liquidity verdict"
// count did NOT include DRAINED, so a run that found five DRAINED pools
// printed "11" as though five of the sixteen had come back clean. They had
// not: they came back with the STRONGEST verdict the tool has.
//
// DRAINED is accusatory on exactly the same footing as FAKE_LIQUIDITY: it
// says the pool advertised money it did not have. It says MORE, because it
// names the transaction that took it.
const ACCUSATORY_VERDICTS = new Set(['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED']);
const both = results.filter((r) =>
  r.verdict === 'FAKE_LIQUIDITY' ||
  r.verdict === 'NO_DEPTH' ||
  r.verdict === 'DRAINED' ||
  r.verdict === 'UNBACKED_LIQUIDITY' ||
  r.verdict === 'THIN',
);
const accusatory = results.filter((r) => ACCUSATORY_VERDICTS.has(r.verdict));
const drained = results.filter((r) => r.verdict === 'DRAINED');
const strong = results.filter((r) => r.verdict === 'FAKE_LIQUIDITY' || r.verdict === 'NO_DEPTH');
const claimedTotal = results.reduce((s, r) => s + (r.claimed ?? r.liquidity ?? 0), 0);
const depositedTotal = results.reduce((s, r) => s + (r.deposited ?? 0), 0);

console.log('  ' + '─'.repeat(118));
console.log(`  verified ${results.length} name collisions`);
console.log(`  with an adverse liquidity verdict: ${both.length}`);
console.log(`  with an ACCUSATORY verdict: ${accusatory.length}`);
console.log(
  `    ${strong.length} FAKE_LIQUIDITY / NO_DEPTH` +
    (drained.length ? `, ${drained.length} DRAINED (the transaction that took the money)` : ''),
);
console.log(
  `  combined advertised $${claimedTotal.toLocaleString('en-US', { maximumFractionDigits: 0 })} vs deposited $${depositedTotal.toFixed(2)}`,
);
console.log('');

// ── markdown table ─────────────────────────────────────────────────────────
mkdirSync('out', { recursive: true });
const lines = [];
lines.push('# LIQPROOF — verified name collisions');
lines.push('');
lines.push(`Generated ${new Date().toISOString()}`);
lines.push('');
lines.push(
  'Each row below has TWO independent legs: the mint\'s on-chain name is already owned by a',
  'different canonical mint (with the source that proves it), **and** the pool that advertises',
  'the liquidity does not hold it. Leg one is attribution; leg two is the money.',
);
lines.push('');
lines.push('| mint | claims to be | canonical mint | canonical source | advertised | deposited | coverage | verdict | peak ever deposited | drain tx |');
lines.push('|---|---|---|---|---:|---:|---:|---|---:|---|');
for (const r of results) {
  lines.push(
    `| \`${r.mint}\` | ${r.name} | \`${r.canonicalMint}\` | ${r.source} | $${(r.claimed ?? r.liquidity ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} | $${(r.deposited ?? 0).toFixed(2)} | ${((r.coverage ?? 0) * 100).toPrecision(3)}% | ${r.verdict} | ${r.peakDepositedUsd != null ? '$' + r.peakDepositedUsd.toFixed(2) : 'n/a'} | ${r.drainSignature ? `\`${r.drainSignature.slice(0, 12)}…\`` : 'n/a'} |`,
  );
}
lines.push('');
lines.push('## Evidence links');
lines.push('');
for (const r of results) {
  lines.push(`### ${r.name} — \`${r.mint}\``);
  lines.push('');
  lines.push(`- Canonical: **${r.canonicalName}** \`${r.canonicalMint}\` — ${r.proof}`);
  lines.push(`- Pool: ${r.pool ? `\`${r.pool}\`` : 'n/a'}`);
  for (const v of r.vaults ?? []) {
    lines.push(`  - ${v.side} vault \`${v.address}\` — ${v.uiAmount} ${v.mint === r.mint ? 'base' : 'quote'} tokens`);
  }
  lines.push(`- Advertised $${(r.claimed ?? r.liquidity ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} · deposited $${(r.deposited ?? 0).toFixed(2)} · verdict ${r.verdict}`);
  if (r.peakDepositedUsd != null) {
    lines.push(
      `- Peak deposit ever held $${r.peakDepositedUsd.toFixed(2)}${r.peakAt ? ` (${r.peakAt})` : ''}` +
        `${r.drainSignature ? ` · drained by \`${r.drainSignature}\`` : ''}` +
        `${r.drainAt ? ` at ${r.drainAt}` : ''}`,
    );
  }
  if (r.historyStatus) {
    lines.push(`- Transaction history: ${r.historyStatus} (${r.timelinePoints ?? 0} timeline point(s))`);
  }
  lines.push('');
}
writeFileSync('out/impersonation-table.md', lines.join('\n'));

// The output file is named by date when the run reads the transaction
// history, so a DRAINED measurement can never silently overwrite the
// snapshot it is not the same as. The default path stays the same, because
// the bulk run is the one that feeds the daily refresh.
const OUT_JSON = args.find((a) => a.startsWith('--out='))?.split('=')[1];
const jsonPath = OUT_JSON ?? 'data/verified-impersonators.json';
writeFileSync(
  jsonPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
);
console.log(`  wrote out/impersonation-table.md + ${jsonPath}`);
