// Decisive vault-location probe for Raydium CLMM pools.
//
// Question: for a CLMM pool, WHERE do the real reserves live?
// The pool state declares token_0_vault / token_1_vault. For the BAT pool
// those accounts hold the reserves. For the canonical USDT pool they hold
// dust, yet GeckoTerminal claims $1.97B for it. Either the claim is stale or
// the reserves live somewhere else (per-bin vaults, bin arrays).
//
// Strategy (raw RPC only, no LIQPROOF code):
//   1. parse the pool state by its known layout
//   2. read the two declared vaults
//   3. enumerate EVERY 32-byte pubkey embedded in the pool account and
//      fetch each one — any of them that is a token account with a balance
//      is a candidate reserve
//   4. for every embedded account owned by the CLMM program (bin arrays),
//      parse ITS data for pubkeys, derive their ATAs and read those too
//
// Read-only.
import { RpcPool } from '../dist/rpc.js';
import { findProgramAddress } from '../dist/tokenmeta.js';
import { encodeBase58, decodeBase58 } from '../dist/base58.js';

const rpc = new RpcPool({ verbose: false });
const CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
const ATA_PROGRAM = Buffer.from(decodeBase58('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'));
const TOKEN_PROGRAM = Buffer.from(decodeBase58('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'));
const TOKEN_2022 = Buffer.from(decodeBase58('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'));
const TOKEN_PROGRAM_IDS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]);

const CASES = [
  {
    label: 'BAT flagship (raydium-clmm) — our headline claim',
    pool: '9NBCuxsfd8vsfTzNzHHAgoSXoSowgAhemtE3JfpwDTyD',
  },
  {
    label: 'USDT canonical (raydium-clmm) — $1.97B claim, $0 found',
    pool: 'CEvMnd2b79GFzsxSvJntvBZyjwJvrEaXbEfUURkyHg4f',
  },
];

function pubkeysIn(buf) {
  const out = new Set();
  for (let o = 0; o + 32 <= buf.length; o++) {
    const s = buf.subarray(o, o + 32);
    if (s.every((b) => b === 0)) continue;
    out.add(encodeBase58(s));
  }
  return [...out];
}

async function fetchMany(addrs) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const chunk = addrs.slice(i, i + 100);
    const res = await rpc.callDetailed('getMultipleAccounts', [
      chunk,
      { encoding: 'jsonParsed' },
    ]);
    const values = res.value?.value ?? [];
    for (let j = 0; j < chunk.length; j++) {
      out.push({ address: chunk[j], account: values[j] ?? null });
    }
    await new Promise((x) => setTimeout(x, 250));
  }
  return out;
}

function tokenBalance(account) {
  const tb = account?.data?.parsed?.info?.tokenAmount;
  if (!tb) return null;
  return {
    mint: account.data.parsed.info.mint,
    ui: Number(tb.uiAmount ?? 0),
    raw: tb.amount,
    decimals: tb.decimals,
  };
}

for (const c of CASES) {
  console.log(`\n${'═'.repeat(104)}\n${c.label}\n  pool ${c.pool}`);

  const acct = await rpc.callDetailed('getAccountInfo', [c.pool, { encoding: 'base64' }]);
  const pv = acct.value?.value;
  const buf = Buffer.from(pv?.data?.[0] ?? '', 'base64');
  const at = (o) => encodeBase58(buf.subarray(o, o + 32));

  // The layout anchor: amm_config is the same constant for every pool.
  const ammConfig = at(9);
  const poolCreator = at(41);
  const mint0 = at(73);
  const mint1 = at(105);
  const vault0 = at(137);
  const vault1 = at(169);
  const lpMint = at(201);
  console.log(`  data len ${buf.length}   owner program ${pv?.owner}`);
  console.log(`  amm_config  ${ammConfig}`);
  console.log(`  pool_creator ${poolCreator}`);
  console.log(`  token_0_mint ${mint0}`);
  console.log(`  token_1_mint ${mint1}`);
  console.log(`  token_0_vault ${vault0}`);
  console.log(`  token_1_vault ${vault1}`);
  console.log(`  lp_mint      ${lpMint}`);

  // ── 1. the two declared vaults ───────────────────────────────────────────
  const declared = await fetchMany([vault0, vault1]);
  for (const d of declared) {
    const bal = tokenBalance(d.account);
    console.log(
      `  DECLARED vault ${d.address}  owner=${d.account?.owner ?? 'MISSING'}  bal=${bal ? `${bal.ui} ${bal.mint.slice(0, 8)}` : 'not a token account'}`,
    );
  }

  // ── 2. every embedded pubkey ─────────────────────────────────────────────
  const embedded = pubkeysIn(buf);
  console.log(`  embedded pubkeys: ${embedded.length}`);

  const first = await fetchMany(embedded);
  const tokenOwned = [];
  const clmmOwned = [];
  for (const e of first) {
    if (!e.account) continue;
    const bal = tokenBalance(e.account);
    if (TOKEN_PROGRAM_IDS.has(e.account.owner)) {
      tokenOwned.push({ ...e, bal });
    } else if (e.account.owner === CLMM_PROGRAM) {
      clmmOwned.push(e);
    }
  }
  console.log(`  token accounts among embedded: ${tokenOwned.length}`);
  for (const t of tokenOwned) {
    console.log(
      `      ${t.address}  ${t.bal ? `${t.bal.ui.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${t.bal.mint.slice(0, 8)}` : 'zero'}`,
    );
  }
  console.log(`  CLMM-owned accounts among embedded (bin arrays etc): ${clmmOwned.length}`);

  // ── 3. one level deeper: ATAs of pubkeys inside the CLMM-owned accounts ──
  const deep = [];
  for (const e of clmmOwned) {
    const data = e.account.data;
    const b64 = Array.isArray(data) ? data[0] : data?.data?.[0];
    if (!b64) continue;
    const sub = pubkeysIn(Buffer.from(b64, 'base64'));
    for (const owner of sub) {
      for (const mint of [mint0, mint1]) {
        for (const prog of [TOKEN_PROGRAM, TOKEN_2022]) {
          try {
            const { address } = findProgramAddress(
              [decodeBase58(owner), prog, decodeBase58(mint)],
              ATA_PROGRAM,
            );
            deep.push({ ata: encodeBase58(address), owner, mint, prog: prog === TOKEN_PROGRAM ? 'SPL' : '2022' });
          } catch {
            /* invalid PDA */
          }
        }
      }
    }
  }
  const uniqDeep = [...new Map(deep.map((d) => [d.ata, d])).values()];
  console.log(`  deep ATA candidates: ${uniqDeep.length}`);
  if (uniqDeep.length) {
    const res = await fetchMany(uniqDeep.map((d) => d.ata));
    let hits = 0;
    for (let i = 0; i < res.length; i++) {
      const bal = tokenBalance(res[i].account);
      if (!bal || bal.ui <= 0) continue;
      hits++;
      const d = uniqDeep[i];
      console.log(
        `      *** ${d.ata}  mint=${d.mint.slice(0, 8)} ${d.prog}  ui=${bal.ui.toLocaleString('en-US', { maximumFractionDigits: 6 })}  (owner-pda ${d.owner.slice(0, 10)}…)`,
      );
    }
    if (!hits) console.log('      (all deep ATAs empty/missing)');
  }
  await new Promise((x) => setTimeout(x, 900));
}
