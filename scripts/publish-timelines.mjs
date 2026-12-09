// publish-timelines.mjs - publish the historical liquidity curves.
//
// WHY
//
// The hosted server CANNOT read a transaction history: Solana's public RPC
// refuses Cloudflare's shared egress range with HTTP 403, and the free
// tiers of the alternatives do not serve getSignaturesForAddress. So the
// hosted `liquidity_timeline` tool answers "unavailable" for every mint,
// and the paid $2 "receipt + timeline" tier has nothing to sell.
//
// But the CLI, run from an unrestricted network, CAN read the history. So
// the history is measured here, on a machine that can reach it, and
// published. The hosted server then serves the published curve for the
// mints that have one and says plainly that it does not have one for the
// rest.
//
// This is the same pattern the dataset already uses: the measurement is
// made once, committed, and served from `raw.githubusercontent.com`.
//
// WHAT IT WRITES
//
//   data/timelines.json          every published curve, in one file
//   data/receipts/<mint>.json    the full receipt for each of those mints
//
// The curves are the product: a timestamped, slot-stamped liquidity curve
// ending exactly at the drain transaction is the thing nobody else
// publishes.
//
//   node scripts/publish-timelines.mjs            publish the default set
//   node scripts/publish-timelines.mjs --mint=... publish one extra mint
//
// Read-only, no account, no key, no signature, no paid API, no chain write.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RpcPool } from '../dist/rpc.js';
import { buildReceipt } from '../dist/receipt.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * How many transactions to inspect per pool.
 *
 * The curve is the expensive part: `getTransaction` is limited to about 10
 * calls per 10 seconds on the free tier, and each point costs one call. 200
 * transactions is 14 points after the curve's own sampling, which is enough
 * to show the cliff and the drain and costs about 20 seconds per pool.
 */
const MAX_TRANSACTIONS = 200;

/**
 * The mints to publish.
 *
 * The 16 verified impersonators (the cohort the product is about), the BCH
 * trap from the falsifiability harness (the one genuine DRAINED), the
 * look-alike "USDT" found on 2026-12-09, and the native BAT pool.
 */
function defaultMints() {
  const out = new Set();

  const verified = JSON.parse(
    readFileSync(join(ROOT, 'data', 'verified-impersonators.json'), 'utf8'),
  );
  for (const r of verified.results ?? []) out.add(r.mint);

  // The BCH trap from the harness.
  out.add('ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85');

  // The native BAT pool - the pool the public dataset names.
  out.add('BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp');

  // The look-alike "USDT" (U+054D U+0405 U+216E U+03A4).
  out.add('3STApFSfFDiCWnfV5eimnCeoHZqmLzqu9hqcGnsZ4XoN');

  // Anything the caller adds.
  for (const arg of process.argv.slice(2)) {
    const m = arg.match(/^--mint=([1-9A-HJ-NP-Za-km-z]{32,44})$/);
    if (m) out.add(m[1]);
  }

  return [...out];
}

const mints = defaultMints();
console.log(`publishing timelines for ${mints.length} mints`);

const rpc = new RpcPool();
const timelines = {};
const receiptsDir = join(ROOT, 'data', 'receipts');
mkdirSync(receiptsDir, { recursive: true });

let i = 0;
for (const mint of mints) {
  i++;
  process.stderr.write(
    `  [${String(i).padStart(2)}/${mints.length}] ${mint} … `,
  );
  try {
    const r = await buildReceipt(rpc, mint, {
      includeCurve: true,
      maxTransactions: MAX_TRANSACTIONS,
    });

    const points = r.timeline.points ?? [];
    timelines[mint] = {
      mint,
      symbol: r.symbol ?? '',
      verdict: r.verdict,
      claimedUsd: r.claimed.liquidityUsd,
      depositedUsd: r.real.depositedUsd,
      coverage: r.real.coverage,
      selfDenominatedPct: r.real.selfDenominatedPct,
      peakDepositedUsd: r.real.peakDepositedUsd ?? null,
      peakAt: r.real.peakAt ?? null,
      drainAt: r.real.drainAt ?? null,
      drainSlot: r.real.drainSlot ?? null,
      drainSignature: r.real.drainSignature ?? null,
      drainDeltaUsd: r.real.drainDeltaUsd ?? null,
      timeline: {
        points,
        scanned: r.timeline.scanned,
        unavailable: r.timeline.unavailable,
        truncated: r.timeline.truncated,
        strategy: r.timeline.strategy,
        totalSignatures: r.timeline.totalSignatures,
        historyStatus: r.timeline.historyStatus,
        historyDetail: r.timeline.historyDetail,
      },
      measuredAt: r.generatedAt,
    };

    writeFileSync(
      join(receiptsDir, `${mint}.json`),
      JSON.stringify(r, null, 2) + '\n',
      'utf8',
    );

    console.log(
      `${points.length} points · ${r.timeline.scanned} txs · ${r.verdict} · peak $${(
        r.real.peakDepositedUsd ?? 0
      ).toFixed(2)}`,
    );
  } catch (e) {
    console.log(`FAILED: ${String(e?.message ?? e).slice(0, 100)}`);
  }
}

const out = {
  generatedAt: new Date().toISOString(),
  maxTransactions: MAX_TRANSACTIONS,
  method:
    'the historical liquidity curve is reconstructed from Solana transaction metadata: every transaction ' +
    'carries the token balances of the accounts it touched, so the vault balance at any historical slot is ' +
    'recovered by reading one transaction. The drain event is the transaction where the balance falls off the cliff.',
  note:
    'these curves are dated measurements. The pools keep trading, so the CURRENT balances move; the curve ' +
    'itself does not. Each entry carries its own measuredAt.',
  count: Object.keys(timelines).length,
  timelines,
};

const path = join(ROOT, 'data', 'timelines.json');
writeFileSync(path, JSON.stringify(out, null, 2) + '\n', 'utf8');

const withPoints = Object.values(timelines).filter((t) => t.timeline.points.length > 0);
const withDrain = Object.values(timelines).filter((t) => t.drainSignature);
console.log('');
console.log(`published ${Object.keys(timelines).length} timelines to ${path}`);
console.log(`  ${withPoints.length} carry at least one point`);
console.log(`  ${withDrain.length} carry a linked drain transaction`);
console.log(`  ${Object.keys(timelines).length} full receipts written to data/receipts/`);
