// LIQPROOF - the public repository must not carry anything private.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The public repository contained a document that disclosed, in plain
// prose, the mechanism of an unreported security finding: the exact API
// field, the exact literal value it returned for two named tokens, and the
// fact that the price feed had no price for them. The same document also
// carried the local absolute path of the private package, the name of the
// private report file, and the inbox the finding was going to be sent to.
//
// The finding had NOT been sent yet. The report itself promises that it
// will not be disclosed publicly before the target has had the chance to
// respond. So the public repository was a broken promise waiting to
// happen, and the only reason it was caught is that a human read the
// public tree with the sealed package open next to it.
//
// A rule that depends on a human reading two directories at once is not a
// rule. It is a hope. So the rules are here, and CI runs them on every
// push.
//
// WHAT IT CHECKS
//
//   1. NO LOCAL ABSOLUTE PATH. A public repository has no business
//      carrying somebody's filesystem layout - and a path into a private
//      package is a pointer to everything in it.
//
//   2. THE PUBLIC DOCUMENT ALLOWLIST. `docs/` may contain only the
//      documents listed here. A document that is not on the list is
//      refused, which is the direction that fails safe: a new private
//      document is private until somebody says otherwise.
//
//   3. THE PROJECT'S OWN EMAIL ADDRESS ONLY. A public repository may
//      contain the author's address. It may not contain the inbox of an
//      unreported disclosure - that inbox, in a public file, tells a
//      reader that a finding is on its way and to what address.
//
//   4. NO WORKING-DOCUMENT NAMES. A tracked file may not be named like
//      something that is not a product artefact.
//
//   5. THE COMMIT MESSAGES. A commit message is part of the public
//      surface - it is pushed, rendered, indexed and emailed - so it is
//      scanned for the same two things a file is scanned for: a local
//      absolute path, and an email address other than the project's own.
//
// WHAT IT DOES NOT DO
//
// It cannot know whether a sentence in a public document is a disclosure.
// That check belongs to the private audit, which reads the private report
// and knows which of its strings are distinctive. This scan is the part
// that CAN run in CI without the private package.
//
//   node scripts/scan-confidential.mjs
//
// Read-only, offline, no network.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// The root can be pointed at another tree, which is how the mutation proof
// runs it against a deliberately broken copy. Both spellings are accepted:
// `--root <dir>` and `--root=<dir>`.
const argv = process.argv.slice(2);
const rootArg = argv.find((a) => a.startsWith('--root='));
const rootFlag = argv.indexOf('--root');
const ROOT = rootArg
  ? rootArg.slice('--root='.length)
  : rootFlag >= 0 && argv[rootFlag + 1]
    ? argv[rootFlag + 1]
    : join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

/**
 * The public documents. Anything else under `docs/` is private by default.
 *
 * Kept in ONE place, and imported by the npm preflight check as well, so
 * the two cannot disagree about what is public.
 */
export const PUBLIC_DOCS = [
  'docs/HACKATHON-SUBMISSION.md',
  'docs/liqproof-plan.md',
  'docs/llms.txt',
  'docs/mcp-registry.md',
  'docs/ROADMAP.md',
  'docs/screenshots/01-dashboard.png',
  'docs/screenshots/02-receipt-drained.png',
  'docs/screenshots/03-receipt-impersonator.png',
  'docs/screenshots/04-receipt-canonical.png',
  'docs/x402-pricing.md',
  'docs/zero-xyz.md',
];

/** The email addresses the public tree may name. */
export const PUBLIC_EMAILS = ['aih.business77@gmail.com'];

/**
 * The documentation domains reserved by RFC 2606 and RFC 6761.
 *
 * An address at one of these can never reach a real inbox, so it is not a
 * disclosure. `example.com`, `example.org` and `example.net` are the ones
 * a public file may legitimately use in an example.
 *
 * Note what is NOT here: `.invalid` and `.test`. They are reserved too, but
 * the mutation proof needs an address that is NOT exempt, and it builds it
 * from parts so that no address-shaped literal ever sits in a tracked file.
 */
export const RESERVED_EMAIL_DOMAINS = ['example.com', 'example.org', 'example.net'];

/** Words that mark a file as a working document rather than a product artefact. */
const PRIVATE_NAME_WORDS = [
  'sealed',
  'private',
  'internal',
  'outreach',
  'sales-plan',
  'open-requests',
  'execution-plan',
  'final-plan',
];

/** A local absolute path, in the shapes Windows and Unix produce. */
const LOCAL_PATH_RE = /[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][^\s"'`<>|]*|\/(?:home|Users)\/[A-Za-z0-9._-]+\/[^\s"'`<>|]*/g;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** The files git is tracking. That is the public surface, by definition. */
function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

/** Is this file worth reading as text? */
function isTextFile(path) {
  const ext = extname(path).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.mp4', '.webm', '.ico', '.woff', '.woff2', '.zip', '.gz', '.pdf'].includes(ext)) {
    return false;
  }
  try {
    const s = statSync(join(ROOT, path));
    if (s.size > 8 * 1024 * 1024) return false;
  } catch {
    return false;
  }
  return true;
}

/** Every file under a directory, recursively. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const s = statSync(full);
    if (s.isDirectory()) {
      if (name === '.git' || name === 'node_modules' || name === 'dist') continue;
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

console.log('\nTHE PUBLIC REPOSITORY CARRIES NOTHING PRIVATE');
console.log('-'.repeat(68));

const files = trackedFiles();
check(`the public tree is readable (${files.length} tracked files)`, files.length > 0, 'git ls-files returned nothing');

// -- 1. no local absolute path -------------------------------------------------

const pathHits = [];
for (const rel of files) {
  const full = join(ROOT, rel);
  if (!existsSync(full) || !isTextFile(rel)) continue;
  let text;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue; // binary
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    LOCAL_PATH_RE.lastIndex = 0;
    const m = LOCAL_PATH_RE.exec(lines[i]);
    if (!m) continue;
    // A path inside a code fence is an instruction; a path in prose is a
    // disclosure of the author's machine. Both are refused, because a
    // reader cannot tell which is which without reading the file.
    pathHits.push(`${rel}:${i + 1}  ${m[0].slice(0, 80)}`);
  }
}
check(
  'no tracked file carries a local absolute path',
  pathHits.length === 0,
  pathHits.slice(0, 5).join(' | '),
);

// -- 2. the public document allowlist -----------------------------------------

const docsDir = join(ROOT, 'docs');
let docFiles = [];
if (existsSync(docsDir)) {
  docFiles = walk(docsDir).map((p) => relative(ROOT, p).split('\\').join('/'));
}
const unexpectedDocs = docFiles.filter((p) => !PUBLIC_DOCS.includes(p));
check(
  `docs/ contains only the public documents (${docFiles.length} file(s))`,
  unexpectedDocs.length === 0,
  unexpectedDocs.join(', '),
);
const missingDocs = PUBLIC_DOCS.filter((p) => !docFiles.includes(p));
check(
  'every public document is present',
  missingDocs.length === 0,
  missingDocs.join(', '),
);

// -- 3. only the project's own email addresses --------------------------------

const emailHits = [];
const seenEmails = new Map();
for (const rel of files) {
  const full = join(ROOT, rel);
  if (!existsSync(full) || !isTextFile(rel)) continue;
  let text;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;
  EMAIL_RE.lastIndex = 0;
  let m;
  while ((m = EMAIL_RE.exec(text)) !== null) {
    const addr = m[0].toLowerCase();
    if (!seenEmails.has(addr)) seenEmails.set(addr, rel);
    if (PUBLIC_EMAILS.includes(addr)) continue;
    if (addr.endsWith('@users.noreply.github.com')) continue;
    const domain = addr.split('@')[1] ?? '';
    if (RESERVED_EMAIL_DOMAINS.includes(domain)) continue;
    emailHits.push(`${addr}  <- ${rel}`);
  }
}
check(
  'no tracked file names an email address other than the project\'s own',
  emailHits.length === 0,
  [...new Set(emailHits)].slice(0, 5).join(' | '),
);

// -- 4. no working-document names ---------------------------------------------

const badNames = files.filter((f) => {
  const lower = f.toLowerCase();
  return PRIVATE_NAME_WORDS.some((w) => lower.includes(w));
});
check(
  'no tracked file is named like a working document',
  badNames.length === 0,
  badNames.slice(0, 5).join(', '),
);

// -- 5. the sealed package is not inside the public tree ----------------------

const sealedHits = files.filter((f) => {
  const full = join(ROOT, f);
  if (!existsSync(full)) return false;
  try {
    return statSync(full).isDirectory();
  } catch {
    return false;
  }
});
check(
  'the public tree contains no directory that tracks a private package',
  sealedHits.length === 0,
  sealedHits.join(', '),
);

// -- 6 and 7. the COMMIT MESSAGES ---------------------------------------------
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The first version of this scan read the working tree only. It found a
// leak in a FILE and it passed, and one commit later the same information
// was written into a COMMIT MESSAGE - where no file-level scan can see
// it, and where GitHub renders it at the top of every commit page.
//
// A commit message is part of the public surface. It is pushed, it is
// rendered, it is emailed, and it is indexed. It has to be scanned like
// any other file.
//
// The rules applied here are the ones that can be stated without knowing
// what is in the private package: no local absolute path, and no email
// address other than the project's own.
//
// The "no working-document names" rule is deliberately NOT applied to
// commit messages. A file NAME that sounds like a working document is a
// smell; the same word inside a sentence that explains what changed is
// normal prose. Applying it to prose would produce noise, and noise is
// how a scanner gets switched off.

/** Every commit message in the repository, with its SHA. */
function commitMessages() {
  try {
    const out = execFileSync(
      'git',
      ['log', '--all', '--format=%H%x1f%B%x1e'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    return out
      .split('\x1e')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf('\x1f');
        return { sha: s.slice(0, i), message: s.slice(i + 1) };
      });
  } catch {
    return [];
  }
}

const commits = commitMessages();
check(
  `the commit messages are readable (${commits.length} commit(s))`,
  commits.length > 0,
  'git log returned nothing',
);

const msgPathHits = [];
const msgEmailHits = [];
for (const c of commits) {
  const lines = c.message.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    LOCAL_PATH_RE.lastIndex = 0;
    const pm = LOCAL_PATH_RE.exec(lines[i]);
    if (pm) msgPathHits.push(`${c.sha.slice(0, 8)}:${i + 1}  ${pm[0].slice(0, 80)}`);

    EMAIL_RE.lastIndex = 0;
    let em;
    while ((em = EMAIL_RE.exec(lines[i])) !== null) {
      const addr = em[0].toLowerCase();
      if (PUBLIC_EMAILS.includes(addr)) continue;
      if (addr.endsWith('@users.noreply.github.com')) continue;
      const domain = addr.split('@')[1] ?? '';
      if (RESERVED_EMAIL_DOMAINS.includes(domain)) continue;
      msgEmailHits.push(`${addr}  <- ${c.sha.slice(0, 8)}`);
    }
  }
}
check(
  'no commit message carries a local absolute path',
  msgPathHits.length === 0,
  msgPathHits.slice(0, 5).join(' | '),
);
check(
  'no commit message names an email address other than the project\'s own',
  msgEmailHits.length === 0,
  [...new Set(msgEmailHits)].slice(0, 5).join(' | '),
);

console.log('');
console.log('-'.repeat(68));
if (failures === 0) {
  console.log('  THE PUBLIC REPOSITORY CARRIES NOTHING PRIVATE');
  process.exit(0);
}
console.log(`  ${failures} failure(s)`);
process.exit(1);
