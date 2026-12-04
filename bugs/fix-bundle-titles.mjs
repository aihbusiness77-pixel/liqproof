// LIQPROOF — rewrite the headline of each legacy evidence bundle from the
// values that bundle actually measured.
//
// `scripts/bundle-evidence.mjs` (owned by the core repo) hard-codes a
// human-readable headline per case. Those strings go stale: the headline in
// `bat-native-pool-drained` still says "$23.53" while the same file's own
// table says $25.60, and it says "$136,104,312" while the claim it records
// is $136,104,316.04.
//
// A bug-bounty reviewer should not be handed an evidence bundle whose title
// contradicts its body. This script rewrites ONLY the `title` field (and the
// matching H1 in the .md) from the measured numbers, so the bundle is
// internally consistent.
//
//   node bugs/fix-bundle-titles.mjs
//
// READ-ONLY against the chain; it only edits files inside bugs/.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');

const usd = (n) =>
  '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
const num = (n, d = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
/** Fixed-width decimal, so $25.596374 renders as "25.60" and not "25.6". */
const money = (n) => Number(n).toFixed(2);

/** Highest claim any aggregator makes for the bundle's pool. */
function maxClaim(bundle) {
  let max = 0;
  for (const c of bundle.aggregatorClaims ?? []) {
    const v = Number(c.liquidityUsd ?? c.reserveInUsd ?? 0);
    if (v > max) max = v;
  }
  return max;
}

const BUNDLES = [
  {
    file: 'bat-native-pool-drained',
    describe: (b) =>
      `Native BAT/USDC pool advertises ${usd(maxClaim(b))} but the quote vault holds ${money(b.onChain.depositedUsd)} USDC`,
  },
  {
    file: 'chz-impersonator-pool-drained',
    describe: (b) =>
      `Token presented as "CHZ / Chiliz" advertises ${usd(maxClaim(b))} but the quote vault holds ${money(b.onChain.depositedUsd)} USDC`,
  },
];

for (const { file, describe } of BUNDLES) {
  const jsonPath = join(OUT, `${file}.json`);
  const mdPath = join(OUT, `${file}.md`);

  const bundle = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const title = describe(bundle);
  bundle.title = title;
  writeFileSync(jsonPath, JSON.stringify(bundle, null, 2));

  const md = readFileSync(mdPath, 'utf8');
  const lines = md.split(/\r?\n/);
  if (lines[0]?.startsWith('# Evidence — ')) lines[0] = `# Evidence — ${title}`;
  writeFileSync(mdPath, lines.join('\n'));

  console.log(`${file}.md → "${title}"`);
}

console.log('done — titles now match the measured values in each bundle');
