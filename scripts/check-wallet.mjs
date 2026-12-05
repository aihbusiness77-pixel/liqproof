// LIQPROOF — validate a receiving wallet and show what it is ready to receive.
//
//   node scripts/check-wallet.mjs <address> [--network=solana|base]
//
// WHY THIS EXISTS
//
// Before we point a bounty payout, a hackathon prize or an x402 settlement at
// an address, that address has to be checked — because the two mistakes that
// cost money are both silent:
//
//   1. the wrong network  (an ERC-20 USDC sent to a Solana address is gone)
//   2. a typo            (a base58 address is valid-looking but unreachable)
//
// A Solana address is a 32-byte ed25519 public key in base58. "Valid" means
// it decodes to 32 bytes AND the point is on the curve. A Solana address can
// be off-curve and still be a legitimate account — but a typo usually
// produces something that is off-curve, so we report it as a warning rather
// than a hard failure.
//
//   node scripts/check-wallet.mjs 7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w
//
// This script is now a thin wrapper over `liqproof wallet`, which is the
// shipped product command. An earlier version of this file carried its own
// copy of the base58 codec and the ed25519 curve check — and because an
// absolute Windows path is not a valid ES module URL, the dynamic import of
// the compiled sources silently failed and the fallback copy was the code
// that actually ran. One implementation, in one place, is worth more than a
// second copy that might drift.
//
// ZERO DEPENDENCIES. It reuses the project's own base58 codec and its own
// ed25519 implementation, because `liqproof verify` asserts that
// package.json has no dependencies at all.
//
// READ-ONLY. It only calls public RPC and public APIs. It never signs.

import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('usage: node scripts/check-wallet.mjs <address> [--network=solana|base]');
  process.exit(2);
}

const result = spawnSync(
  process.execPath,
  [join(ROOT, 'dist', 'cli.js'), 'wallet', ...args],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
