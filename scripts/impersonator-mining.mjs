// Mine the operator sweep for INDEPENDENTLY PROVEN impersonators.
//
// The sweep found 212 creator clusters, but a shared creator is NOT a fraud
// ring — launchpads and bridges share creators legitimately, and the sweep
// proved that (Aave, Arcium and AgriDex all sit in one cluster).
//
// What IS a proof is this: a mint whose on-chain NAME is already owned by a
// different, cited canonical mint. That we can check 1,000s of times.
//
// So this script joins the two datasets:
//   sweep  -> every token we saw, with its name, symbol and advertised $
//   canonical index -> who legitimately owns each name
//
// and reports, per creator cluster, the members that are PROVEN
// impersonators. The cluster size alone proves nothing; the number of
// PROVEN impersonators inside it does.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCanonicalIndex, resolveCanonical } from '../dist/canonical.js';

const registry = JSON.parse(readFileSync('data/operator-registry.json', 'utf8'));
const index = await loadCanonicalIndex();
console.log(`canonical index: ${index.entries.length} entries (${JSON.stringify(index.counts)})`);
console.log(`sweep registry: ${registry.clusters.length} clusters, ${registry.tokensScanned} tokens scanned\n`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── join: which tokens are proven impersonators? ────────────────────────────
//
// Two grades, and we keep them apart everywhere:
//
//   confirmed   — the mint's ON-CHAIN NAME is the registered name of a
//                 different, cited canonical mint. A name is an identity
//                 claim, so this is a real impersonation.
//   symbol-only — the mint spells a registered TICKER as its own name.
//                 That is an observation, not an accusation: 49 CoinGecko
//                 coins share the ticker "USDC". These are reported, but
//                 they are NOT the headline.
//
// Only the `confirmed` set is publishable as "this is an impersonation".
const proven = new Map(); // mint -> {canonicalName, canonicalMint, proof, confidence}

let checked = 0;
for (const cluster of registry.clusters) {
  for (const m of cluster.members) {
    if (proven.has(m.mint)) continue;
    checked++;
    const res = resolveCanonical(
      m.mint,
      { name: m.name ?? '', symbol: m.symbol ?? '' },
      index,
    );
    if (res.status === 'impersonator' && res.impersonates) {
      proven.set(m.mint, {
        mint: m.mint,
        name: m.name,
        symbol: m.symbol,
        canonicalName: res.impersonates.name,
        canonicalMint: res.impersonates.mint,
        canonicalSymbol: res.impersonates.symbol,
        proof: res.impersonates.proof,
        source: res.impersonates.source,
        confidence: res.confidence,
        liquidity: m.liquidity ?? 0,
        origin: m.origin ?? '',
      });
    }
  }
}
const all = [...proven.values()];
const confirmed = all.filter((p) => p.confidence === 'confirmed');
const symbolOnly = all.filter((p) => p.confidence !== 'confirmed');
console.log(
  `checked ${checked} cluster members -> ${all.length} name/ticker collisions ` +
    `(${confirmed.length} confirmed name collisions, ${symbolOnly.length} ticker-only)\n`,
);

// ── group by cluster ────────────────────────────────────────────────────────
const rows = [];
for (const cluster of registry.clusters) {
  const members = cluster.members.filter((m) => proven.has(m.mint));
  if (!members.length) continue;
  const claimed = members.reduce((s, m) => s + (m.liquidity ?? 0), 0);
  rows.push({
    cluster: cluster.id,
    kind: cluster.kind,
    creator: cluster.creator,
    prefix: cluster.prefix,
    clusterSize: cluster.members.length,
    provenCount: members.length,
    claimedUsd: claimed,
    members: members.map((m) => ({
      mint: m.mint,
      name: m.name,
      symbol: m.symbol,
      claimedUsd: m.liquidity ?? 0,
      canonicalName: proven.get(m.mint).canonicalName,
      canonicalMint: proven.get(m.mint).canonicalMint,
      confidence: proven.get(m.mint).confidence,
      proof: proven.get(m.mint).proof,
    })),
  });
}
rows.sort((a, b) => b.claimedUsd - a.claimedUsd);

// ── report ──────────────────────────────────────────────────────────────────
console.log('═'.repeat(100));
console.log('  CLUSTERS CONTAINING PROVEN IMPERSONATORS');
console.log('═'.repeat(100));
for (const r of rows.slice(0, 18)) {
  const pct = r.clusterSize ? ((r.provenCount / r.clusterSize) * 100).toFixed(1) : '0';
  console.log(
    `\n  ${r.cluster}   ${r.provenCount}/${r.clusterSize} members proven (${pct}%)   advertised $${r.claimedUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
  );
  for (const m of r.members.slice(0, 8)) {
    console.log(
      `      ${m.mint}\n        claims "${m.name}" / ${m.symbol}   canonical: ${m.canonicalName} (${m.canonicalMint})  [${m.confidence}]  advertised ${m.claimedUsd ? '$' + m.claimedUsd.toLocaleString('en-US', { maximumFractionDigits: 0 }) : 'n/a'}`,
    );
  }
  if (r.members.length > 8) console.log(`      … and ${r.members.length - 8} more`);
}

// ── the top impersonators by advertised liquidity ──────────────────────────
const sorted = [...all].sort((a, b) => b.liquidity - a.liquidity);
console.log(`\n${'═'.repeat(100)}\n  TOP CONFIRMED NAME COLLISIONS BY ADVERTISED LIQUIDITY\n${'═'.repeat(100)}`);
for (const p of sorted.filter((x) => x.confidence === 'confirmed').slice(0, 25)) {
  console.log(
    `  ${p.mint}  "${p.name}/${p.symbol}"  claims ${p.canonicalName} (${p.canonicalMint})  advertised $${p.liquidity.toLocaleString('en-US', { maximumFractionDigits: 0 })}  [${p.confidence}]`,
  );
}

const totalClaimed = confirmed.reduce((s, p) => s + p.liquidity, 0);
const symbolClaimed = symbolOnly.reduce((s, p) => s + p.liquidity, 0);
console.log(
  `\n  ${confirmed.length} CONFIRMED name collisions, ${(totalClaimed / 1e9).toFixed(2)}B USD of advertised liquidity across them`,
);
console.log(
  `  ${symbolOnly.length} ticker-only collisions (not publishable as impersonations), ${(symbolClaimed / 1e9).toFixed(2)}B USD`,
);

writeFileSync(
  'data/impersonators.json',
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      tokensScanned: registry.tokensScanned,
      provenImpersonators: sorted,
      confirmedImpersonators: sorted.filter((p) => p.confidence === 'confirmed'),
      tickerOnlyCollisions: sorted.filter((p) => p.confidence !== 'confirmed'),
      clusters: rows,
    },
    null,
    2,
  ),
);
console.log('  wrote data/impersonators.json');
void sleep;
