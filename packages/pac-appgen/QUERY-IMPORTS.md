# Pinned typed-query imports and SQLite read port

A `pac.compose/v1` root and its ordinary `pac.fragment/v1` subcontracts can import a typed `pac.query-profile/v1` file through the same path-and-SHA-256 format as other fragments. The profile is a closed leaf: no dynamically selected backend, language expression, unsupported surface or nested profile import can be embedded in that file. Review the [query profile grammar](../pac-compiler/QUERY-PROFILES.md).

Add a file such as:
```json
{
  "path": "contracts/read-profile.json",
  "sha256": "<SHA-256 of the exact file bytes>"
}
```
Use `sha256sum contracts/read-profile.json` from your contract root (macOS: `shasum -a 256`). The same import rules apply: within the root directory, no symlinks, pin every byte including formatting, and nested fragment imports resolve relative to that fragment. Declare the imported profile's role references in the application role map, even for a role that currently has no query grant. Roles are not granted by the act of importing a profile.

Application query profiles must be individually valid, then lower into one combined plan with the app ID. Multiple profiles can coexist when profile IDs, entity names and query names are distinct. Read paths also may not duplicate API paths or the OpenAPI operation IDs declared by workflow actions. An individually invalid profile, stale pin, new undeclared role, unsupported feature, or name collision aborts the build before writing an output directory. Cross-profile entity imports inside a profile are not yet supported; express a relationship entirely inside one profile.

## Build and serve

Use the existing app generator as the one compilation entry point:
```sh
node packages/pac-appgen/build.mjs APP.pac.json SCENARIOS.json FRESH_OUTPUT_DIR
```
It still checks the independent synthetic release policy for workflow effects. In addition to its existing artifacts, a query-bearing app emits:

- `query-plan.json` and `query-openapi.json`: deployable query plan and the standalone read API description. The read paths also appear in the app's `openapi.json`, where they require the separate host-bound bearer principal.
- `query-runtime.mjs` and `query-http.mjs`: dependency-free portable ES modules.
- `query-sqlite.mjs` and `query-host.mjs`: generated generic SQLite read port and the loopback host binding (no product-specific route or storage code).
- Per-leaf profile ID, relative path and byte hash are included in `composition.json` and the artifact manifest's merged composition provenance. The manifest binds the exact query plan's byte hash. The server fails startup for a missing or mismatched plan; stale query files alone cannot activate a route.

The generated server still binds only to loopback. The operator may supply `PAC_QUERY_DB` for a compiler-matching SQLite database and `PAC_QUERY_PRINCIPALS` for a private JSON array of authorized `{id, tenant, role, token}` mappings. Both must be supplied together for an app with query imports. The token is a separately generated 24-byte random secret represented by 48 lowercase hex characters; query credentials are never taken from the contract or emitted at startup. Keep tokens and the DB outside the repository. `POST /queries/<declared_name>` needs an authenticated host-issued bearer credential and one of the app's compiled read roles. Body, URL and unverified forwarded headers cannot set actor/tenant/role. An unbound query store returns 503; unknown or unauthorized operations for an authenticated caller are denied without disclosing the query's existence.

For **synthetic validation** the emitted SQLite module exports `createSQLiteQueryFixture(plan, snapshot, unusedPath)`. Use the emitted `query-plan.json` and a reviewed typed fixture document; construction first checks all shapes and same-tenant foreign keys. It creates a new owner-only file and refuses to overwrite an existing one. This is an explicit fixture seeder, not a generated production write API. The SQLite reader accepts the bound file only after checking its embedded plan fingerprint. An operator-controlled DB and built manifest are part of the trusted deployment boundary, not signatures authenticating hostile files.

## Selection and privacy

SQLite is the authoritative query executor for this port: it runs authorization, filtered projection, ordering, count and offset/limit in bound prepared SQL, using the same field grants, validated input and typed constraints as the portable reference. Base tenant and row guards and scoped related-row joins are used for both count and page in one read transaction. Related guard failure yields null, not a join value that can influence filters, ordering or counts. Blobs encode text/IDs as UTF-16BE to preserve JS's exact code-unit sorting, prefixes and equality across browsers and SQLite. The adapter opens the database read-only and disables extensions/trusted schema. It does not construct a multi-principal JS snapshot or return raw database rows.

The credential binding is for the synthetic/local host. Do not ship its DB to browsers or expose this loopback server as a public production identity service. The portable browser runtime must use an already-authorized local replica, not trust the browser to enforce cross-user privacy. Timing, process resource use, and the nullability of an explicitly projected relation are not hidden. Browser-hosted SQLite/WASM backing, Dapr/Postgres adapters, query changefeeds, indexed full-text, SQL migrations/writes, transactional app+entity mutation, OAuth, formal proofs for queries, MCP/GraphQL and renderer lowering remain separate milestones.

## Reproduce

```sh
node --test packages/pac-appgen/query-composition.test.mjs
# Optional same emitted runtime in real Chromium:
PAC_CHROME=/path/to/chrome-headless-shell PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
  node --test packages/pac-appgen/query-composition.test.mjs
```

The tests compile the exact existing pinned eShop ordering subcontract plus a synthetic catalog profile, and separately an independent CRM workflow plus a CRM relationship profile. They run both generated workflow test suites, programmatically verify joined manifest and OpenAPI artifacts, exercise authenticated live loopback reads for both apps, compare SQLite and portable results, and reject stale pins, mixed authorities, unsupported surfaces and stale outputs. This does not complete the original eShop reference app or Salesforce.

For explicit, scoped SQLite mutations, see [Pinned transactional entity commands](ENTITY-COMMANDS.md).
