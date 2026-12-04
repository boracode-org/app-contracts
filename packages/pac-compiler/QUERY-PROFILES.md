# Portable read query profiles (v1)

`pac.query-profile/v1` is a closed, separate PAC compiler input for typed entities and authorized reads. It lowers declarative fields, relations, policies, and query allowlists to a deterministic `pac.query-plan/v1`. The same emitted runtime interprets the plan in Node and modern browsers. An optional Fetch-standard handler and its OpenAPI document come from the same author input. There is no domain-specific runtime, code expression, SQL, data migration, or implicit administrator.

## Run

From the repository root, choose **new** output directories:

```sh
out=$(mktemp -d)
node packages/pac-compiler/cli.mjs packages/pac-compiler/query-fixtures/catalog.profile.json "$out/catalog"
node packages/pac-compiler/cli.mjs packages/pac-compiler/query-fixtures/crm.profile.json "$out/crm"
node --test packages/pac-compiler/query-profile.test.mjs
# Optional real-browser check, using a preinstalled headless Chromium/Playwright:
PAC_CHROME=/path/to/chrome-headless-shell PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
  node packages/pac-compiler/query-browser-smoke.mjs "$out/catalog" "$out/crm"
```

The catalog fixture tests a buyer browsing order with an operator-only inventory query. The CRM fixture tests private opportunity and account reads. Both are synthetic proofs of the same platform primitive, not product implementations or production traffic. Fixtures live next to the profile tests and are not emitted in the build. Inspect the files rather than deriving expected outputs from the compiler implementation.

Outputs:

- `query-plan.json`: normalized operations with resolved numeric entity/field/relationship slots and role permissions.
- `query-runtime.mjs`: portable, dependency-free execution. Load the trusted plan and a typed complete snapshot with `createQueryEngine(plan, snapshot)`, then use `engine.run(actor, name, input)`.
- `query-http.mjs`: optional `createQueryFetchHandler(engine, authenticate)`. Accepts Fetch `Request`; returns Fetch `Response`. No server is started.
- `query-openapi.json`: OpenAPI 3.1 request/response descriptions and explicit host-auth requirement. No runtime auth scheme is silently assumed.

## Authoring contract

The top level names a schema, ID, roles, entity map and query map. All source keys are closed unless explicitly listed. A minimal isolated projection:

```json
{
  "schema":"pac.query-profile/v1",
  "id":"directory",
  "roles":["member"],
  "entities":{
    "entry":{
      "id":"entry_id",
      "tenant":"workspace",
      "fields":{
        "entry_id":{"type":"id"},
        "workspace":{"type":"id"},
        "owner":{"type":"id"},
        "label":{"type":"text","maxLength":60}
      },
      "access":{
        "member":{"read":["entry_id","label"],"where":[{"field":"owner","actor":"id"}]}
      }
    }
  },
  "queries":{
    "entries":{
      "entity":"entry",
      "roles":["member"],
      "select":{"id":"entry_id","label":"label"},
      "filter":{"label":["prefix"]},
      "sort":["label"],
      "order":[{"field":"label","direction":"asc"}],
      "maxPage":20
    }
  }
}
```

- Required types: `id` (restricted nonempty ASCII identifier), `text` (Unicode text with a bounded code-point count, default 240/max 4096), `int` (inclusive optional bounds, safe JS integers only), `bool` (no coercion), and `money` (integer minor units with a fixed three-letter currency label, optional bounds, default minimum 0). The runtime does not validate ISO membership, exchange rates, or currency precision. The label describes the units; no money arithmetic is performed.
- Every entity declares separate tenant and primary ID fields; primary IDs are unique **within** a tenant. Every record must provide every declared field, with no extras or coercion. Optional per-entity `relations` map names to `{"using":"local_reference_field","entity":"target_entity"}`; the target is the target entity's primary ID in the same tenant. Relation references currently require complete data and must resolve when the engine is prepared. A separate tenant's matching ID cannot satisfy the reference.
- `access` maps roles to an explicit `read` field allowlist and an explicit array of conjunctive row guards. Guards are `{"field":"x","value":...}` or `{"field":"x","actor":"id"}`. Actor-relative matching requires an ID-typed field. `where:[]` permits every row **in that tenant**, not across tenants; no query bypasses tenant scoping.
- A query declares `entity`, `roles`, output alias map `select`, and `maxPage` 1–100. A projection is a direct field or a single hop `relation.field`. A selected field, the base stable key, and related attributes must be readable by **every** declared role at compile time. If a role lacks the necessary field grant, author a narrower query; do not rely on client redaction. Relations are never general joins or recursive.
- Filter/sort aliases must be projected explicitly. `eq` supports all types; case-sensitive nonempty `prefix` is text-only; `lt`, `lte`, `gt`, `gte` are int/fixed-currency money only. A query declares allowed aliases/operators (no ad hoc selectors) and optional default `order`. Requests may send up to 12 filters and six sort keys. Strings use deterministic JavaScript UTF-16 lexical order, independent of locale. Sort is nulls-last in either direction; ties use primary ID ascending. Explicit `sort:[]` uses the primary ID alone.
- Within the authorized tenant, base row guards apply before projections or predicates. Related rows are independently scoped and guarded: if a related row is hidden, projected aliases are null, not its real field values. Hidden values cannot affect filter matching or relative order except through the observable null. An opaque relation and its null behavior are part of the authored public view; choose not to project it if even that signal is too much.
- Results are `{ok,items,count,offset,limit,nextOffset}`. Counts measure the authorized matching view before pagination. The current engine uses one immutable snapshot; offset pages are stable in that snapshot, not across snapshot replacement. Unknown/unauthorized query and malformed actor receive `QUERY_DENIED`; invalid inputs for an authorized query receive `QUERY_INPUT`. Source errors include a deterministic diagnostic code and field path; unsupported declarations fail closed.
- Snapshot caps: 10,000 total rows, 250,000 cells, and 2,097,152 total UTF-16 string code units. The current runtime scans and sorts the eligible subset in memory, not an enterprise data engine. Snapshot construction errors are host failures, not a query response.

## Integration boundaries

`authenticate(request)` is supplied by a trusted host and must return `{id,tenant,role}` from verified claims, not from a JSON body, query string, or unchecked forwarded headers. Handler responses are private/no-store. Requests with unapproved query selectors and raw SQL/JS are not accepted. Prepare the engine at snapshot load/refresh, **not** on each untrusted request. For production cookie-hosted routes the host remains responsible for its cookie, CSRF, origin, rate/quota and transport boundaries. No direct browser delivery of a multi-principal snapshot: code running in the browser cannot be a privilege boundary against its own operator. A browser-hosted single-user instance needs an already-authorized local replica; multi-principal policy must execute in a trusted host or guarded data adapter. Plans are compiled deployment artifacts, not user-submitted authorization rules.

Scope gates not implemented: cross-profile/app-manifest composition, filtered SQLite/Postgres/Dapr adapter, live query changefeeds, indexes, opaque cursors, multi-hop/collection relationships, optional relations, full-text search, mutation/reservation/outbox/auth adapters, formal proofs for queries, MCP/GraphQL mounting, and renderer lowering. Existing appgen and reference eShop are unchanged. Next, import this profile into app contracts and use the same authorization semantics for a selective store adapter and real generated views; neither a browser layout nor working checkout is claimed here.
