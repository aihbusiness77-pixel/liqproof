// claim-label.mjs - one formatter for the claim figure in a harness label.
//
// WHY
//
// The falsifiability harness labels each case with the claim it measured -
// "fake \"BCH \" ($1.91B drained)". Those labels were typed by hand, and a
// typed label is a figure with no source: the harness re-measured the pool
// and the number moved, but the label kept the old one.
//
// The result was a document that contradicted itself in the same table: the
// row said `$1,755,811,751` and the label in the same row said `$1.91B`.
// Three labels were stale at once.
//
// So the figure in a label is now DERIVED from the measurement it describes,
// and `scripts/test-readme-harness-table.mjs` re-checks every label against
// its own row. A label can no longer disagree with the number beside it.
//
// The same rule is stated in both directions: the formatter produces the
// label, and the checker reads it back. They share this module, so they
// cannot disagree about what the format is.

// ── the formatter ────────────────────────────────────────────────────────────

/**
 * A claim figure at three significant figures.
 *
 * Three significant figures is the precision a label can carry without
 * pretending to be a measurement: `$136M`, `$49.6M`, `$1.76B`. The exact
 * figure lives in the row's `measured.claimedUsd`; the label is a handle
 * for the reader.
 */
export function claimLabel(claimedUsd) {
  const v = Number(claimedUsd);
  if (!Number.isFinite(v)) return '$?';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}$${Number((a / 1e9).toPrecision(3))}B`;
  if (a >= 1e6) return `${sign}$${Number((a / 1e6).toPrecision(3))}M`;
  if (a >= 1e3) return `${sign}$${Number((a / 1e3).toPrecision(3))}K`;
  return `${sign}$${Number(a.toPrecision(3))}`;
}

/**
 * The full label for a case whose claim figure is derived.
 *
 * `base` is the case's name, `suffix` says what the figure is ("claim",
 * "drained"), and the figure itself comes from the measurement.
 */
export function derivedLabel(base, suffix, claimedUsd) {
  return `${base} (${claimLabel(claimedUsd)} ${suffix})`;
}

// ── the checker ──────────────────────────────────────────────────────────────

const SCALE = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/**
 * Every money figure in a label, with the scale it was written in.
 *
 * @returns {Array<{value: number, decimals: number, scale: number, text: string}>}
 */
export function labelFigures(label) {
  const out = [];
  const re = /\$([0-9][0-9,]*(?:\.[0-9]+)?)([KMBT]?)/g;
  let m;
  while ((m = re.exec(String(label ?? ''))) !== null) {
    const text = m[1];
    const suffix = m[2];
    const scale = SCALE[suffix] ?? 1;
    const decimals = text.includes('.') ? text.split('.')[1].length : 0;
    out.push({
      value: Number(text.replace(/,/g, '')) * scale,
      decimals,
      scale,
      text: `${text}${suffix}`,
    });
  }
  return out;
}

/**
 * Does every money figure in a label round to the claim it describes?
 *
 * The tolerance is the rounding error the displayed precision implies: a
 * label that says `$136M` is allowed to be off by up to half a million,
 * because that is what "$136M" means. A label that says `$48.9M` is only
 * allowed to be off by fifty thousand.
 *
 * A label with no money figure in it (the clean cases: "JUP (bluechip)")
 * trivially matches.
 */
export function claimFigureMatches(label, claimedUsd) {
  const claimed = Number(claimedUsd);
  if (!Number.isFinite(claimed)) return false;
  const figures = labelFigures(label);
  if (!figures.length) return true;
  for (const f of figures) {
    // The displayed number has `decimals` places in units of `scale`, so the
    // rounding unit is `scale * 10^-decimals` and the tolerance is half of it.
    const tolerance = Math.max(1, 0.5 * f.scale * 10 ** -f.decimals);
    if (Math.abs(f.value - claimed) > tolerance) return false;
  }
  return true;
}
