/**
 * render.ts — turn a receipt into human-readable proof.
 *  - `renderTerminal` : ANSI terminal output
 *  - `renderMarkdown`  : the shareable artifact (used for GitHub Pages)
 *  - `renderSvgCard`   : the social card (the "trend" engine)
 */

import type { Receipt } from './receipt.js';
import { c, num, usd, ratio, impactText } from './util.js';

const VERDICT_COLOR: Record<string, (s: string) => string> = {
  FAKE_LIQUIDITY: c.red,
  NO_DEPTH: c.red,
  DRAINED: c.red,
  UNBACKED_LIQUIDITY: c.yellow,
  THIN: c.yellow,
  CONSISTENT: c.green,
  NO_ROUTE: c.blue,
  UNKNOWN: c.gray,
};

/** Verdicts that accuse a token of being fake. */
export const ACCUSATORY_VERDICTS = ['FAKE_LIQUIDITY', 'NO_DEPTH', 'DRAINED'];

export function renderTerminal(r: Receipt): string {
  const paint = VERDICT_COLOR[r.verdict] ?? c.gray;
  const L: string[] = [];

  L.push('');
  L.push(c.bold('  LIQPROOF') + c.gray('  ·  on-chain liquidity receipt'));
  L.push(c.gray('  ' + '─'.repeat(64)));
  L.push('');
  L.push(`  ${c.bold(r.mint)}`);
  if (r.symbol) L.push(`  ${c.gray('symbol')} ${r.symbol}`);
  L.push('');
  L.push(`  ${c.bold('VERDICT')}  ${paint(c.bold(r.verdict))}`);
  L.push('');
  L.push(`  ${c.bold(r.headline)}`);
  L.push(`  ${c.gray(r.summary)}`);
  L.push('');
  L.push(c.gray('  ' + '─'.repeat(64)));

  L.push('');
  L.push(`  ${c.bold('CLAIMED')} (aggregators)`);
  L.push(`    liquidity        ${usd(r.claimed.liquidityUsd)}`);
  L.push(`    price            $${num(r.claimed.priceUsd, 8)}`);
  for (const s of r.claimed.sources.slice(0, 3)) {
    L.push(
      `      ${c.gray(s.source.padEnd(15))} ${usd(s.liquidityUsd).padStart(12)}  ${c.gray(s.pool.slice(0, 12) + '…')}`,
    );
  }
  // ── the aggregators disagree ──────────────────────────────────────────────
  //
  // This is the line that turns a measurement into a bug report. On
  // 2026-12-04 GeckoTerminal still listed a Raydium CLMM pool at
  // $1,919,430,000 while DexScreener listed the same pool at $0.19 — for a
  // pool whose entire reserve had been drained in a single transaction
  // eleven hours earlier. Two aggregators, one pool, four orders of
  // magnitude between them. The chain settles it.
  const srcs = r.claimed.sources.filter((s) => s.liquidityUsd > 0);
  if (srcs.length > 1) {
    const hi = [...srcs].sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
    const lo = [...srcs].sort((a, b) => a.liquidityUsd - b.liquidityUsd)[0];
    if (hi.liquidityUsd / Math.max(lo.liquidityUsd, 0.01) > 100) {
      L.push('');
      L.push(
        `    ${c.red(c.bold('aggregators disagree'))} ${c.gray('on the same pool:')}`,
      );
      L.push(
        `      ${c.bold(hi.source.padEnd(15))} ${usd(hi.liquidityUsd).padStart(12)}   ${c.gray('← the number people see')}`,
      );
      L.push(
        `      ${c.gray(lo.source.padEnd(15))} ${usd(lo.liquidityUsd).padStart(12)}   ${c.gray('← the number the chain supports')}`,
      );
    }
  }

  // ── which pool, and whose liquidity is it ─────────────────────────────────
  if (r.audited?.pool) {
    L.push('');
    L.push(
      `  ${c.bold('AUDITED POOL')}  ${c.gray(r.audited.pool)}  ${c.gray(r.audited.dexId ? `(${r.audited.dexId})` : '')}`,
    );
    if (r.audited.counterpartyOnly) {
      L.push(
        `    ${c.yellow('counterparty pool')}  ${c.gray('the audited mint is only the QUOTE token here —')} ${c.gray('this finding is about that pool, not about the mint')}`,
      );
    } else if (r.audited.orientation === 'base') {
      L.push(
        `    ${c.gray(`base-side pool (${r.audited.baseSidePools}/${r.audited.candidatePools} candidate pools) — the mint IS this pool's base token`)}`,
      );
    }
  }

  L.push('');
  L.push(`  ${c.bold('REAL')} (read from the chain)`);
  L.push(`    deposited        ${usd(r.real.depositedUsd)}`);
  L.push(`    tokens held      ${num(r.real.heldTokens, 2)}`);
  L.push(
    `    coverage         ${c.bold(pct(r.real.coverage))} ${c.gray('(deposited / claimed)')}`,
  );
  if (r.real.selfDenominatedPct > 0.5) {
    L.push(
      `    ${c.red('self-denominated')}  ${c.bold(pct(r.real.selfDenominatedPct))} ${c.gray('of the claim is the token itself')}`,
    );
  }
  if (Number.isFinite(r.real.divergenceRatio) && r.real.divergenceRatio > 1.5) {
    L.push(
      `    divergence       ${c.red(c.bold(`${ratio(r.real.divergenceRatio)} overstated`))}`,
    );
  }
  if (r.real.peakDepositedUsd !== undefined) {
    L.push(`    peak ever        ${usd(r.real.peakDepositedUsd)}  ${c.gray(r.real.peakAt ?? '')}`);
  }
  if (r.real.drainAt) {
    L.push(`    ${c.red('drain')}            ${c.gray(r.real.drainAt)}`);
    L.push(`      ${c.gray('tx')} ${r.real.drainSignature}`);
    L.push(`      ${c.gray('delta')} ${usd(r.real.drainDeltaUsd ?? 0)}`);
  }

  L.push('');
  L.push(`  ${c.bold('EXECUTION ORACLE')} (Jupiter live route)`);
  const o = r.oracle;
  if (o.buyQuote) {
    if (o.buyQuote.error) {
      L.push(`    $1 buy           ${c.red('FAILS — ' + o.buyQuote.error.slice(0, 60))}`);
    } else {
      L.push(
        `    $1 buy           ${num(Number(o.buyQuote.outAmount) / 1e6, 4)} tokens  ${c.gray('impact')} ${c.bold(impactText(o.buyQuote.priceImpactPct, 2))}`,
      );
    }
  }
  if (o.executablePriceUsd) {
    L.push(`    executable price $${num(o.executablePriceUsd, 12)}`);
  }
  if (o.priceDivergence && o.priceDivergence > 10) {
    L.push(
      `    ${c.red(c.bold('displayed price is ' + Math.round(o.priceDivergence).toLocaleString('en-US') + '× the executable price'))}`,
    );
  }
  L.push(`    sol→token        ${o.solToTokenRoutable ? c.green('routes') : c.red('no route')}`);
  L.push(`    token→sol        ${o.tokenToSolRoutable ? c.green('routes') : c.red('no route')}`);

  if (r.timeline.points.length) {
    L.push('');
    L.push(c.bold(`  TIMELINE`) + c.gray(`  (${r.timeline.points.length} points, ${r.timeline.scanned} txs scanned)`));
    const pts = r.timeline.points;
    const show = pts.length <= 12 ? pts : [...pts.slice(0, 6), ...pts.slice(-6)];
    for (const p of show) {
      if (show.indexOf(p) === 6) L.push(c.gray('      …'));
      const mark = p.note ? c.red(' ▼') : '  ';
      L.push(
        `    ${c.gray(p.at.replace('T', ' ').replace('Z', ''))}  ${usd(p.depositedUsd).padStart(11)}  ${c.gray(p.signature.slice(0, 10) + '…')}${mark}`,
      );
    }
  }

  L.push('');
  L.push(c.gray('  ' + '─'.repeat(64)));

  // ── identity ─────────────────────────────────────────────────────────────
  // The receipt does not just say "this liquidity is fake". It says WHICH
  // token it thinks this is, and — when the answer is "an impostor" — which
  // real token it is standing in for, with a link the reader can open.
  const id = r.identity;
  L.push('');
  L.push(c.bold('  IDENTITY') + c.gray("  (read from the mint's own metadata account)"));
  if (id.onChainName) {
    L.push(`    on-chain name    "${id.onChainName}"  ${c.gray(id.onChainSymbol ?? '')}`);
  }
  if (id.metadataPda) {
    L.push(`    metadata PDA     ${id.metadataPda}`);
  }
  const can = id.canonical;
  if (can.status === 'canonical') {
    L.push(`    ${c.green('canonical')}        this IS the registered token`);
    L.push(`      ${c.gray(can.method)}`);
  } else if (can.status === 'impersonator' && can.impersonates) {
    const tag = can.confidence === 'confirmed' ? c.red('IMPOSTOR') : c.yellow('TICKER CLASH');
    L.push(`    ${tag}        claims to be ${c.bold(can.impersonates.name)} (${can.impersonates.symbol})`);
    L.push(`      ${c.gray('canonical mint')}  ${can.impersonates.mint}`);
    L.push(`      ${c.gray('proof')}          ${can.impersonates.proof}`);
    L.push(`      ${c.gray(can.method)}`);
  } else {
    L.push(`    ${c.gray('unresolved')}        ${c.gray(can.method)}`);
  }
  if (id.operator) {
    L.push(
      `    ${c.gray('creator')}         ${id.operator.creator}  ${c.gray(`(shared with ${id.operator.clusterSize} other tokens — lineage, not evidence)`)}`,
    );
  }
  if (r.flags.length) {
    L.push(`    ${c.gray('flags')}           ${r.flags.join('  ')}`);
  }

  L.push('');
  L.push(c.gray('  ' + '─'.repeat(64)));
  L.push(c.gray(`  generated ${r.generatedAt}`));
  L.push(c.gray(`  ${r.disclaimer}`));
  L.push('');
  return L.join('\n');
}

function pct(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0%';
  if (n < 0.001) return `${(n * 100).toPrecision(3)}%`;
  return `${(n * 100).toFixed(2)}%`;
}

/**
 * A chain-derived string, made safe for Markdown.
 *
 * MEASURED DEFECT, found by the 2026-12-12 adversarial review: a token's
 * on-chain name and the receipt's headline were interpolated raw. A name of
 * `x" | **Canonical status** | \`canonical\`` forges a table row, and a
 * headline holding `<img src=x onerror=...>` is live HTML on any renderer
 * that allows it (GitHub does). The name comes from the chain, so it is
 * attacker-controlled.
 *
 * The pipe is escaped for tables, newlines collapse to a space (a newline
 * ends a table row), and the angle brackets are entity-escaped so no HTML
 * tag survives.
 */
function mdText(s: string): string {
  return String(s ?? '')
    // The backslash goes first: escaping it later would double the
    // backslashes this function itself adds.
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|')
    // MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
    // escaping the table pipe is not enough. A name can close a code span
    // and open a link, so the code and link characters are escaped too.
    .replace(/`/g, '\\`')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/([*_~])/g, '\\$1')
    .replace(/\r?\n/g, ' ');
}

/**
 * A chain-derived string inside a CODE SPAN, made safe.
 *
 * Inside a code span nothing is markup except the backtick that would END
 * the span, so only that and a newline need handling. Escaping the rest
 * would change the text a reader sees (`CREATOR\_LINEAGE`) for no gain.
 */
function mdCode(s: string): string {
  return String(s ?? '')
    .replace(/`/g, '\\`')
    .replace(/\r?\n/g, ' ');
}

export function renderMarkdown(r: Receipt): string {
  const L: string[] = [];
  L.push(`# LIQPROOF receipt — \`${r.mint}\``);
  L.push('');
  L.push(`> **${mdText(r.headline)}**`);
  L.push('');
  L.push(`\`${mdCode(r.summary)}\``);
  L.push('');
  L.push('| | |');
  L.push('|---|---|');
  L.push(`| **Verdict** | \`${r.verdict}\` |`);
  L.push(`| **Claimed liquidity** | ${usd(r.claimed.liquidityUsd)} |`);
  L.push(`| **Actually deposited** | ${usd(r.real.depositedUsd)} |`);
  L.push(`| **Coverage** | ${pct(r.real.coverage)} |`);
  if (r.real.selfDenominatedPct > 0.5) {
    L.push(
      `| **Self-denominated** | ${pct(r.real.selfDenominatedPct)} of the claim is the token itself |`,
    );
  }
  if (Number.isFinite(r.real.divergenceRatio) && r.real.divergenceRatio > 1.5) {
    L.push(`| **Overstatement** | ${ratio(r.real.divergenceRatio)} |`);
  }
  if (r.audited?.pool) {
    L.push(
      `| **Audited pool** | [\`${r.audited.pool}\`](https://solscan.io/account/${r.audited.pool})${r.audited.dexId ? ` — ${r.audited.dexId}` : ''} |`,
    );
    if (r.audited.counterpartyOnly) {
      L.push(
        `| **Pool orientation** | ⚠️ counterparty pool — the audited mint is only the QUOTE token, so this is a finding about the pool, not an accusation against the mint |`,
      );
    }
  }
  if (r.claimed.sources.length) {
    L.push('');
    L.push('| Claim source | Says |');
    L.push('|---|---|');
    for (const s of r.claimed.sources) {
      L.push(`| ${s.source} | ${usd(s.liquidityUsd)} |`);
    }
  }
  if (r.real.peakDepositedUsd !== undefined) {
    L.push(`| **Peak ever deposited** | ${usd(r.real.peakDepositedUsd)} (${r.real.peakAt ?? 'n/a'}) |`);
  }
  if (r.real.drainAt) {
    L.push(`| **Drain event** | ${r.real.drainAt} |`);
    L.push(`| **Drain tx** | [\`${r.real.drainSignature}\`](https://solscan.io/tx/${r.real.drainSignature}) |`);
  }
  if (r.oracle.priceDivergence && r.oracle.priceDivergence > 10) {
    L.push(
      `| **Displayed vs executable price** | ${Math.round(r.oracle.priceDivergence).toLocaleString('en-US')}× |`,
    );
  }
  L.push('');

  // ── identity ─────────────────────────────────────────────────────────────
  const id = r.identity;
  L.push('## Identity');
  L.push('');
  L.push('| | |');
  L.push('|---|---|');
  if (id.onChainName) {
    L.push(`| **On-chain name** | "${mdText(id.onChainName)}" / ${id.onChainSymbol ? mdText(id.onChainSymbol) : '—'} |`);
  }
  if (id.metadataPda) {
    L.push(
      `| **Metadata account** | [\`${id.metadataPda}\`](https://solscan.io/account/${id.metadataPda}) |`,
    );
  }
  L.push(`| **Canonical status** | \`${id.canonical.status}\` |`);
  L.push(`| **How we resolved it** | ${mdText(id.canonical.method)} |`);
  if (id.canonical.impersonates) {
    const im = id.canonical.impersonates;
    L.push(
      `| **Claims to be** | ${mdText(im.name)} (${mdText(im.symbol)}) — canonical mint [\`${im.mint}\`](https://solscan.io/account/${im.mint}) |`,
    );
    L.push(`| **Proof** | [${mdText(im.proofLabel)}](${im.proof}) — source: \`${im.source}\` |`);
    L.push(`| **Confidence** | \`${id.canonical.confidence}\` |`);
  }
  if (id.operator) {
    L.push(
      `| **Metadata creator** | [\`${id.operator.creator}\`](https://solscan.io/account/${id.operator.creator}) — shared with ${id.operator.clusterSize} other tokens (a lineage, not evidence of wrongdoing) |`,
    );
  }
  if (r.flags.length) {
    L.push(`| **Flags** | ${r.flags.map((f) => `\`${f}\``).join(' ')} |`);
  }
  L.push('');

  L.push('## On-chain evidence');
  L.push('');
  L.push('| Pool | Vault | Side | Balance |');
  L.push('|---|---|---|---|');
  for (const p of r.pools) {
    for (const v of p.vaults) {
      L.push(
        `| [\`${p.pool.slice(0, 10)}…\`](https://solscan.io/account/${p.pool}) | [\`${v.address.slice(0, 10)}…\`](https://solscan.io/account/${v.address}) | ${v.side} | ${num(v.uiAmount, 6)} |`,
      );
    }
  }
  L.push('');

  if (r.timeline.points.length) {
    L.push('## Liquidity timeline');
    L.push('');
    L.push('| When | Slot | Deposited | Δ | Transaction |');
    L.push('|---|---|---|---|---|');
    const pts = r.timeline.points;
    const show = pts.length <= 30 ? pts : [...pts.slice(0, 15), ...pts.slice(-15)];
    for (const p of show) {
      L.push(
        `| ${p.at} | ${p.slot} | ${usd(p.depositedUsd)} | ${usd(p.deltaUsd)} | [\`${p.signature.slice(0, 10)}…\`](https://solscan.io/tx/${p.signature}) |`,
      );
    }
    L.push('');
  }

  L.push('## Methodology');
  L.push('');
  for (const m of r.methodology) L.push(`- ${m}`);
  L.push('');
  L.push('---');
  L.push('');
  L.push(`_${r.disclaimer}_`);
  L.push('');
  L.push('Generated by [LIQPROOF](https://github.com/aihbusiness77-pixel/liqproof) — read-only, $0 infrastructure.');
  L.push('');
  return L.join('\n');
}

/** Social card: the artifact that travels. */
export function renderSvgCard(r: Receipt): string {
  const W = 1200;
  const H = 630;
  const bad = ACCUSATORY_VERDICTS.includes(r.verdict);
  const accent = bad
    ? '#ff3b5c'
    : r.verdict === 'THIN' || r.verdict === 'UNBACKED_LIQUIDITY'
      ? '#ffb020'
      : r.verdict === 'NO_ROUTE'
        ? '#38bdf8'
        : '#22c55e';
  const bg = '#0a0a0f';
  const fg = '#f4f4f6';
  const dim = '#8b8b9a';

  // MEASURED DEFECT, found by the 2026-12-12 adversarial review: this used
  // to replace each character with ITSELF, so a token whose on-chain symbol
  // was `</text><script>...` produced a live script in the saved SVG. The
  // symbol comes from the chain, so it is attacker-controlled.
  const esc = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const claimed = usd(r.claimed.liquidityUsd);
  const deposited = usd(r.real.depositedUsd);
  const div = Number.isFinite(r.real.divergenceRatio)
    ? ratio(r.real.divergenceRatio)
    : 'n/a';

  // the three big numbers share the width, so each one is sized to fit
  const big = 48;
  const small = 34;
  const divSize = div.length > 9 ? small : big;
  const divSuffix = div.length > 9 ? ' overstated' : ' overstated';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${bg}"/>
  <rect x="0" y="0" width="${W}" height="8" fill="${accent}"/>
  <text x="64" y="86" font-family="ui-monospace,Menlo,monospace" font-size="26" fill="${dim}" letter-spacing="4">LIQPROOF · ON-CHAIN RECEIPT</text>
  <text x="64" y="150" font-family="ui-monospace,Menlo,monospace" font-size="42" font-weight="700" fill="${accent}">${esc(r.verdict)}</text>
  <text x="64" y="222" font-family="system-ui,sans-serif" font-size="40" font-weight="700" fill="${fg}">${esc(r.symbol ?? r.mint.slice(0, 16))}</text>
  <text x="64" y="264" font-family="ui-monospace,Menlo,monospace" font-size="20" fill="${dim}">${esc(r.mint)}</text>

  <line x1="64" y1="300" x2="1136" y2="300" stroke="#22222c" stroke-width="2"/>

  <text x="64" y="352" font-family="ui-monospace,Menlo,monospace" font-size="19" fill="${dim}">CLAIMED LIQUIDITY</text>
  <text x="64" y="404" font-family="ui-monospace,Menlo,monospace" font-size="${big}" font-weight="700" fill="${fg}">${esc(claimed)}</text>

  <text x="440" y="352" font-family="ui-monospace,Menlo,monospace" font-size="19" fill="${dim}">ACTUALLY DEPOSITED</text>
  <text x="440" y="404" font-family="ui-monospace,Menlo,monospace" font-size="${big}" font-weight="700" fill="${accent}">${esc(deposited)}</text>

  <text x="880" y="352" font-family="ui-monospace,Menlo,monospace" font-size="19" fill="${dim}">DIVERGENCE</text>
  <text x="880" y="404" font-family="ui-monospace,Menlo,monospace" font-size="${divSize}" font-weight="700" fill="${accent}">${esc(div)}</text>
  <text x="880" y="436" font-family="ui-monospace,Menlo,monospace" font-size="19" fill="${dim}">${esc(divSuffix)}</text>

  <line x1="64" y1="468" x2="1136" y2="468" stroke="#22222c" stroke-width="2"/>
  <text x="64" y="510" font-family="system-ui,sans-serif" font-size="24" fill="${fg}">${esc(r.headline.slice(0, 74))}</text>
  <text x="64" y="546" font-family="system-ui,sans-serif" font-size="24" fill="${fg}">${esc(r.headline.slice(74, 148))}</text>
  <text x="64" y="596" font-family="ui-monospace,Menlo,monospace" font-size="18" fill="${dim}">read-only · no paid API · reproducible on mainnet · ${esc(r.generatedAt.slice(0, 10))}</text>
</svg>`;
}
