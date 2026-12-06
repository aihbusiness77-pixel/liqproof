// LIQPROOF hackathon screenshots.
//
// Every screenshot is a real render of a real artefact: the offline
// dashboard and the receipt cards, produced by headless Chrome from the
// files in out/, plus the terminal output captured from a live run.
//
//   node demo/screenshots.mjs
//
// Output: docs/screenshots/*.png
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'out');
const DEST = join(ROOT, 'docs', 'screenshots');

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

function findChrome() {
  for (const c of CHROME_CANDIDATES) if (existsSync(c)) return c;
  const found = spawnSync('where', ['chrome.exe'], { encoding: 'utf8' });
  if (found.status === 0) return found.stdout.split(/\r?\n/)[0].trim();
  throw new Error('no Chrome or Edge found');
}

const chrome = findChrome();
mkdirSync(DEST, { recursive: true });

/** the pages worth showing */
const SHOTS = [
  { file: 'index.html', name: '01-dashboard.png', width: 1600, height: 1500 },
  {
    file: 'ENGkoidj2jNs73A7GZuseVmnkRg6EVF9tDtViwPz8o85.svg',
    name: '02-receipt-drained.png',
    width: 1200,
    height: 630,
  },
  {
    file: 'BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp.svg',
    name: '03-receipt-impersonator.png',
    width: 1200,
    height: 630,
  },
  {
    file: '6eftxVbSAunVEoxUWdGhPdxg5UdsJ8Wkwy5w5YFuxouw.svg',
    name: '04-receipt-canonical.png',
    width: 1200,
    height: 630,
  },
];

for (const shot of SHOTS) {
  const src = join(OUT, shot.file);
  if (!existsSync(src)) {
    console.log(`  skip   ${shot.file} (not in out/)`);
    continue;
  }
  const dest = join(DEST, shot.name);
  const url = 'file:///' + src.replace(/\\/g, '/');
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--no-sandbox',
    '--default-background-color=0a0a0fff',
    '--window-size=' + shot.width + ',' + shot.height,
    `--screenshot=${dest}`,
    url,
  ];
  const res = spawnSync(chrome, args, { encoding: 'utf8' });
  if (res.status !== 0 || !existsSync(dest)) {
    console.error(`  FAIL   ${shot.name}: ${res.stderr?.slice(0, 400) ?? 'unknown'}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`  wrote  ${shot.name}`);
}

console.log(`\n  ${readdirSync(DEST).length} screenshots in docs/screenshots/`);
