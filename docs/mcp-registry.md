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
  "version": "0.1.0",
  "repository": {
    "url": "https://github.com/aihbusiness77-pixel/liqproof",
    "source": "github"
  },
  "websiteUrl": "https://aihbusiness77-pixel.github.io/liqproof/",
  "packages": [
    {
      "registryType": "npm",
      "registryBaseUrl": "https://registry.npmjs.org",
      "identifier": "liqproof",
      "version": "0.1.0",
      "transport": {
        "type": "stdio"
      }
    }
  ],
  "_meta": {
    "io.modelcontextprotocol.registry/publisher-provided": {
      "payment": {
        "protocol": "x402",
        "version": 2,
        "network": "solana",
        "asset": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "freeTierPerDay": 25
      }
    }
  }
}
```

> **There is no `remotes[]` entry yet, on purpose.** A registry entry that
> points at a URL which answers 404 is worse than no entry at all. The remote
> is added the moment the Worker is deployed and answers `POST /mcp` with a
> valid `initialize` response.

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
| `remotes[]` | no | The hosted Worker, over streamable HTTP. **Added only after the Worker is live.** |
| `_meta` | no | Reverse-DNS extension namespace. `io.modelcontextprotocol.registry/publisher-provided` is the registry's own slot for publisher metadata — the x402 payment configuration lives there so it does not pollute the schema. |

### The npm ownership proof

The registry verifies that the npm package really belongs to this repository.
Two things make that work:

1. `package.json` carries `"mcpName": "io.github.aihbusiness77-pixel/liqproof"`
   — the same name as `server.json`.
2. The package is published to npm **first**, at the version `server.json`
   declares. A published version cannot be edited afterwards, so the order is
   fixed: **npm → registry**.

### The remote endpoint (pending)

```json
{ "type": "streamable-http", "url": "https://<worker>.<subdomain>.workers.dev/mcp" }
```

The schema's `StreamableHttpTransport` requires `type` (`"streamable-http"`)
and `url` (must match `^https?://[^\s]+$`). Optional `headers` is an array of
`KeyValueInput` — use it only if the endpoint ever needs a static header.

> **Status: transport specified, endpoint not deployed.** The Worker currently
> serves the receipt API (`/receipt/{mint}`, `/health`, `/openapi.json`). The
> `/mcp` endpoint needs a streamable-HTTP transport in `src/mcp.ts`, which
> today speaks JSON-RPC over stdio only. The exact change is specified in
> [`docs/OPEN-REQUESTS.md`](./OPEN-REQUESTS.md) — including the JSON-RPC
> framing and the function signatures — so it can be implemented without a
> follow-up question.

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

The server answers four questions about any Solana mint:

- `verify_token` — what the market claimed, what is actually deposited in
  the pool vault, the deposit coverage, the token's on-chain identity, and
  the verdict.
- `liquidity_timeline` — the reconstructed liquidity curve and the drain event.
- `find_fake_liquidity` — mine new pools from the free discovery feeds and
  audit them.
- `survival_stats` — survival statistics from the local store.

Everything is read-only. No gas, no paid APIs, no chain mutation.
```

---

## Publishing checklist

1. `server.json` is at the repository root and validates against the schema.
2. `npm publish` has run for the version in `packages[].version` — the
   registry verifies that the published package and the repository agree.
3. `package.json` carries the same `mcpName` as `server.json`.
4. `description` is ≤ 100 characters.
5. `version` is a concrete SemVer string, not a range and not `latest`.
6. (Optional, after the Worker is live) The remote URL answers `POST /mcp`
   with a valid `initialize` response — and only then is `remotes[]` added.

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
| version | `0.1.2` |
| status | `active` |
| transport | `stdio` |
| package | `liqproof@0.1.2` on npm |
| payment | `x402` v2, Solana, USDC, free tier 25/day |

The registry verified the namespace against the GitHub repository and the npm
package, so the entry is not a self-declared name.

```
https://registry.modelcontextprotocol.io/v0.1/servers?search=liqproof
```

One ordering note that cost a retry: the registry resolves
`packages[].version` on npm, so a version that was published seconds earlier
is not visible to it yet. The npm publish has to propagate before the
registry publish is attempted, not merely finish.
