// LIQPROOF — raw JSON-RPC transcript for the three headline cases.
//
// Captures the VERBATIM JSON-RPC responses a reviewer needs to re-check the
// report by hand, so nothing in the report has to be taken on trust.
//
//   node bugs/collect-raw-rpc.mjs
//
// READ-ONLY. Only getAccountInfo / getTokenAccountsByOwner are called.

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'evidence');
mkdirSync(OUT, { recursive: true });

const RPC = 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rpcId = 1;
async function raw(method, params) {
  const request = { jsonrpc: '2.0', id: rpcId++, method, params };
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await res.json();
  await sleep(1200);
  return { request, httpStatus: res.status, response: body };
}

const CASES = [
  {
    slug: 'tether-impostor-pool-286pz',
    title: 'Tether impostor — pool 286pz… (Raydium CLMM)',
    mint: '7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w',
    pool: '286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF',
    canonicalMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    canonicalName: 'Tether (USDT)',
  },
  {
    slug: 'aave-impostor-pool-bxsws',
    title: 'Aave impostor — pool BXsWs… (Raydium CLMM)',
    mint: '83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh',
    pool: 'BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp',
    canonicalMint: 'AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1',
    canonicalName: 'Aave (AAVE)',
  },
  {
    slug: 'paypal-usd-impostor-pool-4ctjd',
    title: 'PayPal USD impostor — pool 4cTJd… (Raydium CLMM)',
    mint: '9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5',
    pool: '4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf',
    canonicalMint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo',
    canonicalName: 'PayPal USD (PYUSD)',
  },
];

const generatedAt = new Date().toISOString();
const cases = [];

for (const c of CASES) {
  console.log(`\n=== ${c.slug}`);
  const poolTokens = await raw('getTokenAccountsByOwner', [
    c.pool,
    { programId: TOKEN_PROGRAM },
    { encoding: 'jsonParsed' },
  ]);
  const mintAccount = await raw('getAccountInfo', [c.mint, { encoding: 'jsonParsed' }]);
  const canonicalAccount = await raw('getAccountInfo', [c.canonicalMint, { encoding: 'jsonParsed' }]);

  const accounts = (poolTokens.response?.result?.value ?? []).map((t) => {
    const i = t.account?.data?.parsed?.info ?? {};
    return {
      pubkey: t.pubkey,
      mint: i.mint,
      uiAmount: Number(i.tokenAmount?.uiAmount ?? 0),
      decimals: Number(i.tokenAmount?.decimals ?? 0),
      amountRaw: i.tokenAmount?.amount ?? null,
      owner: t.account?.owner ?? null,
    };
  });
  const usdc = accounts.find((t) => t.mint === USDC) ?? null;
  const quote = accounts.find((t) => t.mint === c.canonicalMint) ?? usdc;
  const base = accounts.find((t) => t.mint === c.mint) ?? null;

  cases.push({
    slug: c.slug,
    title: c.title,
    generatedAt,
    mint: c.mint,
    pool: c.pool,
    canonical: { name: c.canonicalName, mint: c.canonicalMint },
    rpcEndpoint: RPC,
    calls: {
      poolTokenAccounts: poolTokens,
      impostorMintAccount: mintAccount,
      canonicalMintAccount: canonicalAccount,
    },
    summary: {
      tokenAccountsInPool: accounts.length,
      usdcInPool: usdc ? usdc.uiAmount : 0,
      quoteInPool: quote ? quote.uiAmount : 0,
      quoteMint: quote?.mint ?? null,
      baseInPool: base ? base.uiAmount : 0,
    },
  });
  console.log(
    `  accounts=${accounts.length}  USDC=${usdc ? usdc.uiAmount : 0}  quote=${quote?.uiAmount ?? 0} (${quote?.mint?.slice(0, 8)})  base=${base?.uiAmount ?? 0}`,
  );
}

const bundle = {
  slug: 'raw-rpc-transcript',
  title: 'Verbatim JSON-RPC responses for the three headline pools',
  generatedAt,
  tool: { name: 'LIQPROOF', version: '0.1.0', command: 'node bugs/collect-raw-rpc.mjs' },
  rpcEndpoint: RPC,
  tokenProgram: TOKEN_PROGRAM,
  note:
    'Every response below is the unmodified body returned by ' +
    RPC +
    '. Re-run the request objects verbatim to get the same answer.',
  cases,
};
writeFileSync(join(OUT, 'raw-rpc-transcript.json'), JSON.stringify(bundle, null, 2));

const md = [
  '# Evidence — verbatim JSON-RPC transcript',
  '',
  `Generated ${generatedAt} by \`node bugs/collect-raw-rpc.mjs\`.`,
  '',
  `Endpoint: \`${RPC}\` · Token program: \`${TOKEN_PROGRAM}\``,
  '',
];
for (const c of cases) {
  md.push(`## ${c.title}`, '');
  md.push(`- impostor mint: \`${c.mint}\``);
  md.push(`- pool: \`${c.pool}\``);
  md.push(`- canonical mint: \`${c.canonical.mint}\` (${c.canonical.name})`);
  md.push(
    `- token accounts in the pool: **${c.summary.tokenAccountsInPool}** · USDC in pool: **${c.summary.usdcInPool}** · quote leg: **${c.summary.quoteInPool}** \`${c.summary.quoteMint}\` · base leg: **${c.summary.baseInPool}**`,
  );
  md.push('');
  md.push('### `getTokenAccountsByOwner` — request');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(c.calls.poolTokenAccounts.request, null, 2));
  md.push('```');
  md.push('');
  md.push('### `getTokenAccountsByOwner` — response');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(c.calls.poolTokenAccounts.response, null, 2));
  md.push('```');
  md.push('');
}
writeFileSync(join(OUT, 'raw-rpc-transcript.md'), md.join('\n'));

console.log('\nwrote bugs/evidence/raw-rpc-transcript.{json,md}');
