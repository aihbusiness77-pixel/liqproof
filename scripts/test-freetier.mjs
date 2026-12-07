// test-freetier.mjs — the free-tier accounting, tested.
//
// WHY THIS EXISTS
//
// The daily allowance is policy, not plumbing. Two things about it are
// load-bearing for a reader who never pays:
//
//   1. The unit is a RECEIPT, not a request. Asking for the same mint
//      again returns the same receipt from the cache, so it must not
//      consume another unit of the allowance.
//
//   2. A failure in OUR bookkeeping must never fail the READER's request.
//      A counter we cannot read, or cannot write, has to degrade into a
//      slightly generous allowance - never into an error.
//
// Both properties are easy to break by accident and impossible to notice
// by reading the code, so they are pinned here.
//
// The test is pure and offline: it touches no network, no disk and no
// account. It runs in CI.

import {
  decodeAllowance,
  encodeAllowance,
  FreeTier,
  MemoryUsageStore,
} from '../dist/x402.js';

const failures = [];

function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

// ── the encoding ─────────────────────────────────────────────────────────────

console.log('\nALLOWANCE ENCODING');
console.log('─'.repeat(64));

{
  const empty = decodeAllowance(undefined);
  check('an absent counter is an empty allowance', empty.used === 0 && empty.resources.length === 0);

  const emptyString = decodeAllowance('');
  check('an empty counter is an empty allowance', emptyString.used === 0);

  const round = decodeAllowance(encodeAllowance(7, ['mintA', 'mintB']));
  check(
    'a counter round-trips',
    round.used === 7 && round.resources.length === 2 && round.resources[0] === 'mintA',
    JSON.stringify(round),
  );

  // A value written by the previous version of the server was a bare
  // number. It must still be read as a count, not as a corrupt value.
  const legacy = decodeAllowance('25');
  check(
    'a legacy bare-number counter is still read as a count',
    legacy.used === 25 && legacy.resources.length === 0,
    JSON.stringify(legacy),
  );

  const junk = decodeAllowance('{not json at all');
  check('a corrupt counter reads as empty, not as an error', junk.used === 0 && junk.resources.length === 0);

  const negative = decodeAllowance(encodeAllowance(-3, []));
  check('a negative count is clamped to zero', negative.used === 0);
}

// ── the accounting ───────────────────────────────────────────────────────────

console.log('\nFREE TIER ACCOUNTING');
console.log('─'.repeat(64));

{
  const store = new MemoryUsageStore();
  const tier = new FreeTier(store, 3, () => Date.UTC(2026, 11, 7, 12, 0, 0));

  const first = await tier.consume('client-a', 'mintA');
  check(
    'the first receipt is charged',
    first.allowed && first.charged && first.used === 1 && first.repeat === false,
    JSON.stringify(first),
  );

  const repeat = await tier.consume('client-a', 'mintA');
  check(
    'the same receipt again is NOT charged',
    repeat.allowed && !repeat.charged && repeat.repeat === true && repeat.used === 1,
    JSON.stringify(repeat),
  );

  const second = await tier.consume('client-a', 'mintB');
  check(
    'a different receipt IS charged',
    second.allowed && second.charged && second.used === 2,
    JSON.stringify(second),
  );

  const third = await tier.consume('client-a', 'mintC');
  check('the third receipt fits the allowance of three', third.allowed && third.used === 3);

  const fourth = await tier.consume('client-a', 'mintD');
  check(
    'the fourth receipt is refused',
    !fourth.allowed && fourth.used === 3 && !fourth.charged,
    JSON.stringify(fourth),
  );

  const repeatWhenFull = await tier.consume('client-a', 'mintA');
  check(
    'a receipt already covered is still served when the allowance is full',
    repeatWhenFull.allowed && repeatWhenFull.repeat === true,
    JSON.stringify(repeatWhenFull),
  );

  const other = await tier.consume('client-b', 'mintA');
  check(
    'a different client has its own allowance',
    other.allowed && other.used === 1,
    JSON.stringify(other),
  );
}

// ── refunds ──────────────────────────────────────────────────────────────────

console.log('\nREFUNDS');
console.log('─'.repeat(64));

{
  const store = new MemoryUsageStore();
  const tier = new FreeTier(store, 2, () => Date.UTC(2026, 11, 7, 12, 0, 0));

  const charged = await tier.consume('client-c', 'mintX');
  check('the receipt was charged', charged.charged);

  await tier.refund('client-c', charged);
  const afterRefund = await tier.peek('client-c');
  check(
    'a refunded receipt goes back into the allowance',
    afterRefund.used === 0 && afterRefund.allowed === true,
    JSON.stringify(afterRefund),
  );

  const again = await tier.consume('client-c', 'mintX');
  check('the refunded receipt can be charged again', again.charged && again.used === 1);

  const repeat = await tier.consume('client-c', 'mintX');
  check('the repeat was not charged', !repeat.charged && repeat.repeat === true);

  // A repeat was never charged, so refunding it must not take away a
  // receipt the client already has.
  await tier.refund('client-c', repeat);
  const afterRepeatRefund = await tier.peek('client-c');
  check(
    'refunding a repeat does not remove a receipt the client already had',
    afterRepeatRefund.used === 1,
    JSON.stringify(afterRepeatRefund),
  );
}

// ── fail-open ────────────────────────────────────────────────────────────────

console.log('\nFAIL-OPEN BEHAVIOUR');
console.log('─'.repeat(64));

{
  // A store that fails every operation, like a KV namespace whose daily
  // quota is exhausted.
  const broken = {
    async get() {
      throw new Error('KV get() limit exceeded for the day.');
    },
    async set() {
      throw new Error('KV put() limit exceeded for the day.');
    },
  };
  const tier = new FreeTier(broken, 1, () => Date.UTC(2026, 11, 7, 12, 0, 0));

  const first = await tier.consume('client-d', 'mintA');
  check(
    'a broken counter does not fail the request',
    first.allowed === true,
    JSON.stringify(first),
  );

  const second = await tier.consume('client-d', 'mintB');
  check(
    'a broken counter stays fail-open for the next request too',
    second.allowed === true,
    JSON.stringify(second),
  );
}

// ── the day rolls over ───────────────────────────────────────────────────────

console.log('\nDAY ROLLOVER');
console.log('─'.repeat(64));

{
  const store = new MemoryUsageStore();
  let clock = Date.UTC(2026, 11, 7, 23, 59, 59);
  const tier = new FreeTier(store, 1, () => clock);

  const before = await tier.consume('client-e', 'mintA');
  check('the first day allows one receipt', before.allowed);

  clock = Date.UTC(2026, 11, 8, 0, 0, 1);
  const after = await tier.consume('client-e', 'mintB');
  check(
    'the next UTC day starts a new allowance',
    after.allowed && after.used === 1 && after.day === '2026-12-08',
    JSON.stringify(after),
  );
}

console.log('');
if (failures.length) {
  console.log(`${failures.length} FAILURE(S)`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log('all free-tier checks pass');
