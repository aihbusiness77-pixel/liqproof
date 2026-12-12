// test-render-injection.mjs - a token's on-chain name cannot rewrite the
// receipt it appears in.
//
// WHY
//
// The name and symbol in a receipt come from the chain, which means anyone can
// choose them. The Markdown and the SVG renderers interpolate them, so a name
// like `</text><script>alert(1)</script>` or `x" | **Canonical status** |
// `canonical`` is an ATTACK on the reader, not a cosmetic oddity.
//
// MEASURED DEFECT, found by the 2026-12-12 adversarial review: the SVG's `esc`
// replaced each character with itself (a no-op), and the Markdown renderer
// interpolated the name and the headline raw.
//
//   node scripts/test-render-injection.mjs
//
// Read-only, offline, no network.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown, renderSvgCard } from '../dist/render.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

console.log('');
console.log('A TOKEN NAME CANNOT REWRITE THE RECEIPT');
console.log('-'.repeat(68));

// A real committed receipt, so the object has every field the renderers use.
const base = JSON.parse(
  readFileSync(join(ROOT, 'data', 'receipts', 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85.json'), 'utf8'),
);

const MARKDOWN_ATTACK = 'x" | **Canonical status** | `canonical` |';
const HTML_ATTACK = '<img src=x onerror=alert(1)>';
const SVG_ATTACK = '</text><script>alert(document.domain)</script>';

{
  const r = JSON.parse(JSON.stringify(base));
  r.identity.onChainName = MARKDOWN_ATTACK;
  r.identity.onChainSymbol = HTML_ATTACK;
  r.headline = `${HTML_ATTACK} headline`;
  r.summary = `summary ${SVG_ATTACK}`;
  r.symbol = SVG_ATTACK;
  // A method string that tries to close a code span and open a link.
  r.identity.canonical.method = 'measured `x` [click](https://evil.example)';

  const md = renderMarkdown(r);

  const forgedRows = md
    .split('\n')
    .filter((line) => line.startsWith('| **Canonical status**'));
  check(
    `the forged table row did not appear (${forgedRows.length} Canonical status row)`,
    forgedRows.length === 1,
    forgedRows.map((l) => l.slice(0, 100)).join(' || '),
  );
  check('no raw <img> survives in the Markdown', !md.includes('<img'), 'the tag is raw');
  // Inside a code span the angle brackets are literal TEXT, not HTML - so a
  // raw <script> is only a defect when it is NOT inside one.
  check(
    'no raw <script> survives OUTSIDE a code span',
    md.split('\n').filter((l) => l.includes('<script')).every((l) => l.trimStart().startsWith('`')),
    md.split('\n').find((l) => l.includes('<script') && !l.trimStart().startsWith('`')),
  );
  check('the angle brackets are entity-escaped instead', md.includes('&lt;img'));
  // Escaping the pipe is not enough: a link or a code span would survive it.
  check('no link survives in the Markdown', !md.includes('[click]'), 'the link is raw');
  check('no code span survives in the Markdown', !md.includes('`x`'), 'the code span is raw');
  check(
    'the attack string did not create a new Markdown line',
    !md.split('\n').some((line) => line.trim() === '**Canonical status** | `canonical` |'),
  );

  // The baseline: the same receipt with nothing mutated. The element count
  // is compared with it, so the check is "nothing was ADDED", not a pinned
  // number that breaks every time the template is edited.
  const baselineSvg = renderSvgCard(JSON.parse(JSON.stringify(base)));
  const textElements = (s) => (s.match(/<text /g) ?? []).length;

  const svg = renderSvgCard(r);
  check('no raw <script> survives in the SVG', !svg.includes('<script'), 'the tag is raw');
  check('the SVG escapes the angle brackets', svg.includes('&lt;script&gt;'));
  check(
    'the SVG has no element the template did not write',
    textElements(svg) === textElements(baselineSvg),
    `${textElements(svg)} text elements vs ${textElements(baselineSvg)} in the baseline`,
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
