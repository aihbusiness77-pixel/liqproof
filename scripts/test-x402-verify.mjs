// test-x402-verify.mjs - the facilitator's answer is checked, not trusted.
//
// WHY
//
// `verifyPayment` used to take the facilitator's `isValid` as the whole
// answer, and when the answer had no amount it FILLED IN the required one -
// an unverified number that looked verified. MEASURED DEFECT, found by the
// 2026-12-12 adversarial review.
//
// The requirement is $0.25 of USDC to a known address, and a facilitator is a
// third party: a buggy or hostile one must not be able to say "valid" for a
// payment that is too small, in the wrong token, or to the wrong address.
//
//   node scripts/test-x402-verify.mjs
//
// Read-only, offline, no network (the fetch is a stub).

import { verifyPayment } from '../dist/x402.js';

const failures = [];
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures.push(`${name}${detail ? ' - ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PAY_TO = '8oApra2ycYtmuC9DDhwX3YFti5GY21H8GndF2FnRgHhe';
const requirement = {
  scheme: 'exact',
  network: 'solana:mainnet',
  asset: USDC,
  amount: '250000',
  payTo: PAY_TO,
  maxTimeoutSeconds: 60,
  description: 'one receipt',
};

/** A stub facilitator that returns `answer` as JSON. */
function stub(answer) {
  return async () =>
    new Response(JSON.stringify(answer), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
}

const payload = { x402Version: 2 };

console.log('');
console.log('A FACILITATOR ANSWER IS CHECKED, NOT TRUSTED');
console.log('-'.repeat(68));

try {
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: true, amount: '250000' }),
    });
    check('an exact payment is accepted', r.ok === true, JSON.stringify(r));
  }
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: true, amount: '1' }),
    });
    check('an UNDERPAID payment is rejected', r.ok === false, JSON.stringify(r));
    check('and the reason says the amount is below the price', /below the required/.test(r.reason ?? ''), r.reason);
  }
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: true }),
    });
    check('a valid answer with NO amount is accepted', r.ok === true, JSON.stringify(r));
    check('and the amount is NOT invented', r.amount === null, String(r.amount));
  }
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: true, amount: '250000', payTo: '11111111111111111111111111111111' }),
    });
    check('a payment to the WRONG address is rejected', r.ok === false, JSON.stringify(r));
  }
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: true, amount: '250000', asset: 'So11111111111111111111111111111111111111112' }),
    });
    check('a payment in the WRONG token is rejected', r.ok === false, JSON.stringify(r));
  }
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({ isValid: false, invalidReason: 'bad signature' }),
    });
    check('an invalid payment is rejected with its reason', r.ok === false && r.reason === 'bad signature', JSON.stringify(r));
  }

  // ── the local finding outranks the facilitator's words ─────────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: a
  // facilitator that answered `{isValid: true, message: "Payment verified"}`
  // while its payee was not ours had its message shown to the client as the
  // reason the payment was refused. The client was told its payment was
  // good, and the actual problem was lost.
  {
    const r = await verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: stub({
        isValid: true,
        amount: '250000',
        payTo: '11111111111111111111111111111111',
        message: 'Payment verified',
      }),
    });
    check('a payment to the wrong address is still rejected', r.ok === false, JSON.stringify(r));
    check(
      'and the reason is THIS server\'s own finding',
      /not the required/.test(r.reason ?? ''),
      String(r.reason),
    );
    check(
      'and the facilitator\'s "verified" message is NOT shown as the reason',
      !/verified/i.test(r.message ?? ''),
      String(r.message),
    );
  }

  // ── the caller's deadline cancels the facilitator request ──────────────────
  //
  // MEASURED DEFECT, found by the second 2026-12-12 adversarial review: the
  // deadline rejected the outer promise while the fetch it was waiting for
  // kept running - the socket stayed open and the facilitator kept working
  // for a client that was no longer there.
  {
    let sawAbort = false;
    const controller = new AbortController();
    const hanging = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          sawAbort = true;
          reject(new Error('aborted'));
        });
      });
    const pending = verifyPayment(payload, {
      requirement,
      facilitators: ['http://127.0.0.1:1'],
      fetchImpl: hanging,
      signal: controller.signal,
    });
    controller.abort();
    const r = await pending;
    check('an aborted verification ends', r.ok === false, JSON.stringify(r));
    check('and the facilitator request was cancelled', sawAbort === true);
    check(
      'and the answer says the verification was cancelled',
      /cancel/i.test(r.reason ?? ''),
      String(r.reason),
    );
  }
} catch (e) {
  failures.push(`unexpected throw: ${e.stack}`);
}

console.log('');
if (failures.length) {
  console.log(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');
