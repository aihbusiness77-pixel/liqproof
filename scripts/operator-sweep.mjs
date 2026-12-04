// Operator sweep: find every token deployed by the same wallet.
//
// WHAT THIS DOES
//   1. Builds a mint universe from two keyless sources:
//        A. CoinGecko's /coins/list?include_platform=true  -> every Solana mint
//           CoinGecko knows about (~7,000)
//        B. DexScreener symbol search over the top tickers  -> the tokens
//           CoinGecko does NOT know about, which is exactly where the
//           impersonators live (a fake is not in the registry)
//   2. Derives each mint's Metaplex metadata PDA locally (no RPC)
//   3. Fetches 100 metadata accounts per getMultipleAccounts call
//   4. Clusters by creator wallet, then by 6-char vanity prefix
//   5. Writes data/operator-registry.json + out/operator-report.md
//
// WHY IT MATTERS
//   A scanner that finds ONE fake token is a scanner. A scanner that finds
//   every token from the SAME WALLET is a forensic tool — and that is the
//   artifact a bug bounty pays for.
//
// COST: zero. ~1 CoinGecko request, ~1 DexScreener request per ticker,
//       ~80 Solana RPC calls.
import { writeFileSync, mkdirSync } from 'node:fs';
import { RpcPool } from '../dist/rpc.js';
import { base58Decode, base58Encode, findProgramAddress, parseMetadataAccount, METADATA_PROGRAM_ID } from '../dist/tokenmeta.js';

const rpc = new RpcPool({ verbose: false });
const programBytes = base58Decode(METADATA_PROGRAM_ID);

// The system program is the default creator on every bridged token; if we
// cluster on it we "discover" a factory of thousands of unrelated bridges.
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

const args = process.argv.slice(2);
const TOP_TICKERS = Number(args.find((a) => a.startsWith('--tickers='))?.split('=')[1] ?? 400);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── universe A: CoinGecko's Solana mints ───────────────────────────────────
console.log('▸ universe A: CoinGecko platform map');
let cgList = [];
try {
  cgList = await (
    await fetch('https://api.coingecko.com/api/v3/coins/list?include_platform=true')
  ).json();
} catch (e) {
  console.log(`  CoinGecko failed: ${e.message}`);
}
const cgMints = new Set();
for (const c of cgList) if (c?.platforms?.solana) cgMints.add(c.platforms.solana);
console.log(`  ${cgList.length} coins -> ${cgMints.size} Solana mints`);

// ── universe B: DexScreener symbol search over top tickers ─────────────────
console.log(`▸ universe B: DexScreener search over top tickers (${TOP_TICKERS})`);

// The tickers worth impersonating are the valuable, famous ones. We take
// them from CoinGecko's market list (keyless, 250 per page).
let tickers = [];
for (let page = 1; page <= 4 && tickers.length < TOP_TICKERS; page++) {
  try {
    const res = await fetch(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}`,
    );
    if (!res.ok) {
      console.log(`  markets page ${page}: HTTP ${res.status}`);
      break;
    }
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) {
      const s = String(r.symbol ?? '').trim();
      if (s && !tickers.includes(s)) tickers.push(s);
    }
    console.log(`  markets page ${page}: ${rows.length} rows, ${tickers.length} tickers so far`);
    await sleep(1200);
  } catch (e) {
    console.log(`  markets page ${page} failed: ${e.message}`);
    break;
  }
}
tickers = tickers.slice(0, TOP_TICKERS);

const dsMints = new Map(); // mint -> {symbol, pair, liquidity}
let dsHits = 0;
for (let i = 0; i < tickers.length; i++) {
  const q = tickers[i];
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`);
    if (res.status === 429) {
      console.log(`  rate limited at ${i}/${tickers.length} — waiting`);
      await sleep(15_000);
      continue;
    }
    if (!res.ok) continue;
    const j = await res.json();
    for (const p of j.pairs ?? []) {
      if (p.chainId !== 'solana') continue;
      const mint = p.baseToken?.address;
      if (!mint) continue;
      const liq = Number(p.liquidity?.usd ?? 0);
      const prev = dsMints.get(mint);
      if (!prev || liq > prev.liquidity) {
        dsMints.set(mint, {
          symbol: p.baseToken?.symbol ?? q,
          name: p.baseToken?.name,
          pair: p.pairAddress,
          liquidity: liq,
          dex: p.dexId,
        });
        dsHits++;
      }
    }
  } catch {
    /* skip */
  }
  if (i % 50 === 0) {
    process.stdout.write(`  ${i}/${tickers.length} tickers -> ${dsMints.size} mints\n`);
  }
  await sleep(230); // ~260 req/min, comfortably inside DexScreener's 300/min
}
console.log(`  ${tickers.length} tickers -> ${dsMints.size} unique Solana mints`);

// ── the universe to scan ────────────────────────────────────────────────────
const universe = new Map(); // mint -> {symbol, name, liquidity, origin}
for (const m of cgMints) universe.set(m, { origin: 'coingecko' });
for (const [mint, info] of dsMints) {
  const prev = universe.get(mint);
  universe.set(mint, {
    symbol: info.symbol,
    name: info.name,
    liquidity: info.liquidity,
    pair: info.pair,
    dex: info.dex,
    origin: prev ? `${prev.origin}+dexscreener` : 'dexscreener',
  });
}
console.log(`▸ combined universe: ${universe.size} mints`);

// ── fetch metadata in bulk ─────────────────────────────────────────────────
console.log('▸ deriving metadata PDAs and fetching accounts');
const mints = [...universe.keys()];
const pdas = [];
for (const mint of mints) {
  try {
    const found = findProgramAddress(
      [Buffer.from('metadata', 'utf8'), programBytes, base58Decode(mint)],
      programBytes,
    );
    pdas.push({ mint, pda: base58Encode(found.address) });
  } catch {
    /* skip */
  }
}
console.log(`  ${pdas.length} PDAs derived`);

const tokens = [];
for (let i = 0; i < pdas.length; i += 100) {
  const batch = pdas.slice(i, i + 100);
  const res = await rpc.callDetailed('getMultipleAccounts', [
    batch.map((x) => x.pda),
    { encoding: 'base64' },
  ]);
  const accounts = res.value?.value ?? [];
  for (let j = 0; j < batch.length; j++) {
    const acc = accounts[j];
    if (!acc?.data?.[0]) continue;
    const meta = parseMetadataAccount(Buffer.from(acc.data[0], 'base64'));
    if (!meta) continue;
    if (meta.mint !== batch[j].mint) continue; // never attribute the wrong name
    tokens.push({
      mint: batch[j].mint,
      name: meta.name,
      symbol: meta.symbol,
      creators: meta.creators,
      ...(universe.get(batch[j].mint) ?? {}),
    });
  }
  process.stdout.write(`  ${Math.min(i + 100, pdas.length)}/${pdas.length}\n`);
  await sleep(250);
}
console.log(`  ${tokens.length} tokens with readable metadata`);

// ── cluster ─────────────────────────────────────────────────────────────────
console.log('▸ clustering by creator');
const byExact = new Map();
const byPrefix = new Map();
for (const t of tokens) {
  const seen = new Set();
  for (const c of t.creators ?? []) {
    const addr = c.address;
    if (!addr || addr === SYSTEM_PROGRAM) continue;
    if (seen.has(addr)) continue;
    seen.add(addr);
    if (!byExact.has(addr)) byExact.set(addr, []);
    byExact.get(addr).push({ mint: t.mint, name: t.name, symbol: t.symbol, liquidity: t.liquidity, origin: t.origin });
    const p = addr.slice(0, 6);
    if (!byPrefix.has(p)) byPrefix.set(p, []);
    byPrefix.get(p).push({ mint: t.mint, name: t.name, symbol: t.symbol, liquidity: t.liquidity, origin: t.origin, creator: addr });
  }
}

const clusters = [];
for (const [creator, members] of byExact) {
  if (members.length < 2) continue;
  clusters.push({
    id: `creator:${creator.slice(0, 12)}…`,
    creator,
    kind: 'identical-creator',
    members: members.map(({ mint, name, symbol, liquidity, origin }) => ({ mint, name, symbol, liquidity, origin })),
  });
}
for (const [prefix, members] of byPrefix) {
  if (members.length < 2) continue;
  clusters.push({
    id: `prefix:${prefix}`,
    prefix,
    kind: 'vanity-prefix',
    members: members.map(({ mint, name, symbol, liquidity, origin }) => ({ mint, name, symbol, liquidity, origin })),
  });
}
clusters.sort((a, b) => b.members.length - a.members.length);

// ── report ──────────────────────────────────────────────────────────────────
console.log(`\n${'═'.repeat(78)}`);
console.log(`  ${clusters.length} clusters`);
console.log('═'.repeat(78));
for (const c of clusters) {
  const claimed = c.members.reduce((s, m) => s + (m.liquidity ?? 0), 0);
  console.log(`\n  ${c.kind === 'identical-creator' ? 'IDENTICAL CREATOR' : 'VANITY PREFIX'}  ${c.creator ?? c.prefix}`);
  console.log(`    ${c.members.length} tokens, advertised liquidity ${claimed ? '$' + claimed.toLocaleString('en-US', { maximumFractionDigits: 0 }) : 'n/a'}`);
  for (const m of c.members.slice(0, 14)) {
    console.log(`      ${m.mint}  "${m.name ?? '?'}/${m.symbol ?? '?'}"  ${m.origin ?? ''}  ${m.liquidity ? '$' + m.liquidity.toLocaleString('en-US', { maximumFractionDigits: 0 }) : ''}`);
  }
  if (c.members.length > 14) console.log(`      … and ${c.members.length - 14} more`);
}

mkdirSync('data', { recursive: true });
mkdirSync('out', { recursive: true });
writeFileSync(
  'data/operator-registry.json',
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      universeSize: universe.size,
      tokensScanned: tokens.length,
      tickersSearched: tickers.length,
      clusters,
    },
    null,
    2,
  ),
);
console.log('\n  wrote data/operator-registry.json');
