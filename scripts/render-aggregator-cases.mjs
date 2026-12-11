// LIQPROOF - render the three CASE SECTIONS of the public aggregator reports
// from the committed bundles.
//
// WHY THIS EXISTS
//
// The rendered tables fixed the aggregates, but the three case sections in
// each report still had hand-typed figures. And the hand-typed figures had
// already drifted: the report said the Aave pool's vault held $9.671694
// (from the raw RPC transcript, read at 00:59Z) while the aggregate bundle
// said $9.671043 (read at 00:55Z). Two reads of a live balance, minutes
// apart.
//
// Both are true OF THEIR TIME. Neither is "the" number. So the case
// sections now quote ONE bundle - the side-by-side `aggregator-liquidity-claims`
// bundle, which holds all six cases in a single capture window - and they
// name the timestamp they read at.
//
//   node scripts/render-aggregator-cases.mjs          print the sections
//   node scripts/render-aggregator-cases.mjs --write  rewrite the reports
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE = join(ROOT, 'bugs', 'evidence');

const claims = JSON.parse(readFileSync(join(EVIDENCE, 'aggregator-liquidity-claims.json'), 'utf8'));
const rpc = JSON.parse(readFileSync(join(EVIDENCE, 'raw-rpc-transcript.json'), 'utf8'));
const gtBundle = JSON.parse(readFileSync(join(EVIDENCE, 'verified-gt-reserve-in-usd.json'), 'utf8'));

/**
 * The on-chain NAMES of the impostor mints.
 *
 * The side-by-side bundle holds the canonical counterpart's name, but the
 * impostor's own on-chain name - the thing it is actually claiming to be -
 * lives in the aggregate bundle, which reads it from the pool account. So
 * the two are joined here on the mint.
 */
const onChainName = new Map(
  (gtBundle.rows ?? []).map((r) => [r.mint, { name: String(r.name ?? '').trim(), symbol: String(r.symbol ?? '').trim() }]),
);

const money = (n) => `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const money2 = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const exact = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 })}`;
const ratio = (n) => `${Math.round(Number(n)).toLocaleString('en-US')}×`;

/** The claim of a pool, from whichever aggregator makes the higher one. */
function strongest(c) {
  const ds = Number(c.aggregatorClaims?.dexscreener?.poolClaimUsd ?? 0);
  const gt = Number(c.aggregatorClaims?.geckoterminal?.poolClaimUsd ?? 0);
  return { ds, gt, max: Math.max(ds, gt) };
}

/** The quote-side deposit of a case, and the base vault's token count. */
function balances(c) {
  const accounts = c.onChain?.tokenAccountsInPool ?? [];
  const quote = c.onChain?.quoteVault ?? null;
  const base = c.onChain?.baseVault ?? null;
  const gtRow = (gtBundle.rows ?? []).find((r) => r.mint === c.mint.address);
  return {
    quote,
    base,
    quoteMint: quote?.mint ?? null,
    // The quote symbol is the CANONICAL mint's symbol - USDC or USDT - and
    // it is read from the aggregate bundle, which knows it.
    quoteSymbol: gtRow?.onChain?.quoteSymbol ?? null,
    quoteAddress: quote?.address ?? null,
    baseAddress: base?.address ?? null,
    baseAmount: base?.uiAmount ?? null,
    baseRaw: base?.amountRaw ?? null,
    baseMint: base?.mint ?? null,
    accounts: accounts.length,
  };
}

const bySlug = new Map((claims.cases ?? []).map((c) => [c.slug, c]));
const rpcBySlug = new Map((rpc.cases ?? []).map((c) => [c.slug, c]));

// -- the three finding cases ----------------------------------------------------

/**
 * The cases, in the order the reports present them.
 *
 * The slug is the thing to key on: the titles in the bundle change with the
 * numbers, and a title is not an identity.
 */
const FINDINGS = [
  { slug: 'tether-impostor-pool-286pz', n: 1, name: 'the Tether pool' },
  { slug: 'aave-impostor-pool-bxsws', n: 2, name: 'the Aave pool' },
  { slug: 'paypal-usd-impostor-pool-4ctjd', n: 3, name: 'the PayPal USD pool' },
];

const CONTROLS = [
  { slug: 'ousd-healthy-pool-bqcfm', name: 'a healthy pool' },
  { slug: 'chiliz-official-meteora-pool-2qmi9', name: 'the official Chiliz mint' },
];

/** One case section, as markdown. */
function findingSection(f) {
  const c = bySlug.get(f.slug);
  if (!c) throw new Error(`no case named ${f.slug}`);
  const b = balances(c);
  const s = strongest(c);
  const dep = Number(b.quote?.uiAmount ?? 0);
  const gtPool = c.aggregatorClaims?.geckoterminal?.pool ?? null;
  const dsListed = Number(c.aggregatorClaims?.dexscreener?.pairCount ?? 0) > 0;
  const gtFetchedAt = c.aggregatorClaims?.geckoterminal?.fetchedAt ?? null;
  const dsFetchedAt = c.aggregatorClaims?.dexscreener?.fetchedAt ?? null;
  const ids = onChainName.get(c.mint.address) ?? { name: '', symbol: '' };

  const claimRows = [
    '| source | field | value | read at |',
    '|---|---|---:|---|',
    `| DexScreener | \`liquidity.usd\` | ${dsListed ? `**${money(s.ds)}**` : '*no pair*'} | ${dsFetchedAt} |`,
    `| GeckoTerminal | \`reserve_in_usd\` | ${gtPool ? `**${money(s.gt)}**` : '*not listed*'} | ${gtFetchedAt} |`,
    `| JSON-RPC | quote vault \`${b.quoteAddress}\` | **${exact(dep)} ${b.quoteSymbol}** (\`${b.quote?.amountRaw}\`) | capture ending ${c.generatedAt} |`,
    `| JSON-RPC | base vault \`${b.baseAddress}\` | ${Number(b.baseAmount).toLocaleString('en-US')} impostor tokens (\`${b.baseRaw}\`) | capture ending ${c.generatedAt} |`,
  ].join('\n');

  const overstatement = dep > 0 ? s.max / dep : null;

  return `### Case ${f.n} — ${f.name}: ${money(s.max)} published, ${exact(dep)} deposited

Pool \`${c.pool}\`, base mint \`${c.mint.address}\`, on-chain name **"${ids.name}"**, on-chain symbol **"${ids.symbol}"**.

${claimRows}

The quote leg is real cash: it is the SPL balance held by the pool's own
quote vault, read over JSON-RPC (the column shows the raw amount, so the
figure does not depend on the API's display rounding). Everything else is
the pool owner's own printed tokens, valued at a price the pool influences.
Overstatement: **${ratio(overstatement)}**.

> The capture ended at ${c.generatedAt}; every read inside it happened
> minutes earlier, and a vault balance is a live number.

${gtPool ? `GeckoTerminal's own \`base_token_price_usd\` for this pool is ${gtPool.baseTokenPriceUsd}, and its implied token count (${Math.round(s.gt / Number(gtPool.baseTokenPriceUsd)).toLocaleString('en-US')}) does not even match the vault balance we read on chain (${Number(b.baseAmount).toLocaleString('en-US')}). The published dollar figure still exceeds ${money(Math.floor(s.max / 1e9))} billion.` : ''}`;
}

/** The control section. */
function controlSection(c, label) {
  const s = strongest(c);
  const b = balances(c);
  const dep = Number(b.quote?.uiAmount ?? 0);
  const ratioHere = dep > 0 ? s.max / dep : null;
  return `| field | value |
|---|---:|
| DexScreener \`liquidity.usd\` | ${s.ds > 0 ? `$${s.ds.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '*no pair*'} |
| GeckoTerminal \`reserve_in_usd\` | ${s.gt > 0 ? `$${s.gt.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '*not listed*'} |
| quote vault \`${b.quoteAddress}\` | ${exact(dep)} ${b.quoteSymbol} (\`${b.quote?.amountRaw}\`) |
| published ÷ deposited | **${ratioHere === null ? '—' : ratio(ratioHere)}** |`;
}

// -- build the sections ---------------------------------------------------------

export const CASE_SECTIONS = {
  gtCase1: findingSection(FINDINGS[0]),
  gtCase2: findingSection(FINDINGS[1]),
  gtCase3: findingSection(FINDINGS[2]),
  dsCase1: findingSection(FINDINGS[0]),
  dsCase2: findingSection(FINDINGS[1]),
  dsCase3: findingSection(FINDINGS[2]),
  gtControl: controlSection(bySlug.get(CONTROLS[0].slug), CONTROLS[0].name),
  dsControl: controlSection(bySlug.get(CONTROLS[0].slug), CONTROLS[0].name),
};

// -- the markers -----------------------------------------------------------------

export const CASE_MARKERS = {
  gtCase1: { start: '<!-- agg-case:gt1:start -->', end: '<!-- agg-case:gt1:end -->' },
  gtCase2: { start: '<!-- agg-case:gt2:start -->', end: '<!-- agg-case:gt2:end -->' },
  gtCase3: { start: '<!-- agg-case:gt3:start -->', end: '<!-- agg-case:gt3:end -->' },
  dsCase1: { start: '<!-- agg-case:ds1:start -->', end: '<!-- agg-case:ds1:end -->' },
  dsCase2: { start: '<!-- agg-case:ds2:start -->', end: '<!-- agg-case:ds2:end -->' },
  dsCase3: { start: '<!-- agg-case:ds3:start -->', end: '<!-- agg-case:ds3:end -->' },
  gtControl: { start: '<!-- agg-case:gt-control:start -->', end: '<!-- agg-case:gt-control:end -->' },
  dsControl: { start: '<!-- agg-case:ds-control:start -->', end: '<!-- agg-case:ds-control:end -->' },
};

export const CASE_DOCUMENTS = [
  {
    file: join(ROOT, 'bugs', 'coin-gecko-liquidity-report.md'),
    blocks: ['gtCase1', 'gtCase2', 'gtCase3', 'gtControl'],
  },
  {
    file: join(ROOT, 'bugs', 'dexscreener-liquidity-usd-report.md'),
    blocks: ['dsCase1', 'dsCase2', 'dsCase3', 'dsControl'],
  },
];

export function renderCaseInto(text, marker, body) {
  const startAt = text.indexOf(marker.start);
  const endAt = text.indexOf(marker.end);
  if (startAt === -1 || endAt === -1) {
    throw new Error(`missing marker ${marker.start} / ${marker.end}`);
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const before = text.slice(0, startAt + marker.start.length);
  const after = text.slice(endAt);
  return before + eol + body.split('\n').join(eol) + eol + after;
}

if (process.argv.includes('--write')) {
  for (const doc of CASE_DOCUMENTS) {
    let text = readFileSync(doc.file, 'utf8');
    for (const block of doc.blocks) {
      text = renderCaseInto(text, CASE_MARKERS[block], CASE_SECTIONS[block]);
    }
    writeFileSync(doc.file, text, 'utf8');
    console.log(`  rewrote ${doc.file.replace(ROOT + '\\', '')}`);
  }
  console.log('');
  console.log(`  every figure came from bugs/evidence/aggregator-liquidity-claims.json (${claims.generatedAt})`);
} else if (process.argv[1]?.endsWith('render-aggregator-cases.mjs')) {
  for (const [name, body] of Object.entries(CASE_SECTIONS)) {
    console.log(`\n=== ${name} ===`);
    console.log(body);
  }
}

export { claims, bySlug };
