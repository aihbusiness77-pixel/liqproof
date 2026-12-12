// render-published-receipt.mjs - rewrite the .md and .svg beside a published
// receipt .json, from the JSON itself.
//
// The three files are one artefact in three formats, and a test checks that
// the markdown carries the JSON's summary. Regenerating the JSON without the
// other two leaves an artefact that contradicts its own evidence.
//
//   node scripts/render-published-receipt.mjs <mint> [<mint> ...]

import { readFileSync, writeFileSync } from 'node:fs';
import { renderMarkdown, renderSvgCard } from '../dist/render.js';

for (const mint of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(`out/${mint}.json`, 'utf8'));
  writeFileSync(`out/${mint}.md`, renderMarkdown(r), 'utf8');
  writeFileSync(`out/${mint}.svg`, renderSvgCard(r), 'utf8');
  console.log(`  rendered out/${mint.slice(0, 8)}.md + .svg`);
}
