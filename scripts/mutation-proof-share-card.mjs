// mutation-proof-share-card.mjs - prove that the share-card test actually
// catches a wrong card.
//
// WHY
//
// A test that passes on a correct artefact proves nothing unless it FAILS
// on a wrong one. This mutates a COPY of the card in five ways and checks
// that the test rejects each of them.
//
// The copy lives in the operating system's temporary directory and the
// committed artefacts are never touched - the test is pointed at the copy
// with `--png=` and `--json=`.
//
//   node scripts/mutation-proof-share-card.mjs
//
// Read-only, offline, no network.

import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(tmpdir(), 'liqproof-share-card-mutation');

const PNG = join(ROOT, 'out', 'share-card.png');
const JSON_FILE = join(ROOT, 'data', 'share-card.json');

if (!existsSync(PNG) || !existsSync(JSON_FILE)) {
  console.error('the card artefacts are missing');
  process.exit(1);
}

// ── CRC-32, so a patched PNG is still a valid PNG ───────────────────────────
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Patch a tEXt value inside a PNG buffer, keeping the chunk lengths right. */
function patchText(buffer, keyword, newValue) {
  const out = Buffer.from(buffer);
  let offset = 8;
  while (offset + 8 <= out.length) {
    const length = out.readUInt32BE(offset);
    const type = out.toString('ascii', offset + 4, offset + 8);
    if (type === 'tEXt') {
      const data = out.subarray(offset + 8, offset + 8 + length);
      const nul = data.indexOf(0);
      if (nul > 0 && data.toString('latin1', 0, nul) === keyword) {
        const newData = Buffer.concat([
          data.subarray(0, nul + 1),
          Buffer.from(newValue, 'latin1'),
        ]);
        const chunk = Buffer.concat([
          Buffer.from('tEXt', 'ascii'),
          newData,
          Buffer.alloc(4),
        ]);
        chunk.writeUInt32BE(crc32(chunk.subarray(0, 4 + newData.length)), 4 + newData.length);
        out.writeUInt32BE(newData.length, offset);
        return Buffer.concat([
          out.subarray(0, offset),
          chunk,
          out.subarray(offset + 12 + length),
        ]);
      }
    }
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  throw new Error(`no tEXt chunk named ${keyword}`);
}

const png = readFileSync(PNG);
const json = readFileSync(JSON_FILE, 'utf8');

/** Run the test against a mutated copy and report whether it failed. */
function testRejects(mutatedPng, mutatedJson) {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  const pngCopy = join(TMP, 'share-card.png');
  const jsonCopy = join(TMP, 'share-card.json');
  writeFileSync(pngCopy, mutatedPng);
  writeFileSync(jsonCopy, mutatedJson);
  try {
    execFileSync(
      'node',
      [
        join(ROOT, 'scripts', 'test-share-card.mjs'),
        `--png=${pngCopy}`,
        `--json=${jsonCopy}`,
      ],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return false;
  } catch {
    return true;
  } finally {
    rmSync(TMP, { recursive: true, force: true });
  }
}

const MUTATIONS = [
  {
    name: 'the PNG metadata carries a different claimed total',
    run: () => ({
      png: patchText(png, 'liqproof:claimedUsd', JSON.stringify(1)),
      json,
    }),
  },
  {
    name: 'the PNG metadata claims seven canonical accusations when the data says zero',
    run: () => ({
      png: patchText(png, 'liqproof:accusationsAgainstCanonicalMints', JSON.stringify(7)),
      json,
    }),
  },
  {
    name: 'the JSON disagrees with the PNG',
    run: () => {
      const c = JSON.parse(json);
      c.numbers.harnessFalsePositives = 5;
      return { png, json: JSON.stringify(c, null, 2) };
    },
  },
  {
    name: 'the JSON claims a clean harness that the measurement file does not support',
    run: () => {
      const c = JSON.parse(json);
      c.numbers.harnessTrapsCaught = 99;
      return { png, json: JSON.stringify(c, null, 2) };
    },
  },
  {
    name: 'the PNG metadata drops a number entirely',
    run: () => ({
      png: patchText(png, 'liqproof:verifiedImpersonators', JSON.stringify(0)),
      json,
    }),
  },
  {
    name: 'the attribution is dropped from the PNG',
    run: () => ({
      png: patchText(png, 'Attribution', ''),
      json,
    }),
  },
  {
    name: 'the attribution names a different price source',
    run: () => ({
      png: patchText(png, 'Attribution', 'Price data provided by nobody'),
      json,
    }),
  },
];

let failures = 0;
console.log('');
console.log('THE SHARE-CARD TEST REJECTS A WRONG CARD');
console.log('-'.repeat(68));

for (const m of MUTATIONS) {
  const { png: mp, json: mj } = m.run();
  if (testRejects(mp, mj)) {
    console.log(`  OK   rejected: ${m.name}`);
  } else {
    failures++;
    console.log(`  FAIL accepted a wrong card: ${m.name}`);
  }
}

// And the unmutated card must still pass.
if (testRejects(png, json)) {
  failures++;
  console.log('  FAIL the unmutated card was rejected');
} else {
  console.log('  OK   the unmutated card passes');
}

console.log('');
if (failures > 0) {
  console.log(`${failures} mutation(s) survived`);
  process.exit(1);
}
console.log('every mutation was caught');
