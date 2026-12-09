// Re-audit every token in the local store with the CURRENT engine.
//
// Why this exists: the store accumulates rows over time, and the engine
// changes. On 2026-12-04 the canonical resolver was rewritten, which
// changed the verdict for `6eftxVbSA…` (the official Chiliz mint) from
// FAKE_LIQUIDITY to UNBACKED_LIQUIDITY — but the stored row still said
// FAKE_LIQUIDITY. A dataset that publishes a stale false accusation is
// worse than no dataset, so the rows have to be re-derived, not trusted.
//
// Read-only against the chain. Writes only to the local sqlite store.
//
//   node scripts/refresh-store.mjs [--only=mint,mint] [--dry-run]
import { Store } from '../dist/store.js';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.split('=')[1];
const dryRun = args.includes('--dry-run');

const store = new Store();
const rpc = new RpcPool({ verbose: false });

let mints = store.allTokens().map((t) => t.mint);
if (only) mints = mints.filter((m) => only.split(',').includes(m));

console.log(`re-auditing ${mints.length} stored tokens${dryRun ? ' (dry run)' : ''}\n`);
console.log(
  `  ${'mint'.padEnd(44)} ${'before'.padEnd(19)} ${'after'.padEnd(19)} ${'claimed'.padStart(14)} ${'deposited'.padStart(11)}`,
);
console.log('  ' + '─'.repeat(112));

let changed = 0;
let errors = 0;

for (const mint of mints) {
  const previous = store.getToken(mint);
  const before = previous?.verdict ?? '—';
  // A DRAINED verdict needs the transaction history to prove the money left.
  // The bulk refresh skips the curve for speed, so re-run the curve for any
  // token that was previously classified as drained — otherwise the refresh
  // would silently demote it to FAKE_LIQUIDITY and lose the drain proof.
  //
  // MEASURED DEFECT, found on 2026-12-09. That rule had a hole in it: a
  // pool that was drained AFTER it was first measured could never be
  // promoted to DRAINED, because the curve was only ever fetched for tokens
  // that were ALREADY drained. The native BAT pool is the case in point —
  // it was drained on 2026-12-07, after the snapshot that classified it as
  // FAKE_LIQUIDITY, and the store still called it FAKE_LIQUIDITY while the
  // CLI, which does fetch the curve, called it DRAINED and linked the
  // transaction that took the money. Two verdicts for one mint, depending on
  // which tool you asked.
  //
  // The fix fetches the curve for exactly the pools that could be DRAINED
  // but are not yet: a big claim with an empty vault. That is a small set,
  // it is the only set that can change the verdict, and it costs nothing for
  // every other token.
  const claimBefore = previous?.claimed_usd ?? 0;
  const depositBefore = previous?.deposited_usd ?? 0;
  const drainedCandidate =
    claimBefore > 100_000 && depositBefore < 100 && before !== 'DRAINED';
  const includeCurve = before === 'DRAINED' || drainedCandidate;
  try {
    const r = await buildReceipt(rpc, mint, { includeCurve });
    if (r.verdict !== before) {
      changed++;
      console.log(
        `  ${mint.padEnd(44)} ${before.padEnd(19)} ${r.verdict.padEnd(19)} ${r.claimed.liquidityUsd.toFixed(0).padStart(14)} ${r.real.depositedUsd.toFixed(2).padStart(11)}  ← CHANGED`,
      );
    } else {
      console.log(
        `  ${mint.padEnd(44)} ${before.padEnd(19)} ${r.verdict.padEnd(19)} ${r.claimed.liquidityUsd.toFixed(0).padStart(14)} ${r.real.depositedUsd.toFixed(2).padStart(11)}`,
      );
    }
    if (!dryRun) {
      store.upsertToken({
        mint,
        symbol: r.symbol,
        first_seen: store.getToken(mint)?.first_seen ?? Math.floor(Date.now() / 1000),
        last_seen: Math.floor(Date.now() / 1000),
        verdict: r.verdict,
        claimed_usd: r.claimed.liquidityUsd,
        deposited_usd: r.real.depositedUsd,
        coverage: r.real.coverage,
        price_impact: r.oracle.buyQuote?.priceImpactPct,
      });
      store.saveReceipt(mint, r.generatedAt, r.verdict, JSON.stringify(r));
    }
  } catch (e) {
    errors++;
    console.log(`  ${mint.padEnd(44)} ${before.padEnd(19)} ERROR  ${String(e.message).slice(0, 60)}`);
  }
}

console.log('  ' + '─'.repeat(112));
console.log(`  ${mints.length} re-audited · ${changed} verdict changed · ${errors} errors`);
if (!dryRun) console.log('  store updated');
store.close();
