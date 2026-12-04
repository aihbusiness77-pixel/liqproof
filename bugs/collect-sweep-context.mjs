// LIQPROOF — the mining sweep that produced the candidate set.
//
// Reads `data/impersonators.json` (the impersonation miner) and
// `data/verified-impersonators.json` (the on-chain receipt engine) and
// writes the context the reports need:
//
//   • how many mints were scanned, and how many candidates came back
//   • how many candidates are NAME collisions (published) versus TICKER
//     collisions (reported as an observation, never as fraud)
//   • how many of the published candidates were then verified on chain
//   • the headline aggregate: advertised vs. actually deposited
//
//   node bugs/collect-sweep-context.mjs
//
// READ-ONLY against the chain; it only reads two JSON files and writes two.

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');
mkdirSync(OUT, { recursive: true });

const usd = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
const num = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });

const miners = JSON.parse(readFileSync(join(HERE, '..', 'data', 'impersonators.json'), 'utf8'));
const verified = JSON.parse(
  readFileSync(join(HERE, '..', 'data', 'verified-impersonators.json'), 'utf8'),
);

const confirmed = miners.confirmedImpersonators ?? [];
const tickerOnly = miners.tickerOnlyCollisions ?? [];

const sumLiquidity = (rows) => rows.reduce((a, r) => a + (r.liquidity ?? 0), 0);

let advertised = 0;
let deposited = 0;
const rows = verified.results.map((r) => {
  const claimed = r.claimed ?? r.liquidity ?? 0;
  advertised += claimed;
  deposited += r.deposited ?? 0;
  return {
    mint: r.mint,
    name: r.name,
    symbol: r.symbol,
    canonicalName: r.canonicalName,
    canonicalMint: r.canonicalMint,
    proof: r.proof,
    pool: r.pool,
    advertisedUsd: claimed,
    depositedUsd: r.deposited ?? 0,
    coverage: r.coverage ?? null,
    verdict: r.verdict,
    flags: r.flags ?? [],
  };
});

const verdicts = {};
for (const r of rows) verdicts[r.verdict] = (verdicts[r.verdict] ?? 0) + 1;

const bundle = {
  slug: 'sweep-context',
  title: 'How the published set was produced: the sweep, the exclusions, and the on-chain verification',
  generatedAt: new Date().toISOString(),
  sources: {
    miner: 'data/impersonators.json',
    minerGeneratedAt: miners.generatedAt,
    receipts: 'data/verified-impersonators.json',
    receiptsGeneratedAt: verified.generatedAt,
  },
  sweep: {
    mintsScanned: miners.tokensScanned ?? null,
    clusters: miners.clusters?.length ?? null,
    provenImpersonators: miners.provenImpersonators?.length ?? null,
    confirmedNameCollisions: confirmed.length,
    tickerOnlyCollisions: tickerOnly.length,
    confirmedAdvertisedUsd: sumLiquidity(confirmed),
    tickerOnlyAdvertisedUsd: sumLiquidity(tickerOnly),
  },
  verified: {
    tokens: rows.length,
    verdicts,
    advertisedUsd: advertised,
    depositedUsd: deposited,
    overstatement: deposited > 0 ? advertised / deposited : null,
    coverage: advertised > 0 ? deposited / advertised : null,
  },
  policy: {
    published:
      'Mints whose on-chain NAME is the registered name of a different canonical mint, AND whose ' +
      'pool was verified on chain with a receipt. Only these are published as findings.',
    excludedTickerOnly:
      'A mint that merely spells another project\'s TICKER is a weaker category. It is reported ' +
      'as an observation and never published as fraud. No ticker-only mint is named as an impostor.',
    withdrawn:
      'An earlier draft mislabelled the official Chiliz mint as a copycat. It is the canonical ' +
      'mint (CoinGecko maps chiliz -> 6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw, and the ' +
      'mint\'s own on-chain metadata agrees). That false positive was withdrawn; the official ' +
      'mint now appears only as a POOL-level control in the evidence bundles.',
  },
  rows,
};
writeFileSync(join(OUT, 'sweep-context.json'), JSON.stringify(bundle, null, 2));

const md = [
  '# Evidence — how the published set was produced',
  '',
  `Generated ${bundle.generatedAt} by \`node bugs/collect-sweep-context.mjs\`.`,
  '',
  `Source: \`data/impersonators.json\` (${miners.generatedAt}) and \`data/verified-impersonators.json\` (${verified.generatedAt}).`,
  '',
  '## The sweep',
  '',
  '| stage | count |',
  '|---|---:|',
  `| mints scanned | ${num(bundle.sweep.mintsScanned, 0)} |`,
  `| name clusters | ${num(bundle.sweep.clusters, 0)} |`,
  `| proven impersonators (name + ticker) | ${num(bundle.sweep.provenImpersonators, 0)} |`,
  `| **confirmed name collisions — the published candidate set** | **${num(bundle.sweep.confirmedNameCollisions, 0)}** |`,
  `| ticker-only collisions — reported separately, never published as fraud | ${num(bundle.sweep.tickerOnlyCollisions, 0)} |`,
  '',
  `Advertised liquidity across the ${num(bundle.sweep.confirmedNameCollisions, 0)} confirmed name collisions: **${usd(bundle.sweep.confirmedAdvertisedUsd)}** (unverified mining output).`,
  '',
  `Advertised liquidity across the ${num(bundle.sweep.tickerOnlyCollisions, 0)} ticker-only collisions: **${usd(bundle.sweep.tickerOnlyAdvertisedUsd)}** (excluded weaker category).`,
  '',
  '## The on-chain verification',
  '',
  `| field | value |`,
  `|---|---:|`,
  `| tokens verified against the chain | **${bundle.verified.tokens}** |`,
  `| verdicts | ${Object.entries(bundle.verified.verdicts).map(([k, v]) => `${k}: ${v}`).join(', ')} |`,
  `| advertised | **${usd(bundle.verified.advertisedUsd)}** |`,
  `| deposited | **${usd(bundle.verified.depositedUsd)}** |`,
  `| overstatement | **${num(bundle.verified.overstatement, 0)}×** |`,
  `| deposit coverage | ${bundle.verified.coverage.toExponential(3)} |`,
  '',
  '## Policy',
  '',
  `- **Published:** ${bundle.policy.published}`,
  `- **Excluded (ticker-only):** ${bundle.policy.excludedTickerOnly}`,
  `- **Withdrawn:** ${bundle.policy.withdrawn}`,
  '',
  '| mint | claims to be | pool | advertised | deposited | verdict |',
  '|---|---|---|---:|---:|---|',
];
for (const r of rows) {
  md.push(
    `| \`${r.mint}\` | ${r.name} | \`${r.pool}\` | ${usd(r.advertisedUsd)} | ${usd(r.depositedUsd)} | ${r.verdict} |`,
  );
}
md.push('');
writeFileSync(join(OUT, 'sweep-context.md'), md.join('\n'));

console.log(
  `sweep: ${bundle.sweep.mintsScanned} scanned · ${bundle.sweep.confirmedNameCollisions} confirmed name collisions · ${bundle.sweep.tickerOnlyCollisions} ticker-only`,
);
console.log(
  `verified: ${bundle.verified.tokens} tokens · ${usd(bundle.verified.advertisedUsd)} advertised vs ${usd(bundle.verified.depositedUsd)} deposited · ${num(bundle.verified.overstatement, 0)}x · ${Object.entries(bundle.verified.verdicts).map(([k, v]) => `${k} ${v}`).join(' ')}`,
);
console.log('wrote bugs/evidence/sweep-context.{json,md}');
