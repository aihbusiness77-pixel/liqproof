# Publishing LIQPROOF to the MCP Registry

The registry entry is one file: `server.json`, at the root of the repository
(or in a `mcp/` subdirectory, if you publish a monorepo). It is validated
against the official schema:

```
https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
```

---

## `server.json`

Place this at the repository root:

```json
{
  "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  "name": "io.github.liqproof/liqproof",
  "title": "LIQPROOF",
  "description": "On-chain liquidity receipts: prove claimed liquidity against real pool vault balances.",
  "version": "0.1.0",
  "repository": {
    "url": "https://github.com/aihbusiness77-pixel/liqproof",
    "source": "github"
  },
  "websiteUrl": "https://liqproof.example.workers.dev",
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
  "remotes": [
    {
      "type": "streamable-http",
      "url": "https://liqproof.example.workers.dev/mcp"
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

### Field-by-field, against the schema

| Field | Required | Why this value |
|---|---|---|
| `$schema` | no | Points at the official schema so editors validate it. |
| `name` | **yes** | Reverse-DNS. `io.github.<owner>/<repo>` is the convention for a GitHub-published server. The schema's pattern is `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$` â€” exactly one slash. |
| `description` | **yes** | 1â€“100 characters. **81 here** â€” the schema rejects anything longer, so keep it short and say what the server *does*, not how it does it. |
| `version` | **yes** | SemVer, no ranges. `latest` is rejected. |
| `title` | no | Display name. |
| `repository` | no | `url` + `source` (`github`). The registry uses it for ownership verification of the npm package. |
| `websiteUrl` | no | The deployment. |
| `packages[]` | no | The npm package, started over stdio. `registryType`, `identifier` and `transport` are required per package; `version` is optional but a range is rejected. |
| `remotes[]` | no | The hosted Worker, over streamable HTTP. `type` and `url` are required per remote. |
| `_meta` | no | Reverse-DNS extension namespace. `io.modelcontextprotocol.registry/publisher-provided` is the registry's own slot for publisher metadata â€” the x402 payment configuration lives there so it does not pollute the schema. |

### The remote endpoint

```json
{ "type": "streamable-http", "url": "https://liqproof.example.workers.dev/mcp" }
```

The schema's `StreamableHttpTransport` requires `type` (`"streamable-http"`)
and `url` (must match `^https?://[^\s]+$`). Optional `headers` is an array of
`KeyValueInput` â€” use it only if the endpoint ever needs a static header.

> **Status: not yet implemented.** The Worker currently serves the receipt
> API (`/receipt/{mint}`, `/health`, `/openapi.json`). The `/mcp` endpoint
> needs a streamable-HTTP transport in `src/mcp.ts`, which today speaks
> JSON-RPC over stdio only. The exact change is specified in
> [`docs/OPEN-REQUESTS.md`](./OPEN-REQUESTS.md) â€” including the JSON-RPC
> framing and the function signatures â€” so it can be implemented without a
> follow-up question.
>
> Publish the entry anyway or not at all: a registry entry that points at a
> 404 is worse than no entry.

---

## README blurb

Add this to the repository README, so the registry's link lands somewhere
useful:

```markdown
## MCP

LIQPROOF exposes the same receipts over the Model Context Protocol.

**Remote (no install):**

```json
{
  "mcpServers": {
    "liqproof": {
      "type": "http",
      "url": "https://liqproof.example.workers.dev/mcp"
    }
  }
}
```

**Local (stdio):**

```bash
npx -y liqproof mcp
```

The server answers four questions about any Solana mint:

- `verify_token` â€” what the market claimed, what is actually deposited in
  the pool vault, the deposit coverage, the token's on-chain identity, and
  the verdict.
- `liquidity_timeline` â€” the reconstructed liquidity curve and the drain event.
- `find_fake_liquidity` â€” mine new pools from the free discovery feeds and
  audit them.
- `survival_stats` â€” survival statistics from the local store.

Everything is read-only. No gas, no paid APIs, no chain mutation.
```

---

## Publishing checklist

1. `server.json` is at the repository root and validates against the schema.
2. `npm publish` has run for the version in `packages[].version` â€” the
   registry verifies that the published package and the repository agree.
3. The remote URL answers `POST /mcp` with a valid `initialize` response.
4. `description` is â‰¤ 100 characters.
5. `version` is a concrete SemVer string, not a range and not `latest`.

The registry's publishing flow is `mcp-publisher` (or
`npx @modelcontextprotocol/publisher`); it reads `server.json`, checks the
schema, and either creates the entry or prints the `_meta` block you need to
paste into the GitHub release notes.
