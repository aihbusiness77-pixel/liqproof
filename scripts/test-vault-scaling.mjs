// test-vault-scaling.mjs - one pool, several accounts for the same mint.
//
// WHY THIS EXISTS
//
// A pool can own MORE THAN ONE token account for the same mint. Measured on
// mainnet (2026-12-08), the Orca Whirlpool pool
// `G2FiE1yn9N9ZJx5e1E2LxxMnHvb1H3hCuHLPfKJ98smA` (JTO / JitoSOL) owns two
// JTO accounts:
//
//   7fku98xv…   2,060,759.17 JTO   <- the real reserve
//   Atxdnj1U…             0 JTO   <- an empty leftover
//
// The decimals of a token live on its MINT account, not on the balance, so
// every account holding that mint needs the same scale read for it. The
// reader used to keep ONE entry per mint, so the second account overwrote
// the first and only the EMPTY one got its scale. The real reserve was left
// with an unknown scale, and an unknown scale means "not evidence" - so the
// reader threw away the WHOLE pool's evidence and answered UNKNOWN.
//
// That is the failure this pins: the receipt for a bluechip came back
// UNKNOWN, and its note said "no vault could be located", while both vaults
// were sitting in the response it had already read.
//
// The fix gives every account holding a mint the same scale.
//
// This test is PURE and OFFLINE. It builds a synthetic pool account and a
// synthetic RPC that answers with it, so it never touches the network, never
// touches a disk and never touches an account.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeBase58, decodeBase58 } from '../dist/base58.js';
import { readPoolVaults } from '../dist/vaults.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

// ── the fixtures ────────────────────────────────────────────────────────────
//
// The Whirlpool account layout, measured on mainnet:
//   token_mint_a @ 101   token_vault_a @ 133
//   token_mint_b @ 181   token_vault_b @ 213

const BASE_MINT = 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL';
const QUOTE_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';
const BASE_DECIMALS = 9;
const QUOTE_DECIMALS = 9;

// The second (empty) JTO account, and the account that holds it.
const EMPTY_BASE_ACCOUNT = 'Atxdnj1ULzXv8gbubezUiEbA4x65x8LWRCozb7xshBhz';

const POOL_ACCOUNT = Buffer.alloc(653);
{
  const put = (offset, bytes) => Buffer.from(bytes).copy(POOL_ACCOUNT, offset);  put(101, decodeBase58(BASE_MINT));
  put(133, decodeBase58('7fku98xvSRXusRHWUh7vEvRRjCq2akzBinipKsQPXg9u'));
  put(181, decodeBase58(QUOTE_MINT));
  put(213, decodeBase58('AVZgewZzC8AQRCeXJTSnzQof25Y4R77tma59Htp5w245'));
  // The base mint appears a second time, at the reward-info offset. This is
  // what makes the reader propose a SECOND account for the same mint: the
  // candidate addresses sit 32 bytes after each occurrence.
  put(269, decodeBase58(BASE_MINT));
  put(301, decodeBase58(EMPTY_BASE_ACCOUNT));
}

/** A SPL token account: mint (32) + owner (32) + amount (u64) + padding. */
function tokenAccount(mint, amountRaw) {
  const b = Buffer.alloc(165);
  Buffer.from(decodeBase58(mint)).copy(b, 0);
  b.writeBigUInt64LE(amountRaw, 64);
  return b.toString('base64');
}

/** A mint account: the decimals live at offset 44. */
function mintAccount(decimals) {
  const b = Buffer.alloc(82);
  b.writeUInt8(decimals, 44);
  return b.toString('base64');
}

const VAULT_A = '7fku98xvSRXusRHWUh7vEvRRjCq2akzBinipKsQPXg9u';
const VAULT_B = 'AVZgewZzC8AQRCeXJTSnzQof25Y4R77tma59Htp5w245';

const ACCOUNTS = new Map([
  [VAULT_A, tokenAccount(BASE_MINT, 2_060_759_174_482_618n)],
  [VAULT_B, tokenAccount(QUOTE_MINT, 1_898_090_438_026n)],
  [EMPTY_BASE_ACCOUNT, tokenAccount(BASE_MINT, 0n)],
  [BASE_MINT, mintAccount(BASE_DECIMALS)],
  [QUOTE_MINT, mintAccount(QUOTE_DECIMALS)],
]);

/** A stub RPC that answers with the synthetic accounts above. */
function fakeRpc() {
  return {
    async callDetailed(method, params) {
      if (method === 'getAccountInfo') {
        const [address] = params;
        if (address === 'POOL') {
          return {
            ok: true,
            value: {
              value: {
                owner: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
                lamports: 1_000_000_000,
                data: [POOL_ACCOUNT.toString('base64'), 'base64'],
              },
            },
          };
        }
        return { ok: true, value: { value: null } };
      }
      if (method === 'getMultipleAccounts') {
        const [addresses] = params;
        const values = addresses.map((a) => {
          const data = ACCOUNTS.get(a);
          if (!data) return null;
          const isMint = a === BASE_MINT || a === QUOTE_MINT;
          return {
            owner: isMint
              ? 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
              : 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
            lamports: 1_000_000,
            data: [data, 'base64'],
          };
        });
        return { ok: true, value: { value: values } };
      }
      if (method === 'getTokenAccountsByOwner') {
        return { ok: true, value: { value: [] } };
      }
      if (method === 'getSignaturesForAddress') {
        return { ok: true, value: [] };
      }
      return { ok: false, error: { message: `unsupported in the test: ${method}` } };
    },
  };
}

// ── the test ────────────────────────────────────────────────────────────────

console.log('\nTHE READ');
console.log('-'.repeat(64));

const vaults = await readPoolVaults(fakeRpc(), 'POOL', BASE_MINT, QUOTE_MINT, {
  allowTransactionProbe: true,
});

check(
  'the pool account is read',
  vaults.method !== 'none',
  `method=${vaults.method}`,
);
check('the reader is confident', vaults.confidence === 'high', vaults.confidence);
check(
  'the evidence is not discarded',
  !String(vaults.note ?? '').includes('decimals could not be read'),
  vaults.note,
);
check('the base reserve is found', !!vaults.base, 'no base vault');
check('the quote reserve is found', !!vaults.quote, 'no quote vault');

check(
  'the base reserve is the LARGER of the two JTO accounts',
  vaults.base?.address === VAULT_A,
  vaults.base?.address,
);
check(
  'the base balance is scaled',
  Math.abs((vaults.base?.uiAmount ?? 0) - 2_060_759.174482618) < 1e-6,
  String(vaults.base?.uiAmount),
);
check(
  'the base account knows its scale',
  vaults.base?.decimalsKnown === true,
  String(vaults.base?.decimalsKnown),
);
check(
  'the quote balance is scaled',
  Math.abs((vaults.quote?.uiAmount ?? 0) - 1_898.090438026) < 1e-6,
  String(vaults.quote?.uiAmount),
);
check(
  'the quote account knows its scale',
  vaults.quote?.decimalsKnown === true,
  String(vaults.quote?.decimalsKnown),
);

// The empty second account must be scaled too. If it were not, the reader
// would throw the whole pool away again.
const empty = vaults.all.find((v) => v.address === EMPTY_BASE_ACCOUNT);
check('the empty second account is still listed', !!empty);
check(
  'the empty second account knows its scale as well',
  empty?.decimalsKnown === true,
  String(empty?.decimalsKnown),
);
check(
  'the empty second account reads zero, not a wrong scale',
  empty?.uiAmount === 0,
  String(empty?.uiAmount),
);

// ── the source invariant ────────────────────────────────────────────────────

console.log('\nTHE SOURCE');
console.log('-'.repeat(64));

const vaultsSrc = readFileSync(join(ROOT, 'src', 'vaults.ts'), 'utf8');
check(
  'the scale map holds a LIST per mint',
  /new Map<string, Vault\[\]>/.test(vaultsSrc),
);
check(
  'the scale reaches every account holding that mint',
  /for \(const entry of entries\)/.test(vaultsSrc),
);
check(
  'the map is never overwritten with a single vault',
  !/needMeta\.set\(mint, entry\)/.test(vaultsSrc),
);

// ── report ──────────────────────────────────────────────────────────────────

console.log('');
console.log('-'.repeat(64));
if (failures.length > 0) {
  console.error(`\n${failures.length} FAILURE(S):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  console.error('\n  Evidence with an unknown scale is not evidence. But evidence that WAS read must not be thrown away either.\n');
  process.exit(1);
}
console.log('  one mint, several accounts, one scale - and none of it discarded');
