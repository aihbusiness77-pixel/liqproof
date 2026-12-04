// After the orientation fix: do the canonical bluechips still look broken?
//
// Before the fix, USDT / SOL / WBTC were audited on pools where they were
// only the QUOTE token, so they were published as holding $0.00 — the most
// misleading rows in the dataset. Now we prefer a base-side pool.
//
// This prints the audited pool, its orientation, and the verdict for each.
//
// Read-only.
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const rpc = new RpcPool({ verbose: false });

const MINT_NAMES = {
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': 'USDT',
  'So11111111111111111111111111111111111111112': 'SOL (wrapped)',
  '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh': 'WBTC',
  'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85': 'fake "BCH "',
  '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx': 'STONK',
  'EJFaWZHaySFmDiA5uR8eribX65aTXYUoidW6FucsMmp1': 'ELON',
};

for (const [mint, label] of Object.entries(MINT_NAMES)) {
  try {
    const r = await buildReceipt(rpc, mint, { includeCurve: false });
    console.log(
      `${label.padEnd(14)} ${r.verdict.padEnd(19)} claimed=$${r.claimed.liquidityUsd.toFixed(0).padStart(15)}  deposited=$${r.real.depositedUsd.toFixed(2).padStart(14)}  cov=${(r.real.coverage * 100).toFixed(4).padStart(9)}%`,
    );
    console.log(
      `               pool ${r.audited.pool}  dex=${r.audited.dexId}  orientation=${r.audited.orientation}  candidates=${r.audited.candidatePools} (base-side ${r.audited.baseSidePools})  flags=${r.flags.join(',')}`,
    );
    console.log(
      `               sources: ${r.claimed.sources.map((s) => `${s.source}=$${s.liquidityUsd.toFixed(0)}`).join('  ')}`,
    );
  } catch (e) {
    console.log(`${label.padEnd(14)} ERROR ${e.message}`);
  }
  await new Promise((x) => setTimeout(x, 900));
}
