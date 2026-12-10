// LIQPROOF - secret scan.
//
// WHY THIS EXISTS
//
// The user asked for it directly, and the standing rule is that a secret must
// never appear in a repository, in a commit, or in a chat message. The npm
// publish token lives in the user's own `.npmrc` and nowhere else. This
// script proves that nothing else carries one.
//
// WHAT IT SCANS
//
//   1. the public repository, tracked files only (plus the untracked ones, so
//      a secret that has not been committed yet is caught before it is);
//   2. the sealed package, in full, when it is pointed at.
//
// WHAT IT LOOKS FOR
//
//   - a high-entropy token-shaped string (the "npm_" prefix, "ghp_",
//     "github_pat_", "gho_", "glpat-", "sk-", "xoxb-", "AKIA");
//   - a PEM private key header;
//   - an assignment of something secret-looking to a literal;
//   - a .npmrc or .env that is not gitignored;
//   - a JWT-shaped string.
//
// WHY IT IS NOT A REGEX OVER THE WHOLE REPO
//
// A scan that matches "password = ..." in a test fixture is noise, and noise
// is how a scanner gets switched off. So every hit is reported with its file
// and line, and the scanner distinguishes:
//
//   HIGH   a literal that looks like a live credential. Fails the build.
//   LOW    a word that looks like a secret but is not one (a variable named
//          `apiKey` with no literal, a test fixture, a docs mention). Listed.
//
// A HIGH finding is a false accusation of nothing - it says "this string has
// the shape of a credential", not "this IS a credential". But it still fails,
// because a credential-shaped string in a repository is a defect either way.
//
// READ-ONLY. It reads files and prints. It never writes, never deletes,
// never touches the network, and never prints a secret in full - a match is
// reported by its shape and its first four characters only.
//
//   node scripts/scan-secrets.mjs [--root <dir>] [--sealed <dir>]

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const PUBLIC_ROOT = argOf('--root') ?? process.cwd();
// The sealed package is OPTIONAL and is NOT named by default: a public
// repository must not carry the local path of a private package, and a
// default path would be exactly that. Pass --sealed to include it.
const SEALED_ROOT = argOf('--sealed') ?? null;

// Directories that never contain a findable secret and are large.
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  'dist',
  'build',
  'coverage',
  '.wrangler',
  '__pycache__',
  '.venv',
  'venv',
]);

// Binary-ish extensions we do not read as text.
const SKIP_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.mp4',
  '.mov',
  '.webm',
  '.mp3',
  '.wav',
  '.zip',
  '.gz',
  '.tar',
  '.pdf',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.pyc',
]);

/**
 * The credential shapes.
 *
 * Each one is a PREFIX plus a shape that is specific enough not to fire on
 * ordinary code. `ghp_` followed by 36 characters is a GitHub token; the word
 * "github" is not.
 */
const PREFIXED = [
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{30,}/g, severity: 'HIGH' },
  { name: 'GitHub PAT (classic)', re: /\bghp_[A-Za-z0-9]{30,}/g, severity: 'HIGH' },
  { name: 'GitHub PAT (fine-grained)', re: /\bgithub_pat_[A-Za-z0-9_]{50,}/g, severity: 'HIGH' },
  { name: 'GitHub OAuth token', re: /\bgho_[A-Za-z0-9]{30,}/g, severity: 'HIGH' },
  { name: 'GitLab PAT', re: /\bglpat-[A-Za-z0-9_-]{20,}/g, severity: 'HIGH' },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g, severity: 'HIGH' },
  { name: 'OpenAI-style key', re: /\bsk-[A-Za-z0-9]{32,}/g, severity: 'HIGH' },
  { name: 'Slack bot token', re: /\bxoxb-[A-Za-z0-9-]{20,}/g, severity: 'HIGH' },
  { name: 'CoinGecko Pro key', re: /\bCG-[A-Za-z0-9]{40,}/g, severity: 'HIGH' },
];

/**
 * A credential assigned to a literal.
 *
 * MEASURED DEFECT, found by the mutation proof on 2026-12-10.
 *
 * This rule used to be LOW severity, on the theory that "a word that looks
 * like a secret" is noise. The mutation proof caught a real credential in
 * that noise: `const apiKey = "<40 characters>"` is not a false positive,
 * it is a leak, and a scanner that says PASS about it is worse than no
 * scanner.
 *
 * So the rule now separates the two cases:
 *
 *   HIGH  a long literal that is not a placeholder - a name assigned a
 *         20-or-more-character literal
 *   LOW   a short literal, or one that is obviously a placeholder - an angle
 *         bracket template, an env reference, or a word like example or
 *         redacted
 *
 * The placeholder list is what keeps this from firing on every `.env.example`
 * and every doc snippet.
 */
const PLACEHOLDER = /(?:^|[^a-z])(?:xxx+|example|placeholder|redacted|dummy|sample|your|changeme|todo|insert|replace|notreal|notarealkey|fake|test)(?:[^a-z]|$)/i;

const ASSIGNMENT = /\b(?:api[_-]?key|apikey|secret|passwd|password|token|private[_-]?key|access[_-]?key|auth[_-]?token|bearer)\b\s*[:=]\s*["']([^"'\s${}<>]{8,})["']/gi;

const OTHER_PATTERNS = [
  { name: 'PEM private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g, severity: 'HIGH' },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, severity: 'HIGH' },
];

const findings = [];
let filesScanned = 0;
let bytesScanned = 0;

function scanText(file, text) {
  for (const p of PREFIXED) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(text)) !== null) {
      const line = text.slice(0, m.index).split('\n').length;
      findings.push({ file, line, severity: p.severity, name: p.name, sample: m[0].slice(0, 4) + '...' });
    }
  }
  for (const p of OTHER_PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(text)) !== null) {
      const line = text.slice(0, m.index).split('\n').length;
      findings.push({
        file,
        line,
        severity: p.severity,
        name: p.name,
        sample: m[0].slice(0, 4) + '...',
      });
    }
  }

  // The assignment rule, with its severity decided per match.
  ASSIGNMENT.lastIndex = 0;
  let a;
  while ((a = ASSIGNMENT.exec(text)) !== null) {
    const line = text.slice(0, a.index).split('\n').length;
    const literal = a[1];
    const isPlaceholder = PLACEHOLDER.test(literal);
    const isLong = literal.length >= 20;
    findings.push({
      file,
      line,
      severity: isLong && !isPlaceholder ? 'HIGH' : 'LOW',
      name: isLong && !isPlaceholder ? 'secret assigned a literal' : 'secret-shaped assignment',
      sample: literal.slice(0, 4) + '...',
    });
  }
}

function walk(dir, onFile) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, onFile);
    else if (st.isFile()) onFile(full, st);
  }
}

function scanTree(root, label) {
  if (!existsSync(root)) {
    console.log(`  ${label}: not present at ${root}`);
    return;
  }
  let n = 0;
  walk(root, (full, st) => {
    if (SKIP_EXT.has(extname(full).toLowerCase())) return;
    // A file larger than 4 MB is not source we review by hand either.
    if (st.size > 4 * 1024 * 1024) return;
    let text;
    try {
      text = readFileSync(full, 'utf8');
    } catch {
      return;
    }
    // Binary check: a NUL byte means it is not text.
    if (text.includes('\u0000')) return;
    n++;
    bytesScanned += st.size;
    scanText(relative(root, full).replace(/\\/g, '/'), text);
  });
  filesScanned += n;
  console.log(`  ${label}: ${n} text files under ${root}`);
}

console.log('SECRET SCAN');
console.log('='.repeat(68));
console.log(`  scanning at ${new Date().toISOString()}`);
console.log('');

scanTree(PUBLIC_ROOT, 'the public repository');
// The sealed package is scanned only when the caller points at it.
if (SEALED_ROOT) scanTree(SEALED_ROOT, 'the sealed package');

// -- the special cases: a credential file must be gitignored ------------------
console.log('');
console.log('CREDENTIAL FILES');
console.log('-'.repeat(68));

const IGNORE_CHECKS = [
  { path: '.npmrc', label: 'an npm config with a token' },
  { path: '.env', label: 'a dotenv with secrets' },
  { path: '.env.local', label: 'a dotenv with secrets' },
  { path: 'credentials.json', label: 'a credentials file' },
  { path: 'service-account.json', label: 'a service account file' },
];

let ignoreProblems = 0;
for (const c of IGNORE_CHECKS) {
  const full = join(PUBLIC_ROOT, c.path);
  if (!existsSync(full)) continue;
  let ignored = false;
  try {
    const out = execFileSync('git', ['check-ignore', '-q', c.path], {
      cwd: PUBLIC_ROOT,
      stdio: 'ignore',
    });
    ignored = true;
  } catch {
    ignored = false;
  }
  let tracked = false;
  try {
    const out = execFileSync('git', ['ls-files', '--error-unmatch', c.path], {
      cwd: PUBLIC_ROOT,
      stdio: 'ignore',
    });
    tracked = true;
  } catch {
    tracked = false;
  }
  const ok = ignored && !tracked;
  if (!ok) ignoreProblems++;
  console.log(
    `  ${ok ? 'OK  ' : 'FAIL'} ${c.path} - ${c.label}: ${ignored ? 'gitignored' : 'NOT GITIGNORED'}` +
      `${tracked ? ', AND TRACKED BY GIT' : ', not tracked'}`,
  );
}

// -- report -------------------------------------------------------------------
console.log('');
console.log('FINDINGS');
console.log('-'.repeat(68));

const high = findings.filter((f) => f.severity === 'HIGH');
const low = findings.filter((f) => f.severity === 'LOW');

for (const f of high) {
  console.log(`  HIGH  ${f.file}:${f.line}  ${f.name}  (${f.sample})`);
}
for (const f of low) {
  console.log(`  LOW   ${f.file}:${f.line}  ${f.name}  (${f.sample})`);
}
if (!findings.length) console.log('  none');

console.log('');
console.log('SUMMARY');
console.log('-'.repeat(68));
console.log(`  files scanned   : ${filesScanned}`);
console.log(`  bytes scanned   : ${bytesScanned.toLocaleString('en-US')}`);
console.log(`  HIGH findings   : ${high.length}`);
console.log(`  LOW findings    : ${low.length}`);
console.log(`  credential-file problems: ${ignoreProblems}`);

const failed = high.length > 0 || ignoreProblems > 0;
console.log('');
console.log(
  failed
    ? '  RESULT: FAIL - a credential-shaped string or a credential file that is not ignored.'
    : '  RESULT: PASS - no credential-shaped string, and every credential file present is gitignored and untracked.',
);
process.exit(failed ? 1 : 0);
