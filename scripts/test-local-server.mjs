// test-local-server.mjs - the local server knows WHO is calling, and it
// remembers what was paid.
//
// WHY
//
// `liqproof serve` runs the Worker's own handler on this machine. The glue
// between Node's `http` module and the Web handler is small, but two
// decisions live in it, and BOTH were wrong once:
//
//   • the caller's identity was the `User-Agent` header - which the caller
//     writes. Changing one header bought a fresh daily allowance.
//
//     MEASURED DEFECT, found by the second 2026-12-12 adversarial review.
//
//   • the spent-payment record lived in the free tier's usage store, which
//     swallows every write failure on purpose. A read-only disk therefore
//     made every replay free.
//
//     MEASURED DEFECT, found by the second 2026-12-12 adversarial review.
//
// The identity is now the socket's peer address, which travels on the
// Request OBJECT, and the payment record has its own store, which fails
// CLOSED.
//
//   node scripts/test-local-server.mjs
//
// Read-only, offline, no network, no port: the glue is driven directly.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { toWebRequest, buildServeEnv, serveOne } = await import(
  new URL('../dist/serve.js', import.meta.url).href
);
const { REQUEST_PEER } = await import(new URL('../dist/worker.js', import.meta.url).href);

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  OK   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ' - ' + detail : ''}`);
  }
}

/**
 * A Node request, as far as the glue is concerned.
 *
 * Only the fields the bridge reads are here: the method, the url, the
 * headers and the socket. The socket's `remoteAddress` is the caller's
 * address, and it is the one thing the caller CANNOT write.
 */
function fakeRequest({ method = 'GET', url = '/health', headers = {}, remoteAddress = '127.0.0.1' }) {
  return {
    method,
    url,
    headers,
    socket: { remoteAddress },
  };
}

// ── THE CALLER'S IDENTITY IS THE SOCKET ──────────────────────────────────────
console.log('');
console.log("THE CALLER'S IDENTITY IS THE SOCKET, NOT A HEADER");
console.log('-'.repeat(68));

{
  const request = toWebRequest(
    fakeRequest({
      headers: {
        host: '127.0.0.1:8787',
        'user-agent': 'liqproof-local-test',
        'x-forwarded-for': '198.51.100.1',
        'cf-connecting-ip': '203.0.113.9',
      },
      remoteAddress: '192.0.2.7',
    }),
  );

  check(
    'the request carries the peer address',
    request[REQUEST_PEER] === '192.0.2.7',
    String(request[REQUEST_PEER]),
  );
  check(
    'and NOT the user agent',
    request[REQUEST_PEER] !== 'liqproof-local-test',
    String(request[REQUEST_PEER]),
  );
  check(
    'and NOT a forwarded address',
    request[REQUEST_PEER] !== '198.51.100.1',
    String(request[REQUEST_PEER]),
  );
  check(
    'and NOT a caller-written address header',
    request[REQUEST_PEER] !== '203.0.113.9',
    String(request[REQUEST_PEER]),
  );
  check(
    'the headers themselves are still forwarded',
    request.headers.get('user-agent') === 'liqproof-local-test',
    String(request.headers.get('user-agent')),
  );
}

{
  const other = toWebRequest(fakeRequest({ remoteAddress: '192.0.2.8' }));
  check(
    'two peers are two identities',
    other[REQUEST_PEER] === '192.0.2.8' && other[REQUEST_PEER] !== requestPeerOf('192.0.2.7'),
    String(other[REQUEST_PEER]),
  );
}

function requestPeerOf(peer) {
  return toWebRequest(fakeRequest({ remoteAddress: peer }))[REQUEST_PEER];
}

{
  const unknown = toWebRequest(fakeRequest({ remoteAddress: undefined }));
  check(
    'a socket with no address is still an identity',
    typeof unknown[REQUEST_PEER] === 'string' && unknown[REQUEST_PEER].length > 0,
    String(unknown[REQUEST_PEER]),
  );
}

// ── A PAYMENT IS SPENT ONCE, AND THE RECORD SURVIVES A RESTART ──────────────
//
// The local server's payment record is on DISK. A payment spent before a
// restart is still spent after it - which is the whole point: the record
// that stops the replay has to outlive the process that made it.
console.log('');
console.log('THE SPENT-PAYMENT RECORD SURVIVES A RESTART');
console.log('-'.repeat(68));

const cacheDir = mkdtempSync(join(tmpdir(), 'liqproof-local-server-'));

try {
  const first = buildServeEnv({ payTo: '8oApra2ycYtmuC9DDhwX3YFti5GY21H8GndF2FnRgHhe', cacheDir });

  check('the local server has a payment ledger', !!first.PAYMENT_LEDGER);
  check(
    'and it is NOT the free tier\'s usage store',
    first.PAYMENT_LEDGER !== first.USAGE_STORE,
  );

  const claimed = await first.PAYMENT_LEDGER.claim('paid:local-test-payment');
  check('the first use of a payment is recorded', claimed === true);

  const replayed = await first.PAYMENT_LEDGER.claim('paid:local-test-payment');
  check('the second use of the SAME payment is refused', replayed === false);

  // A restart: a brand new environment, a brand new ledger - and the same
  // cache directory on disk.
  const restarted = buildServeEnv({ cacheDir });
  const afterRestart = await restarted.PAYMENT_LEDGER.claim('paid:local-test-payment');
  check(
    'and the payment is STILL spent after a restart',
    afterRestart === false,
    String(afterRestart),
  );

  // A ledger that cannot write must REFUSE, not forget. A cache directory
  // that cannot exist is the exact failure the review measured - the
  // record could not be written, so the payment was not spent.
  //
  // The failure is injected with a PATH, not with file permissions: Windows
  // does not enforce POSIX directory modes, so a chmod there would prove
  // nothing. A directory under a regular FILE cannot be created on any
  // platform.
  const blockedParent = join(mkdtempSync(join(tmpdir(), 'liqproof-local-blocked-')), 'not-a-dir');
  writeFileSync(blockedParent, 'this is a file, not a directory');
  const blocked = buildServeEnv({ cacheDir: join(blockedParent, 'cache') });
  let threw = false;
  try {
    await blocked.PAYMENT_LEDGER.claim('paid:local-unwritable-payment');
  } catch {
    threw = true;
  }
  check('a payment that cannot be recorded is an ERROR, not a free receipt', threw);
} finally {
  rmSync(cacheDir, { recursive: true, force: true });
}

// ── THE BRIDGE ANSWERS ───────────────────────────────────────────────────────
//
// The glue is only worth anything if it really carries the request to the
// handler and the answer back to the client.
console.log('');
console.log('THE BRIDGE CARRIES THE REQUEST AND THE ANSWER');
console.log('-'.repeat(68));

{
  const written = [];
  const res = {
    writeHead(status, headers) {
      written.push({ status, headers });
      return this;
    },
    end(body) {
      written.push({ body });
    },
  };

  await serveOne(
    fakeRequest({
      method: 'POST',
      url: '/echo',
      headers: { host: '127.0.0.1:8787', 'content-type': 'application/json' },
      remoteAddress: '198.51.100.42',
    }),
    res,
    {},
    async (request, _env) =>
      new Response(JSON.stringify({ peer: request[REQUEST_PEER] ?? null }), {
        status: 201,
        headers: { 'content-type': 'application/json', 'x-test': 'yes' },
      }),
  );

  const head = written.find((w) => w.status !== undefined);
  const body = written.find((w) => w.body !== undefined);
  check('the handler answer reaches the client', head?.status === 201, JSON.stringify(head));
  check(
    'with its headers',
    head?.headers?.['x-test'] === 'yes',
    JSON.stringify(head?.headers),
  );
  check(
    'and the handler saw the peer address',
    String(body?.body ?? '').includes('198.51.100.42'),
    String(body?.body),
  );
}

{
  // A handler that throws must not take the server down: the client gets a
  // 500 and the server keeps serving.
  const written = [];
  const res = {
    writeHead(status) {
      written.push({ status });
      return this;
    },
    end(body) {
      written.push({ body: String(body ?? '') });
    },
  };
  await serveOne(
    fakeRequest({ url: '/boom' }),
    res,
    {},
    async () => {
      throw new Error('the handler exploded');
    },
  );
  check(
    'a failing handler answers 500 instead of hanging',
    written.some((w) => w.status === 500),
    JSON.stringify(written),
  );
  check(
    'and says what went wrong',
    written.some((w) => String(w.body ?? '').includes('the handler exploded')),
    JSON.stringify(written),
  );
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('the local server knows its callers, and remembers what was paid');
