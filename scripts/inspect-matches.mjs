// Inspect the raw impersonation matches and show EXACTLY why each one
// matched. The point is to design the safety rules from real data rather
// than from speculation: for every match we print the impostor's own
// name/symbol, the canonical entry it was matched against, and the
// normalised forms that made the two collide.
//
// Read-only. Uses the cached canonical index.
import { readFileSync } from 'node:fs';
import { loadCanonicalIndex, coreName, normalizeName, normalizeSymbol } from '../dist/canonical.js';

const index = await loadCanonicalIndex();
const mining = JSON.parse(readFileSync('data/impersonators.json', 'utf8'));
const registry = JSON.parse(readFileSync('data/operator-registry.json', 'utf8'));

console.log(`canonical index: ${index.entries.length} entries ${JSON.stringify(index.counts)}`);
console.log(`raw mining rows: ${mining.provenImpersonators.length}\n`);

// ── which canonical entries are being leaned on? ────────────────────────────
const leaned = new Map();
for (const p of mining.provenImpersonators) {
  const k = `${p.canonicalMint}`;
  if (!leaned.has(k)) leaned.set(k, { ...p, hits: [] });
  leaned.get(k).hits.push(p);
}

const rows = [...leaned.values()].sort((a, b) => b.hits.length - a.hits.length);

console.log('═'.repeat(150));
console.log('  CANONICAL ENTRIES BEING MATCHED AGAINST — grouped by hit count');
console.log('═'.repeat(150));
for (const r of rows) {
  const e = index.byMint.get(r.canonicalMint);
  console.log(
    `\n  ${r.hits.length} hits → canonical ${r.canonicalName} "${r.canonicalSymbol}"  ${r.canonicalMint}`,
  );
  if (e) {
    console.log(
      `     coreName(canonical)=${JSON.stringify(coreName(e.name))}  coreName(symbol)=${JSON.stringify(coreName(e.symbol))}  coinId=${e.coinId ?? '-'}`,
    );
  }
  const sample = r.hits.slice(0, 4);
  for (const h of sample) {
    console.log(
      `       impostor ${h.mint.slice(0, 12)}… name=${JSON.stringify(h.name)} symbol=${JSON.stringify(h.symbol)} core=${JSON.stringify(coreName(h.name ?? ''))} [${h.confidence}] $${(h.liquidity ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
    );
  }
  if (r.hits.length > sample.length) console.log(`       … ${r.hits.length - sample.length} more`);
}

// ── what does the impostor side look like? ──────────────────────────────────
console.log(`\n${'═'.repeat(150)}\n  THE IMPOSTOR SIDE — top 30 by advertised liquidity\n${'═'.repeat(150)}`);
const top = [...mining.provenImpersonators].sort((a, b) => (b.liquidity ?? 0) - (a.liquidity ?? 0)).slice(0, 30);
for (const p of top) {
  const e = index.byMint.get(p.canonicalMint);
  const nameCore = coreName(p.name ?? '');
  const canCore = e ? coreName(e.name) : '';
  const sameName = nameCore === canCore;
  const nameIsTicker = normalizeName(p.name ?? '') === normalizeName(p.symbol ?? '');
  console.log(
    `  ${p.mint.slice(0, 12)}… "${p.name}/${p.symbol}"  →  canonical "${p.canonicalName}" (${p.canonicalSymbol})\n` +
      `      nameCore=${JSON.stringify(nameCore)} canCore=${JSON.stringify(canCore)} sameCore=${sameName} nameIsOwnTicker=${nameIsTicker} conf=${p.confidence} $${(p.liquidity ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
  );
}

// ── how many entries share each hot ticker? ─────────────────────────────────
console.log(`\n${'═'.repeat(150)}\n  TICKER AMBIGUITY for the hot symbols\n${'═'.repeat(150)}`);
const hotSymbols = [...new Set(mining.provenImpersonators.map((p) => p.canonicalSymbol))];
for (const s of hotSymbols.slice(0, 40)) {
  const matches = index.bySymbol.get(normalizeSymbol(s)) ?? [];
  console.log(`  ${String(s).padEnd(14)} ${String(matches.length).padStart(4)} canonical entries share this ticker`);
  for (const m of matches.slice(0, 6)) console.log(`        ${m.mint}  "${m.name}"  core=${JSON.stringify(coreName(m.name))}`);
  if (matches.length > 6) console.log(`        … ${matches.length - 6} more`);
}
