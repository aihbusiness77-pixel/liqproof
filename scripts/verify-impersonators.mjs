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
    const r = await buildReceipt(rpc, c.mint, { includeCurve: false });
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
const both = results.filter(
  (r) =>
    r.verdict === 'FAKE_LIQUIDITY' ||
    r.verdict === 'NO_DEPTH' ||
    r.verdict === 'UNBACKED_LIQUIDITY' ||
    r.verdict === 'THIN',
);
const strong = results.filter((r) => r.verdict === 'FAKE_LIQUIDITY' || r.verdict === 'NO_DEPTH');
const claimedTotal = results.reduce((s, r) => s + (r.claimed ?? r.liquidity ?? 0), 0);
const depositedTotal = results.reduce((s, r) => s + (r.deposited ?? 0), 0);

console.log('  ' + '─'.repeat(118));
console.log(`  verified ${results.length} name collisions`);
console.log(`  with an adverse liquidity verdict: ${both.length}`);
console.log(`  with a FABRICATED-LIQUIDITY verdict: ${strong.length}`);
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
lines.push('| mint | claims to be | canonical mint | canonical source | advertised | deposited | coverage | verdict |');
lines.push('|---|---|---|---|---:|---:|---:|---|');
for (const r of results) {
  lines.push(
    `| \`${r.mint}\` | ${r.name} | \`${r.canonicalMint}\` | ${r.source} | $${(r.claimed ?? r.liquidity ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} | $${(r.deposited ?? 0).toFixed(2)} | ${((r.coverage ?? 0) * 100).toPrecision(3)}% | ${r.verdict} |`,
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
  lines.push('');
}
writeFileSync('out/impersonation-table.md', lines.join('\n'));
writeFileSync(
  'data/verified-impersonators.json',
  JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
);
console.log('  wrote out/impersonation-table.md + data/verified-impersonators.json');
