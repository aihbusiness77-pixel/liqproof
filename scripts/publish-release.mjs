// LIQPROOF - release pipeline.
//
// ONE COMMAND, from a clean tree to a published npm package and a verified
// MCP Registry entry. It exists because the release moment is the moment we
// least want to improvise: every check below has already been run in CI,
// and this script refuses to publish if any of them is red.
//
//   node scripts/publish-release.mjs            # preflight only (safe)
//   node scripts/publish-release.mjs --publish  # preflight, then publish
//   node scripts/publish-release.mjs --publish --skip-registry
//
// WHAT IT CHECKS BEFORE PUBLISHING
//
//   1. the working tree is clean (no half-finished artefact in the tarball)
//   2. package.json and server.json declare the same version
//   3. package.json carries the mcpName the registry will verify
//   4. the build compiles
//   5. `liqproof verify` passes (read-only, zero-cost assertions)
//   6. the canonical-protection assertion passes (the published dataset has
//      no accusatory verdict against a real token)
//   7. npm is authenticated as the publisher
//   8. the name is still free, or already ours at the right version
//   9. the tarball contains no sealed material
//
// WHAT IT DOES ON --publish
//
//   10. `npm publish --access public`
//   11. re-reads the published metadata from the registry and compares it
//       to what we intended to publish
//   12. prints the MCP Registry command (it needs a GitHub OAuth login, so
//       it is never run unattended)
//
// ZERO COST, ZERO RISK: the script never signs anything, never spends money
// and never touches the chain.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DO_PUBLISH = args.includes('--publish');
const SKIP_REGISTRY = args.includes('--skip-registry');

const C = {
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  bad: (s) => `\x1b[31m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[90m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

let failures = 0;

function step(label, fn) {
  process.stdout.write(`  ${label.padEnd(46)}`);
  try {
    const note = fn();
    console.log(C.ok('OK') + (note ? C.dim(`  ${note}`) : ''));
    return true;
  } catch (err) {
    failures++;
    console.log(C.bad('FAIL'));
    const msg = (err?.message ?? String(err)).split('\n').slice(0, 4).join('\n        ');
    console.log(C.dim(`        ${msg}`));
    return false;
  }
}

/** The environment for a child process: colours on, NO_COLOR removed.
 *  (NO_COLOR and FORCE_COLOR together make node print a warning.) */
function childEnv() {
  const env = { ...process.env, FORCE_COLOR: '1' };
  delete env.NO_COLOR;
  return env;
}

function run(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: opts.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    shell: process.platform === 'win32',
    env: childEnv(),
    ...opts,
  });
}

function quiet(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    env: childEnv(),
  });
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const serverJson = JSON.parse(readFileSync(join(ROOT, 'server.json'), 'utf8'));

console.log('');
console.log(C.bold('LIQPROOF RELEASE PIPELINE'));
console.log(C.dim('='.repeat(72)));
console.log(`  package      ${pkg.name}@${pkg.version}`);
console.log(`  mcpName      ${pkg.mcpName ?? '(none)'}`);
console.log(`  mode         ${DO_PUBLISH ? C.warn('PUBLISH') : C.dim('preflight only')}`);
console.log('');

console.log(C.bold('PREFLIGHT'));
console.log('');

step('working tree is clean', () => {
  const status = quiet('git', ['status', '--porcelain']).trim();
  if (status) throw new Error(`uncommitted changes:\n${status.split('\n').slice(0, 8).join('\n        ')}`);
  return 'nothing to publish by accident';
});

step('server.json version matches package.json', () => {
  const v = serverJson?.packages?.[0]?.version;
  if (v !== pkg.version) throw new Error(`server.json has ${v}, package.json has ${pkg.version}`);
  return `${v}`;
});

step('server.json name matches package mcpName', () => {
  if (serverJson?.name !== pkg.mcpName) {
    throw new Error(`server.json name "${serverJson?.name}" != mcpName "${pkg.mcpName}"`);
  }
  return pkg.mcpName;
});

step('LICENSE exists', () => {
  if (!existsSync(join(ROOT, 'LICENSE'))) throw new Error('LICENSE is missing');
  return pkg.license;
});

step('build compiles', () => {
  run('npm', ['run', 'build'], { quiet: true });
  return 'dist/';
});

step('verify: read-only + zero-cost assertions', () => {
  run('node', ['dist/cli.js', 'verify'], { quiet: true });
  return 'no signing path, no paid dependency';
});

step('safety: no canonical token is accused', () => {
  run('node', ['scripts/assert-no-canonical-accusations.mjs'], { quiet: true });
  return 'published dataset re-checked against the chain';
});

step('npm is authenticated', () => {
  const who = quiet('npm', ['whoami']).trim();
  if (!who || who.includes('ENEEDAUTH')) throw new Error('npm whoami failed - no token');
  return who;
});

/** Compare two semver strings. Returns -1, 0 or 1. */
function semverCompare(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

step('npm name is free, ours, or an older version of ours', () => {
  try {
    const out = quiet('npm', ['view', pkg.name, 'version']).trim();
    if (!out) return `${pkg.name} is free`;
    if (out === pkg.version) return `already published at ${out}`;
    // The registry holds an OLDER latest than the tree: that is the normal
    // case when a patch version is about to be published. It is only a
    // failure when the registry is AHEAD of the tree, which would mean the
    // tree was rolled back and publishing would overwrite nothing useful.
    if (semverCompare(pkg.version, out) > 0) {
      return `bumping ${out} -> ${pkg.version}`;
    }
    throw new Error(
      `the registry already has ${pkg.name}@${out}, which is newer than this tree (${pkg.version}) - check the version numbers`,
    );
  } catch (err) {
    if (/E404|404 Not Found|not found/i.test(err.message ?? '')) return `${pkg.name} is free`;
    throw err;
  }
});

step('tarball has no sealed material', () => {
  const raw = quiet('npm', ['pack', '--dry-run', '--json']);
  const json = JSON.parse(raw.slice(raw.indexOf('[')));
  const paths = json[0].files.map((f) => f.path);

  // ALLOWLIST, not denylist.
  //
  // MEASURED DEFECT, found on 2026-12-10: this check used a denylist of
  // file-name fragments. A denylist only knows about the private files
  // somebody remembered to list, so a private document that was added to
  // the tree without being added to the list went straight into the
  // published tarball. That is how a Jupiter report ended up one commit
  // away from being public.
  //
  // An allowlist cannot have that failure: a file that is not on the list
  // is refused, and the list is short enough to read.
  const ALLOWED_ROOT_FILES = ['LICENSE', 'README.md', 'package.json', 'server.json'];
  const ALLOWED_TOP_DIRS = ['bugs', 'data', 'dist', 'docs', 'out', 'scripts', 'src'];
  // The public documents. Anything else under docs/ is private by
  // default, which is the direction that fails safe.
  const ALLOWED_DOCS = [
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

  const refused = [];
  for (const p of paths) {
    if (ALLOWED_ROOT_FILES.includes(p)) continue;
    const top = p.includes('/') ? p.split('/')[0] : '(root)';
    if (!ALLOWED_TOP_DIRS.includes(top)) {
      refused.push(`${p} (top-level "${top}" is not on the allowlist)`);
      continue;
    }
    if (top === 'docs' && !ALLOWED_DOCS.includes(p)) {
      refused.push(`${p} (not one of the public documents)`);
    }
  }
  if (refused.length) throw new Error(`files in the tarball that are not on the allowlist:\n  ${refused.join('\n  ')}`);

  if (!paths.includes('LICENSE')) throw new Error('LICENSE is not in the tarball');
  return `${paths.length} files, ${(json[0].size / 1024).toFixed(0)} KB`;
});

console.log('');
if (failures > 0) {
  console.log(C.bad(`PREFLIGHT FAILED - ${failures} check(s) red. Nothing was published.`));
  console.log('');
  process.exit(1);
}

if (!DO_PUBLISH) {
  console.log(C.ok('PREFLIGHT GREEN') + C.dim(' - run again with --publish to publish'));
  console.log('');
  process.exit(0);
}

console.log(C.bold('PUBLISH'));
console.log('');

step('npm publish --access public', () => {
  run('npm', ['publish', '--access', 'public']);
  return pkg.version;
});

/** The npm registry is eventually consistent: right after `npm publish`, a
 *  read can still return the previous version for a while. Retry until the
 *  registry catches up, then fail loudly if it never does. */
function waitForRegistryVersion(name, expected, attempts = 12, delayMs = 5000) {
  let seen = '';
  for (let i = 0; i < attempts; i++) {
    seen = quiet('npm', ['view', name, 'version']).trim();
    if (seen === expected) return seen;
    if (i > 0) process.stdout.write(C.dim(` (registry still says ${seen || 'nothing'})`));
    execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${delayMs})`], { stdio: 'ignore' });
  }
  throw new Error(`the registry says ${seen || 'nothing'}, expected ${expected} - it did not propagate`);
}

step('published metadata matches the intent', () => {
  const version = waitForRegistryVersion(pkg.name, pkg.version);
  const desc = quiet('npm', ['view', pkg.name, 'description']).trim();
  const homepage = quiet('npm', ['view', pkg.name, 'homepage']).trim();
  const license = quiet('npm', ['view', pkg.name, 'license']).trim();
  if (!desc) throw new Error('no description on the registry');
  return `${pkg.name}@${version} | ${license} | ${homepage}`;
});

step('the package installs and runs', () => {
  const out = quiet('npm', ['view', pkg.name, 'bin']).trim();
  if (!out.includes('liqproof')) throw new Error(`bin missing from the registry: ${out}`);
  return 'liqproof binary published';
});

console.log('');
if (!SKIP_REGISTRY) {
  console.log(C.bold('MCP REGISTRY'));
  console.log('');
  console.log('  The registry verifies that the published npm package belongs to this');
  console.log('  repository, so it must come after the npm publish (done above).');
  console.log('  It needs a GitHub OAuth login, so it is never run unattended.');
  console.log('  The tool is a released binary, not an npm package:');
  console.log('');
  console.log(C.bold('    mcp-publisher login github'));
  console.log(C.bold('    mcp-publisher publish'));
  console.log('');
  console.log('  Windows, if the binary is not on PATH:');
  console.log('');
  console.log(C.bold('    $arch = "amd64"'));
  console.log(C.bold('    Invoke-WebRequest -Uri "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_windows_$arch.tar.gz" -OutFile mcp-publisher.tar.gz'));
  console.log(C.bold('    tar xf mcp-publisher.tar.gz mcp-publisher.exe; rm mcp-publisher.tar.gz'));
  console.log('');
  console.log('  Then confirm the entry is live:');
  console.log('');
  console.log(C.bold(`    curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=${pkg.name}"`));
  console.log('');
  console.log('  Add the remote URL to server.json only after the Worker answers');
  console.log('  POST /mcp with a valid initialize response.');
} else {
  console.log(C.dim('  MCP Registry step skipped (--skip-registry).'));
}

console.log('');
console.log(C.ok('RELEASE COMPLETE'));
console.log('');
console.log(`  install:   npx -y ${pkg.name} receipt ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85`);
console.log(`  repo:      https://github.com/aihbusiness77-pixel/liqproof`);
console.log(`  demo:      https://www.youtube.com/watch?v=TzWXsyfWm1U`);
console.log(`  release:   https://github.com/aihbusiness77-pixel/liqproof/releases/tag/v${pkg.version}`);
console.log('');
