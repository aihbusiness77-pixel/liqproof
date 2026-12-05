/**
 * keccak.ts — Keccak-256 and EIP-55 address checksums, zero dependencies.
 *
 * WHY THIS EXISTS
 *
 * A Base (or any EVM) address is 20 bytes. Written in hex it is 40
 * characters. A single mistyped character produces an address that is
 * perfectly well-formed — the wrong one, but well-formed. Nothing about the
 * string itself tells you it is wrong.
 *
 * EIP-55 solves that with a checksum: the case of every letter encodes a
 * hash of the address itself. If even one character is wrong, the case no
 * longer matches, and the mismatch is detectable without touching a
 * blockchain.
 *
 * That check needs Keccak-256 — the original Keccak, not NIST SHA3-256.
 * They share a sponge construction but differ in the padding byte, and they
 * produce completely different hashes. Node's `crypto` exposes `sha3-256`
 * (NIST) and NOT `keccak-256`, so `createHash('keccak256')` throws and
 * `createHash('sha3-256')` returns the wrong answer. The project has zero
 * dependencies by design (`liqproof verify` asserts it), so the permutation
 * is implemented here directly.
 *
 * The implementation is verified against published test vectors in
 * `scripts/test-keccak.mjs` — the Keccak digest of the empty string and of
 * "abc", plus the four canonical EIP-55 addresses from the EIP itself.
 */

// ── the permutation ──────────────────────────────────────────────────────────

const MASK64 = (1n << 64n) - 1n;

function rotl(x: bigint, n: bigint): bigint {
  if (n === 0n) return x;
  return ((x << n) | (x >> (64n - n))) & MASK64;
}

/** Round constants of Keccak-f[1600]. */
const RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

/**
 * Rotation offsets and the π permutation, as published in the Keccak
 * reference implementation.
 *
 * These two arrays are used together in the standard "rho and pi" loop:
 * the value of lane `PILN[i-1]` is rotated by `RHO[i]` and written into
 * lane `PILN[i]`.
 *
 * The pair is transcribed verbatim rather than reconstructed from a table,
 * because the two arrays only make sense together — deriving one from the
 * other and transposing it is exactly the mistake this file was written to
 * avoid (and exactly the mistake it initially had).
 */
const RHO: bigint[] = [
  1n, 3n, 6n, 10n, 15n, 21n, 28n, 36n, 45n, 55n, 2n, 14n, 27n, 41n, 56n, 8n, 25n, 43n,
  62n, 18n, 39n, 61n, 20n, 44n,
];

const PILN: number[] = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

/** In-place Keccak-f[1600] on a flat 25-lane state. */
function keccakF1600(st: bigint[]): void {
  const bc = new Array<bigint>(5).fill(0n);

  for (let round = 0; round < 24; round++) {
    // θ — column parities
    for (let i = 0; i < 5; i++) {
      bc[i] = st[i]! ^ st[i + 5]! ^ st[i + 10]! ^ st[i + 15]! ^ st[i + 20]!;
    }
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5]! ^ rotl(bc[(i + 1) % 5]!, 1n);
      for (let j = 0; j < 25; j += 5) st[j + i] = st[j + i]! ^ t;
    }

    // ρ + π — rotate each lane and move it to its π position
    let t = st[1]!;
    for (let i = 0; i < 24; i++) {
      const j = PILN[i]!;
      const tmp = st[j]!;
      st[j] = rotl(t, RHO[i]!);
      t = tmp;
    }

    // χ — non-linear step
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = st[j + i]!;
      for (let i = 0; i < 5; i++) {
        st[j + i] = st[j + i]! ^ ((~bc[(i + 1) % 5]!) & MASK64 & bc[(i + 2) % 5]!);
      }
    }

    // ι — round constant
    st[0] = st[0]! ^ RC[round]!;
  }
}

const RATE_BYTES = 136; // 1088 bits, the rate of Keccak-256

/**
 * Keccak-256 (the original Keccak padding, NOT NIST SHA3-256).
 */
export function keccak256(input: Uint8Array): Uint8Array {
  const blocks = Math.ceil((input.length + 1) / RATE_BYTES);
  const padded = new Uint8Array(blocks * RATE_BYTES);
  padded.set(input);
  padded[input.length] = 0x01; // Keccak domain separator
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;

  const state = new Array<bigint>(25).fill(0n);

  for (let off = 0; off < padded.length; off += RATE_BYTES) {
    for (let i = 0; i < RATE_BYTES; i++) {
      const lane = i >>> 3;
      const byte = padded[off + i] ?? 0;
      state[lane] = state[lane]! ^ (BigInt(byte) << BigInt(8 * (i & 7)));
    }
    keccakF1600(state);
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    const lane = i >>> 3;
    out[i] = Number((state[lane]! >> BigInt(8 * (i & 7))) & 0xffn);
  }
  return out;
}

export function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** Keccak-256 of a string, as lowercase hex. */
export function keccak256Hex(text: string): string {
  return toHex(keccak256(Buffer.from(text, 'utf8')));
}

// ── EIP-55 ───────────────────────────────────────────────────────────────────

const HEX40 = /^0x[0-9a-fA-F]{40}$/;

/**
 * The EIP-55 checksummed form of an address.
 *
 * Rules: hash the lowercase 40 hex characters (no `0x` prefix) with
 * Keccak-256. Then uppercase the i-th character if the i-th nibble of the
 * hash is 8 or greater.
 */
export function eip55Checksum(address: string): string {
  const body = address.toLowerCase().replace(/^0x/, '');
  const hash = keccak256(Buffer.from(body, 'utf8'));

  let out = '0x';
  for (let i = 0; i < body.length; i++) {
    const byte = hash[i >> 1] ?? 0;
    const nibble = i % 2 === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
    const ch = body[i]!;
    out += nibble >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

export interface EvmAddressCheck {
  valid: boolean;
  /** 'ok' | 'mismatch' | 'not-mixed-case' | 'malformed' */
  checksum: 'ok' | 'mismatch' | 'not-mixed-case' | 'malformed';
  /** The checksummed spelling of the same address. */
  expected: string;
  detail: string;
}

/**
 * Check an EVM address, including its EIP-55 checksum.
 *
 * An all-lowercase address is *valid* — the checksum simply carries no
 * information, because every letter is forced to lowercase. An all-uppercase
 * one is the same. A MIXED-case address, however, is a checksummed spelling:
 * it either matches the hash exactly, or the address was mistyped.
 */
export function checkEvmAddress(address: string): EvmAddressCheck {
  if (!HEX40.test(address)) {
    return {
      valid: false,
      checksum: 'malformed',
      expected: '',
      detail: 'not a 20-byte hex address (expected 0x followed by 40 hex characters)',
    };
  }

  const body = address.slice(2);
  const expected = eip55Checksum(address);
  const isMixed = body !== body.toLowerCase() && body !== body.toUpperCase();

  if (!isMixed) {
    return {
      valid: true,
      checksum: 'not-mixed-case',
      expected,
      detail: 'valid address, but written in a single case — the EIP-55 checksum carries no information',
    };
  }

  if (address === expected) {
    return {
      valid: true,
      checksum: 'ok',
      expected,
      detail: 'EIP-55 checksum matches — the address was copied correctly',
    };
  }

  return {
    valid: false,
    checksum: 'mismatch',
    expected,
    detail: 'EIP-55 checksum does NOT match — at least one character is wrong',
  };
}
