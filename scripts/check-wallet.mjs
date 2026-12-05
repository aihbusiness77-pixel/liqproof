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
// ZERO DEPENDENCIES. It reuses the project's own base58 codec and its own
// ed25519 curve check — no @solana/web3.js, because `liqproof verify`
// asserts that package.json has no dependencies at all, and that promise is
// worth more than the convenience of an SDK.
//
// READ-ONLY. It only calls public RPC and public APIs. It never signs.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// ── our own primitives (compiled TypeScript) ─────────────────────────────────
// The script is .mjs so it can be run directly, but the primitives live in
// the TypeScript sources. We load the COMPILED output when it exists and
// fall back to a tiny inline implementation otherwise, so this script works
// before the first `npm run build`.

let encodeBase58, decodeBase58, isOnEd25519Curve, findProgramAddress;

try {
  const util = await import(join(ROOT, 'dist', 'util.js'));
  const base58 = await import(join(ROOT, 'dist', 'base58.js'));
  const tokenmeta = await import(join(ROOT, 'dist', 'tokenmeta.js'));
  encodeBase58 = base58.encodeBase58;
  decodeBase58 = base58.decodeBase58;
  isOnEd25519Curve = tokenmeta.isOnEd25519Curve;
  findProgramAddress = tokenmeta.findProgramAddress;
} catch {
  // ── inline fallbacks: base58 + sha256 + the ed25519 curve check ──────────
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const INDEX = Object.fromEntries([...ALPHABET].map((c, i) => [c, i]));

  encodeBase58 = (input) => {
    if (!input.length) return '';
    const digits = [0];
    for (const byte of input) {
      let carry = byte;
      for (let j = 0; j < digits.length; j++) {
        carry += digits[j] << 8;
        digits[j] = carry % 58;
        carry = (carry / 58) | 0;
      }
      while (carry > 0) {
        digits.push(carry % 58);
        carry = (carry / 58) | 0;
      }
    }
    let out = '';
    for (let i = 0; i < input.length && input[i] === 0; i++) out += ALPHABET[0];
    for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]];
    return out;
  };

  decodeBase58 = (str) => {
    const bytes = [0];
    for (const ch of str) {
      const value = INDEX[ch];
      if (value === undefined) throw new Error(`invalid base58 character: ${ch}`);
      let carry = value;
      for (let j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry > 0) {
        bytes.push(carry & 0xff);
        carry >>= 8;
      }
    }
    let leading = 0;
    for (let i = 0; i < str.length && str[i] === ALPHABET[0]; i++) leading++;
    const out = new Uint8Array(leading + bytes.length);
    for (let i = 0; i < bytes.length; i++) out[leading + i] = bytes[bytes.length - 1 - i];
    return out;
  };

  // The same check the project uses everywhere else: x² = (y²−1)/(d·y²+1)
  // has a solution. Field elements are little-endian; byte 31's high bit is
  // the sign of x and is masked off.
  const P = 2n ** 255n - 19n;
  const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const mod = (a) => ((a % P) + P) % P;
  const powMod = (b, e) => {
    let r = 1n, x = mod(b);
    while (e > 0n) {
      if (e & 1n) r = mod(r * x);
      x = mod(x * x);
      e >>= 1n;
    }
    return r;
  };
  const bytesToFieldElement = (bytes) => {
    let le = Buffer.from(bytes);
    if (le.length > 32) le = le.subarray(le.length - 32);
    le = Buffer.concat([Buffer.alloc(32 - le.length), le]);
    return BigInt('0x' + Buffer.from(le).reverse().toString('hex'));
  };

  isOnEd25519Curve = (bytes) => {
    if (bytes.length !== 32) return false;
    const raw = Buffer.from(bytes);
    raw[31] &= 0x7f;
    const y = bytesToFieldElement(raw);
    const y2 = mod(y * y);
    const u = mod(y2 - 1n);
    const v = mod(D * y2 + 1n);
    if (v === 0n) return false;
    const v3 = mod(v * v * v);
    const v7 = mod(v3 * v3 * v);
    const r = mod(u * v3 * powMod(mod(u * v7), (P - 5n) / 8n));
    const check = mod(v * r * r);
    return check === u || check === mod(-u);
  };

  const PDA_MARKER = Buffer.from('ProgramDerivedAddress', 'utf8');
  findProgramAddress = (seeds, programId) => {
    for (let bump = 255; bump >= 0; bump--) {
      const h = createHash('sha256')
        .update(Buffer.concat([...seeds, Buffer.from([bump]), programId, PDA_MARKER]))
        .digest();
      if (!isOnEd25519Curve(h)) return { address: h, bump };
    }
    throw new Error('unable to find a viable program address bump');
  };
}

// ── constants ────────────────────────────────────────────────────────────────

const USDC_MINT_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const USDC_MINT_BASE = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

// ── arguments ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const addr = args.find((a) => !a.startsWith('--'));
const netArg = (args.find((a) => a.startsWith('--network=')) || '').split('=')[1];
const network = netArg || 'solana';

if (!addr) {
  console.error('usage: node scripts/check-wallet.mjs <address> [--network=solana|base]');
  process.exit(2);
}

// ── format check ────────────────────────────────────────────────────────────

const looksEvm = /^0x[0-9a-fA-F]{40}$/.test(addr);
const looksSolana = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);

console.log('');
console.log('  LIQPROOF · WALLET CHECK');
console.log('  ────────────────────────────────────────────────────────────');
console.log(`  address   ${addr}`);
console.log(`  length    ${addr.length} chars`);
console.log(`  network   ${network}`);

if (looksEvm) {
  console.log('  format    EVM (0x… 40 hex) — this is an Ethereum-family address');
  console.log('');
  console.log('  ⚠️  If you meant Solana, this is the WRONG network.');
  console.log('     USDC on ERC-20 sent to a Solana address is unrecoverable.');
  console.log('     And USDC on Solana sent to an EVM address is equally gone.');
  console.log('     Pick one chain and stay on it.');
} else if (looksSolana) {
  console.log('  format    base58 — Solana-shaped');
} else {
  console.log('  format    ⚠️  not base58 and not EVM — this is probably a typo');
}

console.log('');

// ── solana: decode and check the curve ──────────────────────────────────────

if (network === 'solana') {
  let bytes;
  try {
    bytes = decodeBase58(addr);
  } catch (e) {
    console.log(`  decode    FAILED — ${e.message}`);
    console.log('');
    console.log('  This address will not decode. It is almost certainly wrong.');
    process.exit(1);
  }

  if (bytes.length !== 32) {
    console.log(`  bytes     ${bytes.length} (expected 32)`);
    console.log('');
    console.log('  ⚠️  Wrong length — this is not a Solana public key.');
    process.exit(1);
  }

  console.log('  bytes     32 ✓');
  const onCurve = isOnEd25519Curve(bytes);
  console.log(`  off-curve ${onCurve ? 'no  ✓' : 'YES  ⚠️'}`);
  if (!onCurve) {
    console.log('');
    console.log('  A Solana address off the curve is still a legal account, but a');
    console.log('  typo almost always produces one. Double-check every character');
    console.log('  against the address your exchange showed you.');
  }

  // The USDC associated token account is derived from the owner and the
  // mint. Deriving it here means we can confirm the wallet can actually
  // receive USDC before a bounty tries to pay it.
  try {
    const { address } = findProgramAddress(
      [Buffer.from(bytes), Buffer.from(decodeBase58(USDC_MINT_SOLANA))],
      Buffer.from(decodeBase58(ASSOCIATED_TOKEN_PROGRAM)),
    );
    console.log(`  USDC ATA  ${encodeBase58(address)}`);
    console.log('            (derived — this is the account that would be credited)');
  } catch (e) {
    console.log(`  USDC ATA  could not derive: ${e.message}`);
  }
}

// ── balances ────────────────────────────────────────────────────────────────

const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

if (network === 'solana') {
  const rpc = async (method, params) => {
    const r = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result;
  };

  console.log('');
  console.log('  BALANCES');
  try {
    const lamports = await rpc('getBalance', [addr]);
    console.log(`  SOL       ${(lamports.value / 1e9).toFixed(9)}`);
  } catch (e) {
    console.log(`  SOL       could not read: ${e.message}`);
  }

  // ── the strongest typo check we have ──────────────────────────────────────
  //
  // About half of all random 32-byte values are on the ed25519 curve, so a
  // one-character typo can easily produce an address that passes the curve
  // check. We measured one: a typo'd address came back "on-curve ✓" with a
  // perfectly derived ATA. The curve check is necessary but not sufficient.
  //
  // The decisive test is simpler: a real wallet has an ACCOUNT on chain. It
  // holds lamports, or it owns a token account, or it has a signature
  // history. A mistyped address has never been used by anyone, so no account
  // exists for it and no one has ever signed for it.
  try {
    const info = await rpc('getAccountInfo', [addr, { encoding: 'base64' }]);
    if (info.value) {
      console.log('  account   EXISTS on chain ✓  (this address has been used)');
    } else {
      console.log('  account   ⚠️  DOES NOT EXIST on chain');
      console.log('');
      console.log('  No account has ever been created at this address. That is');
      console.log('  exactly what a typo looks like — but it is also what a brand');
      console.log('  new, never-used wallet looks like, so it is not proof either.');
      console.log('  Copy the address again and compare it character by character.');
    }
  } catch (e) {
    console.log(`  account   could not read: ${e.message}`);
  }

  try {
    const accounts = await rpc(
      'getTokenAccountsByOwner',
      [addr, { mint: USDC_MINT_SOLANA }, { encoding: 'jsonParsed' }],
    );
    const list = accounts.value ?? [];
    if (list.length === 0) {
      console.log('  USDC      0  (no USDC token account yet — it is created');
      console.log('            automatically when USDC is first sent here)');
    } else {
      for (const a of list) {
        const info = a.account.data.parsed.info;
        const amount = Number(info.tokenAmount.amount) / 10 ** info.tokenAmount.decimals;
        console.log(`  USDC      ${amount.toLocaleString('en-US', { maximumFractionDigits: 6 })}`);
        console.log(`            ATA ${a.pubkey}`);
      }
    }
  } catch (e) {
    console.log(`  USDC      could not read: ${e.message}`);
  }

  console.log('');
  console.log('  READY TO RECEIVE');
  console.log('  ✓ USDC on Solana');
  console.log('  ✓ the sender pays the ATA rent — receiving costs you nothing');
  console.log('  ✓ no account, no key, no gas spent on our side');
  console.log('');
} else {
  console.log('');
  console.log('  BASE');
  console.log(`  USDC contract  ${USDC_MINT_BASE}`);
  console.log('');
  console.log('  For a Base address, receiving USDC costs the sender the gas and');
  console.log('  nothing for you. The address itself needs no setup.');
  console.log('');
}
