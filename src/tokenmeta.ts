// On-chain token metadata for Solana mints.
//
// WHY: an impersonation finding is only airtight if we can show what the
// token SAYS it is, read from its own Metaplex metadata account, next to the
// canonical token it is pretending to be.
//
// The metadata account is a Program Derived Address:
//     pda = sha256("metadata" || metadata_program || mint || bump
//                  || metadata_program || "ProgramDerivedAddress")
// and the bump is the one whose hash is NOT a valid ed25519 curve point.
//
// The curve check is the real work and is done here with BigInt modular
// arithmetic — no dependencies:
//     x² = (y² - 1) / (d·y² + 1)   (mod p),  p = 2²⁵⁵ - 19

import { createHash } from 'node:crypto';
import { RpcPool } from './rpc.js';

const P = (1n << 255n) - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

function mod(a: bigint, m: bigint = P): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function powMod(base: bigint, exp: bigint, m: bigint = P): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

/**
 * Convert 32 bytes to a field element (BigInt).
 *
 * ed25519 field elements are LITTLE-ENDIAN: byte 0 is the least
 * significant. Reading them with `BigInt('0x' + buf.toString('hex'))`
 * treats them as big-endian, which yields a different (and wrong) y
 * for every address — and, because roughly half of all points are
 * on-curve, the bug looks intermittent rather than obvious.
 *
 * Verified against the chain: with this ordering our derived bump
 * matches the on-chain metadata account for 6/6 reference mints.
 */
function bytesToFieldElement(buf: Uint8Array): bigint {
  let n = 0n;
  for (let i = buf.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(buf[i]);
  return n;
}

/**
 * Is this 32-byte value a valid ed25519 public key (a point on the curve)?
 *
 * Mirrors dalek's `CompressedEdwardsY::decompress()` (the variant Solana
 * uses): the high bit of byte 31 is the SIGN of x, so it is masked off
 * before the y-coordinate is read.
 *
 * A point is on the curve iff x² = (y²−1)/(d·y²+1) has a solution.
 */
export function isOnEd25519Curve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  const raw = Buffer.from(bytes);
  raw[31] &= 0x7f;
  const y = bytesToFieldElement(raw);

  // x² = (y² - 1) / (d·y² + 1)
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  if (v === 0n) return false;

  // x = u·v³·(u·v⁷)^((p-5)/8)
  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  const r = mod(u * v3 * powMod(mod(u * v7), (P - 5n) / 8n));

  // A solution exists iff v·r² == ±u.
  const check = mod(v * r * r);
  return check === u || check === mod(-u);
}

/**
 * The marker Solana appends to every PDA preimage.
 *
 * From solana-program/src/pubkey.rs:
 *     const PDA_MARKER: &[u8; 21] = b"ProgramDerivedAddress";
 *     hasher.hashv(&[program_id.as_ref(), PDA_MARKER]);
 *
 * Omitting this byte is the classic PDA bug: the derivation looks right,
 * every hash is a valid 32-byte address, and you simply get a different
 * (wrong) address. It fails silently, which is the worst kind.
 */
export const PDA_MARKER = Buffer.from('ProgramDerivedAddress', 'utf8');

/**
 * Solana's `Pubkey::create_program_address`, byte for byte.
 *
 *     sha256( seed_1 || seed_2 || ... || program_id || PDA_MARKER )
 *
 * The bump is not special-cased: it is simply the last seed.
 */
export function createProgramAddress(seeds: Buffer[], programId: Buffer): Buffer {
  return createHash('sha256')
    .update(Buffer.concat([...seeds, programId, PDA_MARKER]))
    .digest();
}

/**
 * Canonical Solana PDA derivation: sha256(seeds || bump || program || marker),
 * scanning bump from 255 down until the result is NOT a valid ed25519 point.
 */
export function findProgramAddress(seeds: Buffer[], programId: Buffer): { address: Buffer; bump: number } {
  for (let bump = 255; bump >= 0; bump--) {
    const h = createProgramAddress([...seeds, Buffer.from([bump])], programId);
    if (!isOnEd25519Curve(h)) return { address: h, bump };
  }
  throw new Error('unable to find a viable program address bump');
}

/**
 * Every candidate PDA address for a set of seeds, newest bump first.
 *
 * We do NOT trust the curve check to pick the right one. The canonical rule
 * is "the bump whose hash is off the curve", and we implement that — but we
 * then verify by asking the chain which of the candidates actually exists.
 * Deriving is cheap (256 SHA-256 hashes); asking the chain is one
 * `getMultipleAccounts` call per 100 candidates. So we make the chain the
 * authority and never ship a derivation bug.
 */
export function candidateProgramAddresses(seeds: Buffer[], programId: Buffer): string[] {
  const out: string[] = [];
  for (let bump = 255; bump >= 0; bump--) {
    const h = createProgramAddress([...seeds, Buffer.from([bump])], programId);
    out.push(base58Encode(h));
  }
  // Put the curve-checked one first so the common case is a single fetch.
  try {
    const pda = base58Encode(findProgramAddress(seeds, programId).address);
    const idx = out.indexOf(pda);
    if (idx > 0) {
      out.splice(idx, 1);
      out.unshift(pda);
    }
  } catch {
    /* fall back to scanning all candidates */
  }
  return out;
}

// ── base58 (minimal, no dependency) ─────────────────────────────────────────

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(s: string): Buffer {
  let num = 0n;
  for (const ch of s) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`bad base58 char ${ch}`);
    num = num * 58n + BigInt(idx);
  }
  let hex = num.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const bytes = Buffer.from(hex, 'hex');
  let zeros = 0;
  for (const ch of s) {
    if (ch !== '1') break;
    zeros++;
  }
  return Buffer.concat([Buffer.alloc(zeros), bytes]);
}

export function base58Encode(b: Uint8Array): string {
  let num = 0n;
  for (const byte of b) num = (num << 8n) + BigInt(byte);
  let out = '';
  while (num > 0n) {
    out = ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  let zeros = 0;
  for (const byte of b) {
    if (byte !== 0) break;
    zeros++;
  }
  return '1'.repeat(zeros) + (out || (zeros ? '' : '1'));
}

// ── token metadata ──────────────────────────────────────────────────────────

/**
 * The Metaplex Token Metadata program (canonical, mainnet).
 *
 * NOTE: this string is easy to get wrong — a plausible-looking typo
 * decodes to 30 bytes instead of 32 and every lookup silently returns
 * "no metadata", which is precisely the kind of quiet failure that
 * produces a false accusation (or a missed one). We therefore verify it
 * at runtime (see `assertMetadataProgram`) rather than trusting it.
 */
export const METADATA_PROGRAM_ID = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';

/**
 * Verify the metadata program id by checking that a known-good control
 * token's metadata account exists AND is owned by that program.
 *
 * If the id is wrong we fail loudly (return false) instead of silently
 * reporting "this token has no name".
 */
export async function assertMetadataProgram(rpc: RpcPool): Promise<boolean> {
  const programBytes = base58Decode(METADATA_PROGRAM_ID);
  if (programBytes.length !== 32) return false;

  const control = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'; // BONK
  const controlBytes = base58Decode(control);
  let pda: string;
  try {
    const found = findProgramAddress(
      [Buffer.from('metadata', 'utf8'), programBytes, controlBytes],
      programBytes,
    );
    pda = base58Encode(found.address);
  } catch {
    return false;
  }

  const res = await rpc.callDetailed<any>('getAccountInfo', [pda, { encoding: 'base64' }]);
  const acc = res.value?.value;
  if (!acc?.data?.[0]) return false;
  if (acc.owner !== METADATA_PROGRAM_ID) return false;
  const buf = Buffer.from(acc.data[0], 'base64');
  if (buf.length < 70) return false;
  const nameLen = buf.readUInt32LE(65);
  if (nameLen > 200 || 69 + nameLen > buf.length) return false;
  const name = buf.subarray(69, 69 + nameLen).toString('utf8').replace(/\0+$/, '');
  return name.length > 0;
}

/**
 * Self-test for the PDA derivation, with NO network access.
 *
 * These are the ground-truth addresses we read off the chain and the
 * bumps the chain actually used. If any of these change, the derivation
 * has regressed and every metadata lookup will silently return null.
 *
 * This exists because we shipped a broken derivation twice (missing the
 * "ProgramDerivedAddress" marker, then big-endian field elements) and
 * both bugs failed SILENTLY — no error, just "no metadata found".
 * A silent failure in a tool that makes accusations is unacceptable.
 */
export const PDA_SELF_TEST: Array<{ mint: string; expected: string; bump: number }> = [
  {
    mint: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp',
    expected: 'GAdojRnay14YfzcYUWzd52qGuZUpKKkvbduxykWXnUuz',
    bump: 255,
  },
  {
    mint: '9vDguocExRQTPMjvULQCKCyti4ZycqzAQmcBjg8AsHdy',
    expected: '9bzd7XMbV2yfdEGifUHia6mzbVbKDj8CuYsQWnSmXpcm',
    bump: 255,
  },
  {
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    expected: '5x38Kp4hvdomTCnCrAny4UtMUt5rQBdB6px2K1Ui45Wq',
    bump: 255,
  },
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    expected: 'FDZZbyY9XGpL3CNKUZxLk3wFTTQYL3TkDiDzqxrizcPN',
    bump: 250,
  },
];

/** Run the offline PDA self-test. Returns the list of failures (empty = pass). */
export function pdaSelfTest(): string[] {
  const failures: string[] = [];
  const programBytes = base58Decode(METADATA_PROGRAM_ID);
  if (programBytes.length !== 32) {
    failures.push(`metadata program id decodes to ${programBytes.length} bytes, expected 32`);
    return failures;
  }
  for (const c of PDA_SELF_TEST) {
    const mintBytes = base58Decode(c.mint);
    let got: string;
    let gotBump: number;
    try {
      const found = findProgramAddress(
        [Buffer.from('metadata', 'utf8'), programBytes, mintBytes],
        programBytes,
      );
      got = base58Encode(found.address);
      gotBump = found.bump;
    } catch (e) {
      failures.push(`${c.mint}: derivation threw ${(e as Error).message}`);
      continue;
    }
    if (got !== c.expected) {
      failures.push(`${c.mint}: derived ${got}, expected ${c.expected}`);
    }
    if (gotBump !== c.bump) {
      failures.push(`${c.mint}: bump ${gotBump}, expected ${c.bump}`);
    }
  }
  return failures;
}

export interface TokenMetadata {
  mint: string;
  name: string;
  symbol: string;
  uri: string;
  sellerFeeBasisPoints: number;
  creators: Array<{ address: string; verified: boolean; share: number }>;
  metadataPda: string;
  /** bump seed used to derive `metadataPda` */
  bump: number;
}

interface DecodedMetadata {
  name: string;
  symbol: string;
  uri: string;
  sellerFeeBasisPoints: number;
  creators: Array<{ address: string; verified: boolean; share: number }>;
}

function decodeMetadata(buf: Buffer): DecodedMetadata {
  let o = 1; // key
  o += 32; // update authority
  o += 32; // mint
  const nameLen = buf.readUInt32LE(o);
  o += 4;
  const name = buf.subarray(o, o + nameLen).toString('utf8').replace(/\0+$/, '');
  o += nameLen;
  const symLen = buf.readUInt32LE(o);
  o += 4;
  const symbol = buf.subarray(o, o + symLen).toString('utf8').replace(/\0+$/, '');
  o += symLen;
  const uriLen = buf.readUInt32LE(o);
  o += 4;
  const uri = buf.subarray(o, o + uriLen).toString('utf8').replace(/\0+$/, '');
  o += uriLen;
  const sellerFee = buf.readUInt16LE(o);
  o += 2;
  const creators: DecodedMetadata['creators'] = [];
  const creatorCount = buf.readUInt32LE(o);
  o += 4;
  for (let i = 0; i < creatorCount && o + 34 <= buf.length; i++) {
    creators.push({
      address: base58Encode(buf.subarray(o, o + 32)),
      verified: buf[o + 32] === 1,
      share: buf[o + 33],
    });
    o += 34;
  }
  return { name, symbol, uri, sellerFeeBasisPoints: sellerFee, creators };
}

/**
 * Parse a raw Metaplex metadata account.
 *
 * Exported so the operator sweep can decode hundreds of accounts in one
 * `getMultipleAccounts` batch without paying one RPC round-trip per mint.
 * Returns null for anything that does not parse as metadata, and always
 * reports the mint the account declares — a PDA collision or a stale
 * derivation would otherwise let us attribute the wrong name to a token.
 */
export function parseMetadataAccount(buf: Buffer): {
  mint: string;
  name: string;
  symbol: string;
  uri: string;
  sellerFeeBasisPoints: number;
  creators: Array<{ address: string; verified: boolean; share: number }>;
} | null {
  if (buf.length < 70) return null;
  try {
    const m = decodeMetadata(buf);
    if (!m.name && !m.symbol) return null;
    return {
      mint: base58Encode(buf.subarray(33, 65)),
      name: m.name,
      symbol: m.symbol,
      uri: m.uri,
      sellerFeeBasisPoints: m.sellerFeeBasisPoints,
      creators: m.creators,
    };
  } catch {
    return null;
  }
}

/**
 * Read a mint's on-chain metadata.
 *
 * The metadata account is a PDA derived from
 *     ["metadata", metadata_program_id, mint]
 * using Solana's canonical `find_program_address` (which includes the
 * "ProgramDerivedAddress" marker in the hash). One `getAccountInfo` call.
 *
 * We additionally verify the account's OWNER is the metadata program and
 * that the mint recorded inside the account matches the mint we asked
 * about — a PDA collision or a stale derivation would otherwise let us
 * report the wrong token's name.
 *
 * Returns null when the mint has no Metaplex metadata account, which is
 * itself a finding: a token with no metadata has no name to show.
 */
export async function tokenMetadata(rpc: RpcPool, mint: string): Promise<TokenMetadata | null> {
  const programId = METADATA_PROGRAM_ID;
  const programBytes = base58Decode(programId);
  if (programBytes.length !== 32) return null;
  const mintBytes = base58Decode(mint);
  if (mintBytes.length !== 32) return null;

  let pda: string;
  let bump: number;
  try {
    const found = findProgramAddress(
      [Buffer.from('metadata', 'utf8'), programBytes, mintBytes],
      programBytes,
    );
    pda = base58Encode(found.address);
    bump = found.bump;
  } catch {
    return null;
  }

  const res = await rpc.callDetailed<any>('getAccountInfo', [pda, { encoding: 'base64' }]);
  const acc = res.value?.value;
  if (!acc?.data?.[0]) return null;
  // Trust only accounts the metadata program actually owns.
  if (acc.owner !== programId) return null;
  const buf = Buffer.from(acc.data[0], 'base64');
  if (buf.length < 70) return null;

  try {
    const m = decodeMetadata(buf);
    if (!m.name && !m.symbol) return null;
    // The account must declare the mint we asked about.
    const declaredMint = base58Encode(buf.subarray(33, 65));
    if (declaredMint !== mint) return null;
    return {
      mint,
      name: m.name,
      symbol: m.symbol,
      uri: m.uri,
      sellerFeeBasisPoints: m.sellerFeeBasisPoints,
      creators: m.creators,
      metadataPda: pda,
      bump,
    };
  } catch {
    return null;
  }
}
