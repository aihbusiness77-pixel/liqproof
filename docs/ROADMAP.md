# Open requests

Changes that would be valuable but that are **outside the scope of the
current work**. Each one is written so it can be implemented without a
follow-up question.

> **Sections 1 and 2 are DONE.** The streamable-HTTP transport and the
> payment gate on the MCP endpoint were implemented on 2026-12-07 and are
> live at `https://liqproof.liqproof.workers.dev/mcp`. The specification
> below is kept as the record of what was specified and why — it is what
> the implementation was checked against. Sections 3 and 4 are still open.

---

## 0. Dated obligations

Things that are done but expire, so they have to be renewed on a date
rather than left to be noticed.

| Due | What | How to renew |
|---|---|---|
| **2026-12-25** | The M8ven Trust Index badge in the README carries a verification token that is valid until this date. It is the line that proves the publisher and keeps the listing at "Verified Publisher". | Re-claim the listing at [m8ven.ai/mcp/aihbusiness77-pixel-liqproof-vu98q8](https://m8ven.ai/mcp/aihbusiness77-pixel-liqproof-vu98q8) and replace the badge line at the top of `README.md`. The token is the `v=` parameter of the badge URL. |
| **2027-03-07** | The npm publish token `liqproof-publish-scoped`, scoped to the `liqproof` package with read and write access. | Generate a replacement at [npmjs.com/settings/access-tokens/new](https://www.npmjs.com/settings/access-tokens/new) and put it in your own `.npmrc` (never in the repository, never in a command line). |
| **2026-12-15** | The Long Tail hackathon submission deadline. | The submission was received on **2026-12-06**. The deadline-linked work that is still open is (i) the CoinGecko Analyst form, due **2026-12-12**, and (ii) the YouTube re-upload of the current **2026-12-10** demo render. The public listing has no edit control, so the author must verify the submitted field contents from their own session. |

### Still open, and the dates they are attached to

| Date | Task | State |
|---|---|---|
| **2026-12-12** | CoinGecko Analyst form - https://tally.so/r/4arjxO | OPEN - not submitted yet. |
| **2026-12-15** | YouTube re-upload of the **2026-12-10** demo render, so the public video matches the committed receipts | OPEN - the YouTube link still serves the older **2026-12-06** capture. |
| **2026-12-15** | Long Tail hackathon deadline | The submission itself was received on **2026-12-06**; the two rows above are what the deadline still gates. |
| **2026-12-22** | Long Tail hackathon results (12:00 UTC) | Wait for the results. |

### npm access tokens: what is live, and what "revoke" means

**Live: exactly one token.** `liqproof-publish-scoped` - scoped to the
`liqproof` package, `package: write`, bypass 2FA, expires 2027-03-07. It
lives in your own `.npmrc` and nowhere else.

**Removed 2026-12-07:** `liqproof-publish` - the first token, which had
`packages_all` (write access to every package on the account) and no scope.
It was revoked through the npm website, which is the only route that works:
npm's own documentation states that starting August 2026 a token with
bypass 2FA cannot perform account-governance actions, including managing
other tokens, so `npm token revoke` answers `403` for it. The website
session is authenticated with 2FA, so it is allowed.

**"Revoke" and "Delete" are the same operation here, and that is measured,
not assumed.** Three independent sources agree:

1. `npm/cli/lib/commands/token.js` routes `rm`, `delete`, `revoke` and
   `remove` to one function, which issues `DELETE
   /-/npm/v1/tokens/token/<key>`. The CLI's own test file calls the mock
   `revokeToken`.
2. npm's documentation page is titled "Revoking access tokens" and says
   "we strongly recommend revoking (deleting) tokens".
3. The `/-/npm/v1/tokens` response carries a `revoked` timestamp field, so
   the record is marked rather than silently forgotten.

**Revoking a token does not affect any published package.** A package is
owned by the account, not by the token that published it: `npm view
liqproof maintainers` returns `aih.business77`, and the scoped token still
holds `read-write` on `liqproof` after the other one was removed. Verified
after the removal with `npm whoami`, `npm access list collaborators
liqproof` and `npm publish --dry-run`.

---

## 1. `src/mcp.ts` — a streamable-HTTP transport

**Status: DONE (2026-12-07).** Deployed and verified against the live
Worker: `POST /mcp` answers `initialize` with protocol version `2025-06-18`
and an `Mcp-Session-Id` header, `tools/list` returns the four tools, and
`tools/call` on `verify_token` returns a receipt. The registry entry
`io.github.aihbusiness77-pixel/liqproof` now carries the matching
`remotes[]` entry.

**What the implementation does differently from this specification:**

- The protocol negotiation echoes the client's `protocolVersion` when the
  server supports it, and falls back to the server's own otherwise. The
  supported set is `2025-06-18`, `2025-03-26` and `2024-11-05`, so an old
  stdio client is not broken.
- `node:sqlite` never enters the Worker bundle. `src/store.ts` is loaded
  lazily through `createRequire` and the hosted path never asks for it.
- The Worker answers `GET /mcp` with `405` and `DELETE /mcp` with `204`,
  as the specification allows for a server with no server-initiated
  messages.

### 1.1 The problem

`src/mcp.ts` speaks JSON-RPC 2.0 over **stdio only**: newline-delimited
JSON-RPC messages on stdin, newline-delimited JSON-RPC messages on stdout.
`startMcpServer()` uses `node:readline` and `process.stdin` /
`process.stdout`.

To publish LIQPROOF as a **remote** MCP server (which is what the MCP
Registry `remotes[]` entry requires, and what an agent on someone else's
machine can actually reach), the same handler needs a second transport:
**Streamable HTTP** (MCP spec revision `2025-06-18`, section "Transports").

Two things must change:

1. **`src/mcp.ts` imports `src/store.ts` at module scope.**

   ```ts
   import { Store } from './store.js';   // src/mcp.ts line 30
   ```

   `src/store.ts` imports `node:sqlite`. Cloudflare Workers have no writable
   disk and `node:sqlite` is a non-functional stub there, so **the Worker
   cannot import `src/mcp.ts` at all** as it stands. The Worker path
   deliberately excludes `node:sqlite` (see the header of `src/worker.ts`).

2. **`PROTOCOL_VERSION` is `'2024-11-05'`.**

   The Streamable HTTP transport was introduced in protocol revision
   `2025-03-26`. A server that advertises `2024-11-05` is telling the
   client "I only speak the stdio transport of the old revision", and
   streamable-HTTP clients will refuse the session.

### 1.2 Required protocol-version bump

```ts
// src/mcp.ts — replace line 32
export const PROTOCOL_VERSION = '2025-06-18';
```

Keep the old constant available for the stdio path if you want backwards
compatibility with older clients:

```ts
export const PROTOCOL_VERSION = '2025-06-18';
export const LEGACY_PROTOCOL_VERSION = '2024-11-05';
```

### 1.3 Make the SQLite dependency lazy

The `Store` may only be touched from inside the `survival_stats` tool, and
the import must be lazy so the module graph stays importable in a Worker.

In `src/mcp.ts`:

```ts
// REMOVE the module-scope import:
//   import { Store } from './store.js';
```

Then, inside `toolSurvivalStats` (currently `src/mcp.ts` around line 500),
replace the direct `new Store(...)` with a dynamic import:

```ts
  // The local store is node:sqlite, which only exists in a Node process.
  // The dynamic import keeps the module importable from a Worker, where the
  // tool is unavailable and says so instead of crashing the server.
  let store: Store;
  try {
    const { Store: StoreCtor } = await import('./store.js');
    store = new StoreCtor(dbPath());
  } catch {
    return JSON.stringify(
      {
        error: 'survival_stats is only available in the local deployment',
        hint: 'the hosted server keeps its counters in Cloudflare KV and does not expose aggregate statistics',
        total: 0,
        days,
        fake: 0,
        consistent: 0,
        coverageAvg: 0,
        byVerdict: {},
        note: null,
      },
      null,
      2,
    );
  }
```

And add a type-only import so the `Store` type is still available without a
runtime dependency:

```ts
import type { Store } from './store.js';
```

A type-only import is erased at compile time, so it does not pull
`node:sqlite` into the module graph.

### 1.4 The new exported API

Add these to `src/mcp.ts`. They are **pure Web-standard** — no `node:*`
imports, no `node:fs`, no `node:readline` — so `src/worker.ts` can import
them.

```ts
// ── streamable-HTTP transport ───────────────────────────────────────────────

/** One inbound HTTP request, in the smallest shape the transport needs. */
export interface McpHttpRequest {
  /** `GET`, `POST` or `DELETE`. */
  method: string;
  /** Request headers, lowercased. */
  headers: Record<string, string | undefined>;
  /** The raw request body. Empty for `GET` and `DELETE`. */
  body: string;
}

/** One outbound HTTP response. */
export interface McpHttpResponse {
  status: number;
  headers: Record<string, string>;
  /** The response body. Empty string for `202` and `204`. */
  body: string;
}

/** A live MCP session. */
export interface McpSession {
  /** Cryptographically random, globally unique, returned to the client. */
  id: string;
  /** Epoch milliseconds at which the session was created. */
  createdAt: number;
  /** The protocol version the client negotiated. */
  protocolVersion: string;
}

/** Where sessions live between requests. */
export interface McpSessionStore {
  get(id: string): McpSession | undefined;
  set(session: McpSession): void;
  delete(id: string): void;
}

/** Options for the HTTP transport. */
export interface McpHttpOptions {
  /**
   * Tool dispatch. Defaults to the module's own `dispatchTool`.
   * Injectable so the Worker can supply a store-free implementation.
   */
  dispatch?: (name: string, args: Record<string, unknown>) => Promise<string>;
  /** Session store. Defaults to an in-memory map. */
  sessions?: McpSessionStore;
  /**
   * Origins allowed to talk to this endpoint.
   *
   * Empty means "do not check", which is only correct for a local
   * development server. The Worker MUST pass an explicit list.
   */
  allowedOrigins?: string[];
  /** Maximum lifetime of a session, in milliseconds. Default: 30 minutes. */
  sessionTtlMs?: number;
  /** Maximum accepted request body size, in bytes. Default: 1 MiB. */
  maxBodyBytes?: number;
}

/**
 * Handle one Streamable-HTTP MCP request.
 *
 * Returns a complete HTTP response. Never throws for a malformed request:
 * a bad request is a `400`, not a `500`.
 */
export async function handleMcpHttp(
  req: McpHttpRequest,
  opts: McpHttpOptions = {},
): Promise<McpHttpResponse>;

/** An in-memory session store. One instance per Worker isolate. */
export function createMemorySessionStore(): McpSessionStore;
```

### 1.5 Exact JSON-RPC framing over HTTP

This is the part that must not be guessed. The rules, from the MCP
specification's "Transports" section for Streamable HTTP:

#### Endpoint

One URL serves everything: `POST /mcp`, `GET /mcp`, `DELETE /mcp`.

#### Headers the server MUST send

| Header | When | Value |
|---|---|---|
| `Mcp-Session-Id` | On the response to `initialize`, and on every response afterwards | The session id. Globally unique, cryptographically secure (16 random bytes, hex or base64url encoded). |
| `Content-Type` | On every response with a body | `application/json` or `text/event-stream`. |
| `MCP-Protocol-Version` | — | The server does **not** send this; the client sends it. |

#### Headers the client sends

| Header | When | Effect |
|---|---|---|
| `Accept` | Always | Must include both `application/json` and `text/event-stream`. A server MAY return `406` otherwise. |
| `Content-Type` | On `POST` | `application/json`. |
| `Mcp-Session-Id` | On every request after `initialize` | Identifies the session. An unknown or expired id MUST get `404`. |
| `MCP-Protocol-Version` | On every request after `initialize` | e.g. `2025-06-18`. An unsupported version MUST get `400`. |
| `Origin` | Always | MUST be validated against `allowedOrigins` to prevent DNS-rebinding attacks. A disallowed origin MUST get `403`. |

#### `POST /mcp` — the rules

The body is **one** JSON-RPC message: a single object, or a batch array of
objects. Every message MUST be UTF-8.

| Body contains | Server response |
|---|---|
| A JSON-RPC **request** (has `id`, has `method`) | `200`, `Content-Type: application/json`, body = the JSON-RPC response object. **Or** `200`, `Content-Type: text/event-stream`, body = one SSE event containing the same response. |
| A JSON-RPC **notification** (no `id`) | `202 Accepted`, empty body. |
| A JSON-RPC **response** (has `id`, no `method`) | `202 Accepted`, empty body. |
| A **batch** array | `200` with an array of responses (notifications omitted). An empty array MUST get `400`. |
| Malformed JSON | `400`, body = a JSON-RPC error object with `code: -32700`. |
| Not a JSON-RPC message | `400`, body = a JSON-RPC error object with `code: -32600`. |

**SSE framing**, when the server chooses `text/event-stream`:

```
event: message
data: {"jsonrpc":"2.0","id":1,"result":{...}}

```

That is: the literal line `event: message`, then the literal line
`data: ` followed by the compact JSON, then a blank line. Nothing else.
Multiple events are concatenated the same way.

The simplest conforming implementation returns `application/json` for
requests and never opens an SSE stream. Implement `text/event-stream` only
if you need server-initiated messages; the Worker does not, because all four
tools are request/response.

#### `GET /mcp` — the server→client stream

The client opens this to receive server-initiated messages. LIQPROOF has
none, so the conforming minimal implementation is:

```
405 Method Not Allowed
```

with a `jsonrpc: "2.0"`, `id: null`, `error: { code: -32601, message: "..." }`
body. Returning `405` here is explicitly allowed by the specification when
the server does not offer an SSE stream.

#### `DELETE /mcp` — session termination

```
204 No Content
```

and the session is removed. `405` is also allowed if sessions are not
terminated explicitly.

#### `initialize` — the one handshake

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": { "name": "example-client", "version": "1.0.0" }
  }
}
```

Response body:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2025-06-18",
    "capabilities": { "tools": {} },
    "serverInfo": { "name": "liqproof", "version": "0.1.0" }
  }
}
```

Response headers **must** include `Mcp-Session-Id: <id>`.

The existing `handleMessage()` already produces exactly this body. It needs
two changes for the new revision:

- it must echo the **client's** `protocolVersion` when that version is one
  the server supports, and fall back to `PROTOCOL_VERSION` otherwise
  (instead of always returning its own);
- it must advertise `capabilities: { tools: { listChanged: false } }` if and
  only if the server actually supports `notifications/tools/list_changed`
  (it does not — keep `{ tools: {} }`).

The client then sends `notifications/initialized` (a notification, no `id`),
which MUST get `202 Accepted` with an empty body. The existing
`handleMessage()` already returns `null` for anything starting with
`notifications/`, which is exactly right.

#### `tools/list` and `tools/call`

Unchanged from the current stdio implementation — `handleMessage()` already
handles both and returns:

```json
{ "jsonrpc": "2.0", "id": 2, "result": { "tools": [ ... ] } }
```

and

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": { "content": [ { "type": "text", "text": "..." } ] }
}
```

#### Worked example

```bash
# 1. initialize — capture the session id
curl -i -X POST https://liqproof.example.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'

# HTTP/1.1 200 OK
# content-type: application/json
# mcp-session-id: 7f3c1e0a9b2d4c6e8a0b1c2d3e4f5a6b
#
# {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"liqproof","version":"0.1.0"}}}

# 2. initialized (notification) — 202, empty body
curl -i -X POST https://liqproof.example.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H 'mcp-session-id: 7f3c1e0a9b2d4c6e8a0b1c2d3e4f5a6b' \
  -H 'mcp-protocol-version: 2025-06-18' \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

# 3. call a tool
curl -s -X POST https://liqproof.example.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H 'mcp-session-id: 7f3c1e0a9b2d4c6e8a0b1c2d3e4f5a6b' \
  -H 'mcp-protocol-version: 2025-06-18' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"verify_token","arguments":{"mint":"BTNiaZb6HaEFWeEtND4SXtZ7T6mgtDwSryHTAj6PuPyp"}}}'
```

### 1.6 Acceptance criteria

- [x] `npm run build` passes with zero TypeScript errors.
- [x] `node dist/cli.js verify` still passes (no signing paths, no deps).
- [x] `node dist/cli.js mcp` still works over stdio, unchanged.
- [x] `POST /mcp` with `initialize` returns `200`, `application/json`, and an
      `Mcp-Session-Id` header.
- [x] `POST /mcp` with a notification returns `202` and an empty body.
- [x] `POST /mcp` with `tools/call` returns the tool's text content.
- [x] `POST /mcp` with an unknown `Mcp-Session-Id` returns `404`.
- [x] `POST /mcp` with a disallowed `Origin` returns `403`.
- [x] `GET /mcp` returns `405`.
- [x] `DELETE /mcp` returns `204` and the session stops working.
- [x] Importing `src/mcp.ts` in a Worker does not pull `node:sqlite` into
      the bundle. (Check the bundle with `wrangler deploy --dry-run
      --outdir=dist-worker` and confirm `node:sqlite` is absent.)

### 1.7 The Worker side (already owned by `src/worker.ts`)

Once `handleMcpHttp` exists, wiring it up is a four-line change in
`src/worker.ts`:

```ts
import { handleMcpHttp } from './mcp.js';

// inside `route()`:
if (path === '/mcp') {
  const response = await handleMcpHttp(
    {
      method: request.method,
      headers: Object.fromEntries(request.headers.entries()),
      body: request.method === 'POST' ? await request.text() : '',
    },
    {
      allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
    },
  );
  return new Response(response.body || null, {
    status: response.status,
    headers: response.headers,
  });
}
```

`src/worker.ts` already imports `src/receipt.ts`, `src/render.ts` and
`src/rpc.ts`; adding `src/mcp.ts` only adds `src/store.ts` to the graph, and
only if §1.3 is not applied.

---

## 2. `src/worker.ts` — payment on the MCP endpoint

**Status: DONE (2026-12-07).** The MCP endpoint is metered: the handshake
(`initialize`, `ping`, `tools/list`) is free, and a `tools/call` gets the
same treatment as a receipt — the free allowance first, then an x402
challenge for `$0.25` on Solana.

No change was needed in `src/x402.ts` for this.

---

## 3. `src/receipt.ts` — a `dataset-snapshot` endpoint

**Status:** open.

The pricing ladder in [`docs/x402-pricing.md`](./x402-pricing.md) lists a
`dataset-snapshot` at a **planned** price of $25.00 for a CSV of the whole
audited dataset. That price is a plan, not a live product: the route does
not exist yet, no hosted Worker serves it, and this section tracks building
it. Today the dataset only exists as a local artifact (`liqproof export`
writes `out/dataset.csv` from the local SQLite store).

To sell it over HTTP, the Worker needs a way to serve the CSV:

- either a `GET /dataset.csv` route in `src/worker.ts` that reads a
  pre-built CSV from a Cloudflare KV binding (`LIQPROOF_DATASET`) and
  serves it behind the x402 gate;
- or a `GET /dataset` route that streams a freshly built CSV from a KV
  snapshot.

Either way the generation step is a CLI command (`liqproof export --csv-only`
or similar) and the upload step is `wrangler kv key put`. No new runtime
dependency; `node:sqlite` stays on the Node side.

The `Store` API needed for this already exists: `allTokens()` and
`latestReceipts()`.

---

## 4. `src/cli.ts` — `liqproof serve` should print the payment URL

**Status:** open, minor.

`liqproof serve` prints the listening URL and the routes. It should also
print the **exact x402 challenge** for a sample mint, so a developer can
copy it into a test client without a second terminal. The command already
exists:

```bash
liqproof x402 <mint> --url=http://127.0.0.1:8787/receipt/<mint> --payto=<address>
```

Suggested behaviour: after the server starts, print the challenge JSON for
the CLI's `EXAMPLE_MINT` to stdout, and the base64 `payment-required` header
value to stderr — mirroring `liqproof x402`.
