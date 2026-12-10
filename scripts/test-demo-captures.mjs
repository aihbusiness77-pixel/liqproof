// LIQPROOF - the demo video must not be able to lie.
//
// WHY THIS EXISTS
//
// MEASURED DEFECT, found on 2026-12-10.
//
// The published demo video was rendered on 2026-12-06 from captures taken on
// 2026-12-06. By 2026-12-09 the engine had changed the BAT impostor's
// verdict from FAKE_LIQUIDITY to DRAINED (the pool had been drained, so the
// peak deposit is the evidence), and the re-published receipt says so. The
// video still said:
//
//   FAKE_LIQUIDITY - claimed $136.10M vs deposited $34.92
//
// and its caption said the Bitcoin Cash impostor advertised "$1.68B" when
// the committed receipt said $1.7558B. Nothing in the pipeline noticed,
// because the captions were HAND-TYPED and nothing checked them against the
// captures they sit next to.
//
// So this test does three things:
//
//   1. EVERY NUMBER IN A CAPTION MUST EXIST IN THAT SCENE'S CAPTURE.
//
//      The captions are the text a judge reads, burned into the frame. If a
//      caption says "$1.76B", the capture next to it has to contain a
//      number that rounds to $1.76B. A caption that quotes a figure the
//      capture does not contain is a caption about nothing.
//
//   2. EVERY VERDICT WORD IN A CAPTION MUST EXIST IN THAT SCENE'S CAPTURE.
//
//      Same rule, for the verdict. The word DRAINED must be in the capture.
//
//   3. THE CAPTURE MUST AGREE WITH THE COMMITTED RECEIPT.
//
//      Where a committed receipt exists for the mint the scene shows, the
//      capture's verdict and its key figures must agree with it. The
//      aggregator's published figure is live and moves, so the dollar
//      figures are compared with a tolerance; the VERDICT is not a live
//      figure and must match exactly.
//
//   4. NO SCENE MAY QUOTE A FIGURE THAT WAS RETIRED.
//
//      Some numbers were true and are not any more. They are listed below
//      with the date they were true and the reason they died. A scene that
//      quotes one of them is wrong even if the capture happens to contain a
//      similar number.
//
//   5. THE NARRATION MAY NOT CONTAIN DIGITS.
//
//      The voice-over spells its numbers out, so a spoken figure can never
//      silently disagree with the burned-in caption. This keeps the one
//      part of the video that cannot be checked by eye honest by
//      construction.
//
//   node scripts/test-demo-captures.mjs

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'demo', 'raw');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && detail ? ' - ' + detail : ''}`);
  if (!ok) failures++;
}

// -- reading the storyboard and the captures ------------------------------------

const storyboard = JSON.parse(readFileSync(join(ROOT, 'demo', 'storyboard.json'), 'utf8'));
const scenes = storyboard.scenes ?? storyboard;

const ANSI = /\x1b\[[0-9;]*m/g;

/** The plain text of a capture, with the ANSI colour stripped. */
function captureText(name) {
  const p = join(RAW, `${name}.txt`);
  if (!existsSync(p)) return null;
  return readFileSync(p, 'utf8').replace(ANSI, '');
}

/** Every non-blank line of a capture - the same rule the renderer uses. */
function captureLines(name) {
  const text = captureText(name);
  if (text === null) return null;
  return text.split('\n').filter((l) => l.trim().length > 0);
}

/**
 * The lines a scene actually SHOWS.
 *
 * This is the renderer rule, copied exactly: the captures are concatenated,
 * blank lines are dropped, and the storyboard's block ranges pick the lines
 * that appear on screen. The gap between two blocks becomes an ellipsis.
 *
 * The check has to be against THESE lines, not against the whole capture.
 * A caption that quotes a figure which exists in the file but was scrolled
 * off the screen is still a caption about nothing, and the judge only sees
 * the frame.
 */
function displayedLines(scene) {
  const raws = Array.isArray(scene.raw) ? scene.raw : [scene.raw];
  const rawLines = [];
  for (const name of raws) {
    const lines = captureLines(name);
    if (lines === null) return null;
    rawLines.push(...lines);
  }
  const blocks = scene.blocks;
  if (!blocks) return rawLines;
  const picked = [];
  let prevEnd = null;
  for (const [start, end] of blocks) {
    if (prevEnd !== null && start > prevEnd + 1) picked.push('  ...');
    picked.push(...rawLines.slice(start - 1, end));
    prevEnd = end;
  }
  return picked;
}

/** The plain text of the lines a scene shows. */
function displayedText(scene) {
  const lines = displayedLines(scene);
  return lines === null ? null : lines.join('\n');
}

// -- numbers ---------------------------------------------------------------------

/**
 * A number found in a string, with its multiplier.
 *
 * `$1.76B` -> { value: 1.76e9 }
 * `$9.93e-7` -> { value: 9.93e-7 }
 * `6,947` -> { value: 6947 }
 * `100.00%` -> { value: 100, percent: true }
 *
 * The matcher is deliberately generous about the FORM and strict about the
 * VALUE. A caption that rounds is normal - "$1.76B" for 1755811751.2824 is
 * a correct rounding - so the comparison is made in base units with a
 * tolerance that covers the rounding, not with a string comparison.
 */
const NUMBER_RE =
  /(\d[\d,]*(?:\.\d+)?(?:\s*[eE][-+]?\d+)?)\s*(K|M|B|T|%|x|×)?/g;

function parseNumbers(text) {
  const out = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const rawNum = m[1].replace(/,/g, '');
    const suffix = (m[2] ?? '').trim();
    let value = Number(rawNum);
    if (!Number.isFinite(value)) continue;
    let mult = 1;
    let percent = false;
    if (suffix === 'K') mult = 1e3;
    else if (suffix === 'M') mult = 1e6;
    else if (suffix === 'B') mult = 1e9;
    else if (suffix === 'T') mult = 1e12;
    else if (suffix === '%') percent = true;
    else if (suffix === 'x' || suffix === '×') mult = 1;
    out.push({ value: value * mult, percent, raw: m[0].trim(), suffix });
  }
  return out;
}

/**
 * How close two figures have to be to count as "the same figure".
 *
 * A caption rounds, so "$1.76B" against 1755811751.2824 is 0.24% away. The
 * tolerance is 1%, which is wider than any rounding a caption can do and
 * far tighter than any two different quantities in this project.
 */
const TOLERANCE = 0.01;

function sameFigure(a, b) {
  if (a.percent !== b.percent) return false;
  if (a.value === 0 && b.value === 0) return true;
  if (a.value === 0 || b.value === 0) return false;
  return Math.abs(a.value - b.value) / Math.max(Math.abs(a.value), Math.abs(b.value)) <= TOLERANCE;
}

// -- the checks ------------------------------------------------------------------

console.log('\nTHE DEMO VIDEO MUST NOT BE ABLE TO LIE');
console.log('-'.repeat(68));

// The mints the scenes show, and the committed receipt for each.
//
// `03-timeline` is NOT in this table. It runs `liqproof timeline`, which
// shows a curve, not a verdict and not a claim - so there is nothing to
// compare against a receipt. It has its own check below.
const SCENE_MINTS = {
  '02-hero-receipt': 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85',
  '05-control-chz': '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw',
  '09-mcp': 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp',
};

console.log('');
console.log('EVERY CAPTION NUMBER IS ON SCREEN');
console.log('-'.repeat(68));

for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  const raws = Array.isArray(scene.raw) ? scene.raw : [scene.raw];
  if (raws.map(captureText).some((t) => t === null)) {
    check(`${scene.id} has its capture`, false, `missing demo/raw/${raws.join(', ')}.txt`);
    continue;
  }
  const shown = displayedText(scene);
  const numbers = parseNumbers(scene.caption ?? '');
  const unmatched = numbers.filter((n) => !parseNumbers(shown).some((c) => sameFigure(n, c)));

  check(
    `${scene.id}: every figure in the caption is on screen (${numbers.length} checked)`,
    unmatched.length === 0,
    unmatched.length ? 'not on screen: ' + unmatched.map((u) => u.raw).join(', ') : '',
  );
}

console.log('');
console.log('EVERY CAPTION VERDICT IS ON SCREEN');
console.log('-'.repeat(68));

const VERDICT_WORDS = [
  'FAKE_LIQUIDITY',
  'UNBACKED_LIQUIDITY',
  'NO_DEPTH',
  'DRAINED',
  'THIN',
  'CONSISTENT',
  'NO_ROUTE',
  'UNKNOWN',
  'impersonator',
  'canonical',
];

for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  const shown = (displayedText(scene) ?? '').toUpperCase();
  const caption = (scene.caption ?? '').toUpperCase();
  const said = VERDICT_WORDS.filter((w) => caption.includes(w.toUpperCase()));
  if (!said.length) continue;
  const missing = said.filter((w) => !shown.includes(w.toUpperCase()));
  check(
    `${scene.id}: every verdict word in the caption is on screen (${said.join(', ')})`,
    missing.length === 0,
    missing.length ? 'not on screen: ' + missing.join(', ') : '',
  );
}

console.log('');
console.log('EVERY SCENE SHOWS THE LINES THE STORYBOARD ASKS FOR');
console.log('-'.repeat(68));

for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  const raws = Array.isArray(scene.raw) ? scene.raw : [scene.raw];
  const available = raws.reduce((n, r) => n + (captureLines(r)?.length ?? 0), 0);
  const blocks = scene.blocks ?? [];
  const over = blocks.filter(([s, e]) => s < 1 || e > available || s > e);
  check(
    `${scene.id}: every block is inside the capture (${available} lines available)`,
    over.length === 0,
    over.length ? 'out of range: ' + JSON.stringify(over) : '',
  );
  const shown = displayedLines(scene);
  check(
    `${scene.id}: the scene shows something (${shown?.length ?? 0} lines)`,
    (shown?.length ?? 0) > 0,
    'the storyboard selects no lines, so the frame would be blank',
  );
}

console.log('');
console.log('THE CAPTURE AGREES WITH THE COMMITTED RECEIPT');
console.log('-'.repeat(68));

for (const [sceneId, mint] of Object.entries(SCENE_MINTS)) {
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) {
    check(`${sceneId} exists in the storyboard`, false);
    continue;
  }
  const receiptPath = join(ROOT, 'out', `${mint}.json`);
  if (!existsSync(receiptPath)) {
    check(`${sceneId}: a committed receipt exists for the mint it shows`, false, `out/${mint}.json`);
    continue;
  }
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const shown = displayedText(scene) ?? '';

  // THE VERDICT IS NOT A LIVE FIGURE.
  //
  // A vault balance moves as people trade, and an aggregator's published
  // figure moves as the price moves. The VERDICT does not: a pool that was
  // drained was drained. This is the check that would have caught the
  // original defect - the video said FAKE_LIQUIDITY for a pool the receipt
  // says is DRAINED.
  check(
    `${sceneId}: the verdict on screen is the committed receipt's verdict (${receipt.verdict})`,
    shown.toUpperCase().includes(String(receipt.verdict).toUpperCase()),
    `the committed receipt says ${receipt.verdict}`,
  );

  const claimed = Number(receipt.claimed?.liquidityUsd ?? 0);
  const deposited = Number(receipt.real?.depositedUsd ?? 0);
  const shownNumbers = parseNumbers(shown);

  if (claimed > 0) {
    check(
      `${sceneId}: the published liquidity on screen matches the committed receipt`,
      shownNumbers.some((n) => sameFigure({ value: claimed, percent: false }, n)),
      `committed ${claimed}`,
    );
  }

  // THE DEPOSITED BALANCE IS A LIVE FIGURE.
  //
  // Measured: the BAT impostor's vault held $31.97 when the committed
  // receipt was minted on 2026-12-09 and $16.67 when the capture was taken
  // on 2026-12-10. The balance moved; the finding did not. So this checks
  // the ORDER OF MAGNITUDE (within ten times) and that the on-screen
  // coverage is still a vanishing fraction of the claim - which is the
  // finding itself.
  if (deposited > 0) {
    const match = shownNumbers.find((n) => sameFigure({ value: deposited, percent: false }, n));
    const near =
      shownNumbers.find(
        (n) =>
          n.value > 0 &&
          deposited > 0 &&
          Math.min(n.value, deposited) / Math.max(n.value, deposited) >= 0.1,
      ) ?? null;
    check(
      `${sceneId}: the deposited balance on screen is the same order as the committed receipt`,
      Boolean(match ?? near),
      `committed ${deposited}`,
    );
  }

  const coverageMatch = shown.match(/coverage\s+([\d.]+(?:e[-+]?\d+)?)%/i);
  if (coverageMatch) {
    const onScreen = Number(coverageMatch[1]);
    check(
      `${sceneId}: the coverage on screen is still a vanishing fraction (${coverageMatch[1]}%)`,
      onScreen < 1,
      `the coverage on screen is ${coverageMatch[1]}%, which is not a vanishing fraction`,
    );
  }
}

console.log('');
console.log('THE EMPHASIS LANDS ON THE LINES THE CAPTION IS ABOUT');
console.log('-'.repeat(68));

for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  const raws = Array.isArray(scene.raw) ? scene.raw : [scene.raw];
  const available = raws.flatMap((r) => captureLines(r) ?? []);
  const emphasis = scene.emphasis ?? [];

  check(
    `${scene.id}: the scene emphasises something (${emphasis.length} lines)`,
    emphasis.length > 0,
    'a scene with no emphasis shows the reader nothing to look at',
  );

  const off = emphasis.filter((n) => n < 1 || n > available.length);
  check(
    `${scene.id}: every emphasised line exists in the capture`,
    off.length === 0,
    off.length ? 'out of range: ' + off.join(', ') : '',
  );

  // A highlight on a line that is scrolled off the screen is a highlight
  // nobody can see, and it means the storyboard and the capture have
  // drifted apart.
  const blocks = scene.blocks ?? [];
  const visible = new Set();
  for (const [start, end] of blocks) {
    for (let n = start; n <= end; n++) visible.add(n);
  }
  const hidden = emphasis.filter((n) => !visible.has(n));
  check(
    `${scene.id}: every emphasised line is actually on screen`,
    hidden.length === 0,
    hidden.length ? 'highlighted but not shown: ' + hidden.join(', ') : '',
  );

  // The verdict a caption names must be the line the viewer is pointed at.
  const caption = (scene.caption ?? '').toUpperCase();
  const saidVerdict = ['FAKE_LIQUIDITY', 'UNBACKED_LIQUIDITY', 'DRAINED', 'CONSISTENT'].find((v) =>
    caption.includes(v),
  );
  if (!saidVerdict) continue;
  const verdictLine = available.findIndex((l) => l.toUpperCase().includes(`VERDICT`) && l.toUpperCase().includes(saidVerdict));
  check(
    `${scene.id}: the verdict line is the one that is emphasised`,
    verdictLine >= 0 && emphasis.includes(verdictLine + 1),
    `the verdict "${saidVerdict}" is on capture line ${verdictLine + 1}, which is not emphasised`,
  );
}

console.log('');
console.log('EVERY RECEIPT SCENE SHOWS ITS OWN GENERATED TIMESTAMP');
console.log('-'.repeat(68));

for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  const raws = Array.isArray(scene.raw) ? scene.raw : [scene.raw];
  const available = raws.flatMap((r) => captureLines(r) ?? []);
  const hasGenerated = available.some((l) => /generated\s+\d{4}-\d{2}-\d{2}T/.test(l));
  if (!hasGenerated) continue;
  const shown = displayedText(scene) ?? '';
  check(
    `${scene.id}: the receipt's "generated" timestamp is on screen`,
    /generated\s+\d{4}-\d{2}-\d{2}T/.test(shown),
    'the capture has a generated timestamp and the scene does not show it',
  );
}

console.log('');
console.log('THE TIMELINE SCENE SHOWS THE FOUR THINGS ITS CAPTION NAMES');
console.log('-'.repeat(68));

{
  const scene = scenes.find((s) => s.id === '03-timeline');
  const shown = scene ? (displayedText(scene) ?? '') : '';
  check('the timeline scene exists', Boolean(scene));
  check(
    'the timeline scene shows the drain event',
    shown.includes('DRAIN EVENT'),
    'the drain event block is not on screen',
  );
  for (const field of ['at', 'slot', 'delta', 'tx']) {
    check(
      `the timeline scene shows the "${field}" of the drain event`,
      new RegExp(`^\\s*${field}\\s`, 'm').test(shown),
      `no "${field}" line on screen`,
    );
  }
  check(
    'the timeline scene marks the drain row in the table',
    shown.includes('▼'),
    'the drain row is not marked in the table',
  );
  check(
    'the timeline scene names the transaction in full',
    /tx\s+[1-9A-HJ-NP-Za-km-z]{80,}/.test(shown),
    'the transaction signature is not shown in full',
  );
}

console.log('');
console.log('NO SCENE QUOTES A RETIRED FIGURE');
console.log('-'.repeat(68));

/**
 * Figures that were true on 2026-12-06 and are not true now.
 *
 * Each entry says WHY it died. A figure in this list appearing anywhere in
 * a scene's caption, voice-over or capture is a defect, because the video
 * is the artefact a judge takes away.
 *
 * `words` is checked against the narration, because the narration spells
 * its numbers out and a digit search can never find them there.
 */
const RETIRED = [
  { value: '$1.68B', words: 'one point six eight billion', why: 'the BCH impostor pool was re-read; the claim is $1.7558B' },
  { value: '1689', words: 'one thousand six hundred and eighty nine', why: 'the overstatement is now 1767.36T' },
  { value: '$34.92', why: 'the BAT impostor vault holds $16.67 now, not $34.92' },
  { value: '7,007', words: 'seven thousand and seven', why: 'the canonical index is 6,947 entries' },
  { value: '7007', why: 'the canonical index is 6,947 entries' },
  { value: '$12,688,782', why: 'the OUSD control was re-read; it holds $9,104,390' },
  { value: '30,085,143,588', why: 'DexScreener delisted four pairs; the total is $23,247,656,656' },
  { value: '15 of 16', why: 'DexScreener now lists 12 of 16' },
];

for (const scene of scenes) {
  const raws = scene.type === 'terminal' ? (Array.isArray(scene.raw) ? scene.raw : [scene.raw]) : [];
  const shown = [
    scene.caption ?? '',
    ...raws.map((r) => captureText(r) ?? ''),
  ].join('\n');
  const spoken = (scene.voice ?? '').toLowerCase();
  const hit = RETIRED.find((r) => shown.includes(r.value));
  const spokenHit = RETIRED.find((r) => r.words && spoken.includes(r.words));
  check(
    `${scene.id} quotes no retired figure`,
    !hit && !spokenHit,
    hit
      ? `"${hit.value}" - ${hit.why}`
      : spokenHit
        ? `"${spokenHit.words}" - ${spokenHit.why}`
        : '',
  );
}

console.log('');
console.log('THE NARRATION SPELLS ITS NUMBERS OUT');
console.log('-'.repeat(68));

for (const scene of scenes) {
  const digits = (scene.voice ?? '').match(/\d/g);
  check(
    `${scene.id}: the voice-over contains no digits`,
    !digits,
    digits ? 'found: ' + digits.join('') : '',
  );
}

console.log('');
console.log('THE VIDEO HAS A CAPTURE DATE');
console.log('-'.repeat(68));

check(
  'the storyboard records the date the captures were taken',
  Boolean(storyboard.captured),
  'storyboard.captured is missing - the video would carry undated figures',
);
check(
  'the capture date is an ISO date',
  /^\d{4}-\d{2}-\d{2}$/.test(String(storyboard.captured ?? '')),
  String(storyboard.captured),
);
for (const scene of scenes) {
  if (scene.type !== 'terminal') continue;
  check(
    `${scene.id} shows the capture date on screen`,
    (scene.window ?? '').includes(String(storyboard.captured)) ||
      (scene.badge ?? '').includes(String(storyboard.captured)),
    'neither the window title nor the badge carries the date',
  );
}

console.log('');
console.log(
  failures === 0
    ? '  THE VIDEO CANNOT QUOTE A NUMBER THE CAPTURE DOES NOT CONTAIN'
    : `  ${failures} failure(s)`,
);
process.exit(failures === 0 ? 0 : 1);
