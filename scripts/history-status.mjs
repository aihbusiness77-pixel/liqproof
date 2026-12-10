// LIQPROOF - the history status of a published curve.
//
// WHY THIS IS A SEPARATE FILE
//
// `scripts/build-timelines.mjs` writes `data/timelines.json` and the test
// `scripts/test-history-status.mjs` checks it. If the rule lived only in
// the builder, the test would have to re-implement it, and the two would
// drift - which is the exact failure mode this project keeps hitting. So
// the rule lives here, and both sides import it.
//
// THE MEASURED GAP
//
// Fifteen of the nineteen published receipts carried no `historyStatus` at
// all. They were published before the history-corroboration fix landed, so
// the field did not exist yet - but the receipts were still being served,
// and the hosted `liquidity_timeline` tool reports this field. A reader
// asking "did you read this pool's history?" got no answer for fifteen of
// the nineteen curves in the file.
//
// The fix is NOT to re-measure those fifteen pools. A re-measurement would
// move the published numbers six days before the deadline, and it would
// answer a question the receipt can already answer.
//
// THE RULE
//
// In `src/curve.ts` EVERY path that returns signatures sets
// `historyStatus = 'read'`. The other three states are only reachable when
// NO signature was obtained at all. So a receipt that shows signatures were
// obtained has, by the engine's own definition, a history that was read:
//
//   totalSignatures > 0   the provider served signatures
//   points.length > 0     balance events were reconstructed from signatures
//   scanned > 0           transactions were scanned
//
// If the receipt carries an explicit status, that status wins - it is more
// specific than 'read' in the empty cases.
//
// If none of the three hold and there is no explicit status, then NOTHING
// is derivable: 'unavailable' would be a specific claim about the
// providers that this receipt does not support, and the other three states
// are equally unsupported. The honest answer is to say nothing.

/** Every status the engine can produce. */
export const HISTORY_STATUSES = ['read', 'empty-corroborated', 'empty-uncorroborated', 'unavailable'];

/**
 * Derive the history status of a timeline from the receipt's own evidence.
 *
 * Returns the status and where it came from:
 *   'receipt'  the receipt carried the status itself
 *   'derived'  the status follows from the receipt's evidence
 *   'unknown'  nothing is derivable, so nothing is claimed
 */
export function deriveHistoryStatus(timeline) {
  const t = timeline ?? {};
  const explicit = t.historyStatus;
  if (typeof explicit === 'string' && explicit.length > 0) return { status: explicit, source: 'receipt' };

  const points = Array.isArray(t.points) ? t.points.length : 0;
  const signatures = Number(t.totalSignatures ?? 0);
  const scanned = Number(t.scanned ?? 0);
  if (signatures > 0 || points > 0 || scanned > 0) return { status: 'read', source: 'derived' };

  return { status: undefined, source: 'unknown' };
}

/**
 * Is a status CONSISTENT with the evidence beside it?
 *
 * This is the invariant that makes the derivation safe to trust, and it is
 * what the mutation proof attacks.
 *
 *   'read'   must have SOME evidence that the history was obtained
 *   'empty-*' must have NO evidence of any history at all
 *   'unavailable' must have no signatures and nothing scanned
 */
export function statusIsConsistent(status, timeline) {
  const t = timeline ?? {};
  const points = Array.isArray(t.points) ? t.points.length : 0;
  const signatures = Number(t.totalSignatures ?? 0);
  const scanned = Number(t.scanned ?? 0);
  const anyEvidence = points > 0 || signatures > 0 || scanned > 0;

  if (status === 'read') return anyEvidence;
  if (status === 'empty-corroborated' || status === 'empty-uncorroborated') {
    return points === 0 && signatures === 0 && scanned === 0;
  }
  if (status === 'unavailable') return signatures === 0 && scanned === 0;
  return false;
}

/** A human-readable reason, for the failure output. */
export function consistencyProblem(status, timeline) {
  const t = timeline ?? {};
  const points = Array.isArray(t.points) ? t.points.length : 0;
  const signatures = Number(t.totalSignatures ?? 0);
  const scanned = Number(t.scanned ?? 0);
  if (status === 'read' && points === 0 && signatures === 0 && scanned === 0) {
    return 'the status says the history was read, but the curve carries no points, no signatures and nothing scanned';
  }
  if ((status === 'empty-corroborated' || status === 'empty-uncorroborated') && (points > 0 || signatures > 0 || scanned > 0)) {
    return `the status says the history is empty, but the curve carries ${points} point(s), ${signatures} signature(s) and ${scanned} scanned`;
  }
  if (status === 'unavailable' && (signatures > 0 || scanned > 0)) {
    return `the status says nobody answered, but the curve carries ${signatures} signature(s) and ${scanned} scanned`;
  }
  if (!HISTORY_STATUSES.includes(status)) return `"${status}" is not a status the engine can produce`;
  return '';
}
