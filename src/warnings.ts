/**
 * warnings.ts - one Node warning, muted, with the reason written down.
 *
 * Node prints this the first time `node:sqlite` is loaded:
 *
 *   ExperimentalWarning: SQLite is an experimental feature and might
 *   change at any time
 *
 * LIQPROOF uses node:sqlite for the local hunting pool because it is the
 * only database built into Node itself: no native module, no install step,
 * no service, no cost, no key. The warning is accurate about the API
 * surface, but it is noise for a user who cannot act on it - and the first
 * thing a judge sees when running `npx liqproof verify` should be the
 * assertions, not a Node notice about the local cache.
 *
 * HOW IT IS MUTED, and why this file has to exist at all:
 *
 *   Overriding `process.emitWarning` does not work here. A builtin module
 *   is linked BEFORE any module body runs, so the notice is already queued
 *   by the time this code executes. Node delivers warnings on the next
 *   tick, though, so the `warning` event is still ahead of us. This file
 *   therefore takes over the event: it removes the listeners Node
 *   installed, keeps them, and re-emits every warning except the SQLite
 *   one. Nothing else is ever swallowed.
 *
 *   This file must be imported BEFORE anything that imports `node:sqlite`.
 *   In ES modules the import declarations are evaluated in source order,
 *   so `import './warnings.js'` has to be the first import of the entry
 *   point.
 */

/** The handlers Node installed for the `warning` event, kept intact. */
const inherited = process.listeners('warning') as ((warning: Error) => void)[];

process.removeAllListeners('warning');

process.on('warning', (warning: Error) => {
  if (/SQLite is an experimental feature/i.test(warning.message)) return;
  for (const listener of inherited) listener.call(process, warning);
});
