// Evidence capture for the $1.95B drained "BCH " pool.
//
// Captures the exact GeckoTerminal payload (the aggregator's live claim) and
// checks whether CoinGecko maps a canonical Bitcoin Cash on Solana.
//
// Read-only.
const POOL = 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f';
const FAKE = 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85';

console.log('═'.repeat(100));
console.log('GeckoTerminal /tokens/{mint}/pools — exact attributes for our pool');
console.log('═'.repeat(100));
const r = await fetch(
  `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${FAKE}/pools?page=1`,
  { headers: { accept: 'application/json' } },
);
const j = await r.json();
for (const p of j?.data ?? []) {
  if (p?.id?.split('_')[1] !== POOL) continue;
  const a = p.attributes;
  console.log(JSON.stringify(a, null, 2));
  console.log('\nrelationships:');
  console.log(
    JSON.stringify(
      {
        base: p.relationships?.base_token?.data?.attributes,
        quote: p.relationships?.quote_token?.data?.attributes,
        dex: p.relationships?.dex?.data,
      },
      null,
      2,
    ),
  );
}

console.log('\n' + '═'.repeat(100));
console.log('CoinGecko: coins named like Bitcoin Cash');
console.log('═'.repeat(100));
const cg = await (
  await fetch('https://api.coingecko.com/api/v3/coins/list?include_platform=true')
).json();
for (const c of cg) {
  const name = (c.name ?? '').toLowerCase();
  if (name.includes('bitcoin cash') || (c.symbol ?? '').toLowerCase() === 'bch') {
    console.log(
      `  ${c.name} (${c.symbol}) id=${c.id}  solana=${c.platforms?.solana ?? 'NONE'}  platforms=${Object.keys(c.platforms ?? {}).join(',') || 'none'}`,
    );
  }
}
console.log(`  total coins scanned: ${cg.length}`);

console.log('\n' + '═'.repeat(100));
console.log('CoinGecko /coins/bitcoin-cash — full platform map');
console.log('═'.repeat(100));
const bch = await (await fetch('https://api.coingecko.com/api/v3/coins/bitcoin-cash')).json();
console.log(`  name ${bch?.name}  symbol ${bch?.symbol}  id ${bch?.id}`);
console.log(`  platforms: ${JSON.stringify(bch?.platforms ?? {})}`);
console.log(`  links: ${JSON.stringify(bch?.links ?? {}).slice(0, 400)}`);
