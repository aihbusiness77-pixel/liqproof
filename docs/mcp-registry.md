# Publishing LIQPROOF to the MCP Registry

The registry entry is one file: `server.json`, at the root of the repository
(or in a `mcp/` subdirectory, if you publish a monorepo). It is validated
against the official schema:

```
https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
```

---

## `server.json`

**It exists.** The real file is [`server.json`](../server.json) at the
repository root — that is the file the publisher CLI reads; this document only
explains it.

```json
{
  "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  "name": "io.github.aihbusiness77-pixel/liqproof",
  "title": "LIQPROOF",
  "description": "On-chain liquidity receipts: prove claimed liquidity against real pool vault balances.",
  "version": "0.1.6",
  "repository": {
    "url": "https://github.com/aihbusiness77-pixel/liqproof",
    "source": "github"
  },
  "websiteUrl": "https://aihbusiness77-pixel.github.io/liqproof/",
  "icons": [
    {
      "src": "https://raw.githubusercontent.com/aihbusiness77-pixel/liqproof/main/assets/liqproof-icon.png",
      "mimeType": "image/png",
      "sizes": ["512x512"],
      "theme": "dark"
    }
  ],
  "packages": [
    {
      "registryType": "npm",
      "registryBaseUrl": "https://registry.npmjs.org",
      "identifier": "liqproof",
      "version": "0.1.6",
      "transport": {
        "type": "stdio"
      }
    }
  ],
  "remotes": [
    {
      "type": "streamable-http",
      "url": "https://liqproof.liqproof.workers.dev/mcp"
    }
  ],
  "_meta": {
    "io.modelcontextprotocol.registry/publisher-provided": {
      "payment": {
        "protocol": "x402",
        "version": 2,
        "network": "solana",
        "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "freeTierPerDay": 100
      }
    }
  }
}
```

> **The remote is live.** `https://liqproof.liqproof.workers.dev/mcp` answers
> `POST /mcp` with a valid `initialize` response, `tools/list` returns the
> four tools, and `tools/call` on `verify_token` returns a receipt. It was
> added to the manifest only after all three were verified against the
> deployed Worker.

### Field-by-field, against the schema

| Field | Required | Why this value |
|---|---|---|
| `$schema` | no | Points at the official schema so editors validate it. |
| `name` | **yes** | Reverse-DNS. `io.github.<owner>/<repo>` is the convention for a GitHub-published server. The schema's pattern is `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$` — exactly one slash. |
| `description` | **yes** | 1–100 characters. **86 here** — the schema rejects anything longer, so keep it short and say what the server *does*, not how it does. |
| `version` | **yes** | SemVer, no ranges. `latest` is rejected. |
| `title` | no | Display name. |
| `repository` | no | `url` + `source` (`github`). The registry uses it for ownership verification of the npm package. |
| `websiteUrl` | no | The public site (GitHub Pages) — a real URL that answers 200 today. |
| `packages[]` | no | The npm package, started over stdio. `registryType`, `identifier` and `transport` are required per package; `version` is optional but a range is rejected. |
| `remotes[]` | no | The hosted Worker, over streamable HTTP. **Live and verified.** |
| `_meta` | no | Reverse-DNS extension namespace. `io.modelcontextprotocol.registry/publisher-provided` is the registry's own slot for publisher metadata — the x402 payment configuration lives there so it does not pollute the schema. |

### The npm ownership proof

The registry verifies that the npm package really belongs to this repository.
Two things make that work:

1. `package.json` carries `"mcpName": "io.github.aihbusiness77-pixel/liqproof"`
   — the same name as `server.json`.
2. The package is published to npm **first**, at the version `server.json`
   declares. A published version cannot be edited afterwards, so the order is
   fixed: **npm → registry**.

### The remote endpoint (live)

```json
{ "type": "streamable-http", "url": "https://liqproof.liqproof.workers.dev/mcp" }
```

The schema's `StreamableHttpTransport` requires `type` (`"streamable-http"`)
and `url` (must match `^https?://[^\s]+$`). Optional `headers` is an array of
`KeyValueInput` — use it only if the endpoint ever needs a static header.

> **Status: deployed and verified.** The Worker serves the receipt API
> (`/receipt/{mint}`, `/health`, `/openapi.json`) and the MCP endpoint
> (`/mcp`) from the same deployment. `POST /mcp` answers `initialize` with
> protocol version `2025-06-18`, `tools/list` returns the four tools, and
> `tools/call` on `verify_token` returns a receipt.
>
> **What the hosted server can and cannot do.** The hosted server runs on
> Cloudflare's free tier, where the reachable free RPC endpoints serve about
> five calls a minute and then refuse for sixty seconds (measured from the
> Worker's own edge on 2026-12-07). So the hosted server:
>
>   - answers `find_fake_liquidity` and `survival_stats` from the published
>     dataset — the committed CSV the public dashboard is built from;
>   - answers `verify_token` with a live receipt when the chain can be read,
>     and with the **published measurement** when it cannot, labelled as
>     such in `provenance.origin` and `provenance.limitations`;
>   - answers `liquidity_timeline` with `timelineAvailable: false` and the
>     reason, because the transaction history cannot be read from this host.
>
> The npm package, run from a workstation, has no such limits: it reads the
> full transaction history and issues the DRAINED verdict with the drain
> transaction.

---

## README blurb

Add this to the repository README, so the registry's link lands somewhere
useful:

```markdown
## MCP

LIQPROOF exposes the same receipts over the Model Context Protocol.

**Local (stdio):**

```bash
npx -y liqproof mcp
```

**Hosted (streamable HTTP):**

```text
https://liqproof.liqproof.workers.dev/mcp
```

The server answers four questions about any Solana mint:

- `verify_token` — what the market claimed, what is actually deposited in
  the pool vault, the deposit coverage, the token's on-chain identity, and
  the verdict.
- `liquidity_timeline` — the reconstructed liquidity curve and the drain event.
- `find_fake_liquidity` — mine new pools from the free discovery feeds and
  audit them.
- `survival_stats` — survival statistics from the local store.

Everything is read-only. No gas, no paid APIs, no chain mutation.

### Behaviour hints

Every tool declares all four hints the MCP specification defines, so a host
can warn its user before invoking one:

| Tool | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` |
|---|---|---|---|---|
| `verify_token` | `true` | `false` | `true` | `true` |
| `liquidity_timeline` | `true` | `false` | `true` | `true` |
| `find_fake_liquidity` | `true` | `false` | `false` | `true` |
| `survival_stats` | `true` | `false` | `true` | `true` |

`find_fake_liquidity` is the one tool whose answer can change between calls,
because it reads what the aggregators are saying right now. It still writes
nothing. The hints are pinned by `scripts/test-mcp-tools.mjs`, which is in
CI, and `liqproof verify` checks them in the installed package too.
```

> The hosted server runs on Cloudflare's free tier, where the reachable free
> RPC endpoints serve about five calls a minute. When the chain cannot be
> read, `verify_token` answers with the **published measurement** from the
> committed dataset and says so in `provenance.origin` and
> `provenance.limitations`; `find_fake_liquidity` and `survival_stats` always
> answer from that dataset; and `liquidity_timeline` reports
> `timelineAvailable: false` with the reason. The npm package, run from a
> workstation, has none of those limits.

---

## Publishing checklist

1. `server.json` is at the repository root and validates against the schema.
2. `npm publish` has run for the version in `packages[].version` — the
   registry verifies that the published package and the repository agree.
3. `package.json` carries the same `mcpName` as `server.json`.
4. `description` is ≤ 100 characters.
5. `version` is a concrete SemVer string, not a range and not `latest`.
6. The remote URL answers `POST /mcp` with a valid `initialize` response —
   verified, and only then is `remotes[]` added. **Done.**

The registry's publishing flow is `mcp-publisher`; it reads `server.json`,
checks the schema, and either creates the entry or prints the `_meta` block you
need to paste into the GitHub release notes.

```
mcp-publisher init                 # scaffold server.json
mcp-publisher login github         # GitHub OAuth - this proves the namespace
mcp-publisher publish              # validate + publish
mcp-publisher validate             # validate without publishing
```

`mcp-publisher` is a released binary, not an npm package. On Windows:

```
$arch = "amd64"
Invoke-WebRequest -Uri "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_windows_$arch.tar.gz" -OutFile mcp-publisher.tar.gz
tar xf mcp-publisher.tar.gz mcp-publisher.exe; rm mcp-publisher.tar.gz
```

To check that the entry is live:

```
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=liqproof"
```

## Published

The entry is live.

| | |
|---|---|
| name | `io.github.aihbusiness77-pixel/liqproof` |
| version | `0.1.4` |
| status | `active` |
| transport | `stdio` (npm) + `streamable-http` (hosted Worker) |
| package | `liqproof@0.1.4` on npm (the registry entry's pinned version - npm's latest is `0.1.6`) |
| remote | `https://liqproof.liqproof.workers.dev/mcp` |
| payment | `x402` v2, Solana, USDC, free tier 100/day |

> **0.1.4 is the version the registry is currently serving.** 0.1.5 and
> 0.1.6 are published to npm, but the registry entry has not been updated
> yet - the publisher CLI needs a GitHub device authorisation to do it.
> The registry does not require sequential versions, so 0.1.5 was skipped
> rather than spending an author window on it.

The registry verified the namespace against the GitHub repository and the npm
package, so the entry is not a self-declared name.

```
https://registry.modelcontextprotocol.io/v0.1/servers?search=liqproof
```

One ordering note that cost a retry: the registry resolves
`packages[].version` on npm, so a version that was published seconds earlier
is not visible to it yet. The npm publish has to propagate before the
registry publish is attempted, not merely finish.
