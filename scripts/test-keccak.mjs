// LIQPROOF — published test vectors for the zero-dependency Keccak-256.
//
//   node scripts/test-keccak.mjs
//
// WHY
//
// The EIP-55 checksum is the only defence against a mistyped EVM address,
// and it is only as good as the hash underneath it. Node's crypto module
// exposes NIST SHA3-256, not Keccak-256 — using the wrong one produces a
// checksum that looks fine and silently rejects correct addresses while
// accepting wrong ones.
//
// So the implementation is pinned to published vectors:
//
//   · the Keccak digest of "", "abc" and "testing"
//   · the four canonical EIP-55 addresses from the EIP itself
//   · a deliberately corrupted address, which must FAIL the checksum
//
// A wrong Keccak would still produce a self-consistent checksum function —
// but it would not reproduce the EIP's own vectors. That is the point of
// this file.

// A relative specifier is used on purpose: an absolute Windows path such as
// "C:\..." is not a valid ES module URL and Node rejects it with
// ERR_UNSUPPORTED_ESM_URL_SCHEME.
const { keccak256Hex, eip55Checksum, checkEvmAddress } = await import('../dist/keccak.js');

let failures = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(
    `  ${ok ? 'OK  ' : 'FAIL'} ${label}` +
      (ok ? '' : `\n         expected ${expected}\n         actual   ${actual}`),
  );
}

console.log('');
console.log('  LIQPROOF · KECCAK-256 / EIP-55 TEST VECTORS');
console.log('  ────────────────────────────────────────────────────────────');

console.log('');
console.log('  keccak256');
check(
  'keccak256("")',
  keccak256Hex(''),
  'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
);
check(
  'keccak256("abc")',
  keccak256Hex('abc'),
  '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45',
);
check(
  'keccak256("testing")',
  keccak256Hex('testing'),
  '5f16f4c7f149ac4f9510d9cf8cf384038ad348b3bcdc01915f95de12df9d1b02',
);

console.log('');
console.log('  eip55 (canonical addresses from EIP-55)');
const VECTORS = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0x52908400098527886E0F7030069857D2E4169EE7',
  '0x8617E340B3D01FA5F11F306F4090FD50E238070D',
];
for (const addr of VECTORS) {
  check(`checksum(${addr})`, eip55Checksum(addr), addr);
}

console.log('');
console.log('  negative cases');
{
  // Flip one character of a valid checksummed address. The checksum must
  // reject it — this is the entire point of EIP-55.
  const broken = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1Beaed'; // last char: case flipped
  const res = checkEvmAddress(broken);
  check('a corrupted address is rejected', String(res.valid), 'false');
  check('the rejection reason is the checksum', res.checksum, 'mismatch');
}
{
  const allLower = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
  const res = checkEvmAddress(allLower);
  check('an all-lowercase address is still valid', String(res.valid), 'true');
  check('but carries no checksum information', res.checksum, 'not-mixed-case');
}
{
  const res = checkEvmAddress('0x1234');
  check('a malformed address is rejected', String(res.valid), 'false');
  check('the rejection reason is the format', res.checksum, 'malformed');
}

console.log('');
console.log(
  `  ${failures === 0 ? 'OK  ' : 'FAIL'} ${failures === 0 ? 'all vectors pass' : `${failures} failure(s)`}`,
);
console.log('');

if (failures > 0) process.exit(1);
