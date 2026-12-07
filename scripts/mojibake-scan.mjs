// mojibake-scan.mjs — every text file, checked for mojibake.
//
// A mojibake sequence is what a correct UTF-8 file looks like after it has
// been decoded as latin-1 and encoded again: a curly quote that reads as
// three odd characters, a non-breaking space that reads as two, an em dash
// that reads as three. It is invisible in a diff, it survives a copy-paste,
// and it makes the project look machine-generated.
//
// The scan looks for the tell-tale pairs. It is deliberately conservative:
// it reports a file only when it finds a sequence that cannot occur in
// well-formed text.
//
// THE PATTERNS ARE WRITTEN AS ESCAPE SEQUENCES on purpose. A scanner that
// contains the literal bytes it searches for flags itself on every run.
//
// Run: node scripts/mojibake-scan.mjs

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const ROOT = process.cwd();

// The bytes that start a mojibake sequence when a UTF-8 file has been
// re-read as latin-1: a lead byte from a multi-byte sequence followed by
// the continuation bytes that render as one of these.
const SUSPECTS = [
  '\u00e2\u20ac', // a curly quote or dash
  '\u00e2\u0080', // the same family, any continuation
  '\u00c3\u00a9', // e-acute
  '\u00c3\u00a8', // e-grave
  '\u00c3\u00a0', // a non-breaking space
  '\u00c3\u0083', // a capital accented letter
  '\u00c3\u0082', // ...
  '\u00c2\u00ab', // a left guillemet
  '\u00c2\u00bb', // a right guillemet
  '\u00c2\u00a0', // another latin-1 artefact
  '\u00ef\u00bb\u00bf', // a byte-order mark read as text
  '\u00f0\u009f', // an emoji read as text
];

const TEXT_EXT = new Set([
  '.ts',
  '.mjs',
  '.js',
  '.json',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
  '.toml',
  '.html',
  '.css',
  '.svg',
  '.csv',
  '.sh',
  '.ps1',
]);

function candidateFiles() {
  // Tracked files AND untracked-but-not-ignored ones: a new file that has
  // not been committed yet still has to be clean before it is.
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  return out.split(/\r?\n/).filter(Boolean);
}

const problems = [];
let scanned = 0;
let skipped = 0;

for (const file of candidateFiles()) {
  const ext = extname(file).toLowerCase();
  if (!TEXT_EXT.has(ext)) {
    skipped++;
    continue;
  }
  let text;
  try {
    const full = join(ROOT, file);
    if (!statSync(full).isFile()) continue;
    text = readFileSync(full, 'utf8');
  } catch {
    skipped++;
    continue;
  }
  scanned++;

  for (const suspect of SUSPECTS) {
    let at = text.indexOf(suspect);
    while (at !== -1) {
      const line = text.slice(0, at).split(/\r?\n/).length;
      problems.push(`${file}:${line}  ${JSON.stringify(text.slice(at, at + 24))}`);
      at = text.indexOf(suspect, at + 1);
    }
  }

  // A lone replacement character is the other way a broken encoding shows
  // up. It is never legitimate in this project's text.
  let bad = text.indexOf('\uFFFD');
  while (bad !== -1) {
    const line = text.slice(0, bad).split(/\r?\n/).length;
    problems.push(`${file}:${line}  replacement character U+FFFD`);
    bad = text.indexOf('\uFFFD', bad + 1);
  }
}

console.log(`scanned ${scanned} text files (${skipped} skipped)`);
if (problems.length) {
  console.log(`\n${problems.length} SUSPECT SEQUENCE(S):`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('no mojibake found');
