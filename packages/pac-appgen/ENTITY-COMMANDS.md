# Pinned transactional entity commands

A pac.command-profile/v1 leaf lets an existing App Contract mutate an existing typed record or [create a typed record from an authorized related row](CREATING-ENTITIES.md). The normal app generator reads it through the same local-path/SHA-256 import mechanism as workflow and typed-query fragments. The profile cannot embed code, SQL, a renderer, a workflow, or an outbox. It is compiled against the exact merged typed-query plan and the application's roles. See [query composition](QUERY-IMPORTS.md).

## Authoring

The profile declares a unique ID and an object of named commands. See [catalog commands](command-fixtures/catalog.commands.json) and unrelated [CRM commands](command-fixtures/crm.commands.json). A command specifies:

- A defined typed entity, approved application roles that also have read grants, and exactly one scope: {"kind":"tenant"} or {"kind":"owner","field":"owner_id"}. The owner field must be a separate typed ID field. Existing entity row policies additionally apply before reads or writes. Owner scope means the entity field must equal the trusted actor ID, never an ID from input.
- An input object with named ID, text, integer, bool or fixed-currency money fields. This uses the same type and bounds grammar as the query profile. A money operand must match the target field's currency exactly.
- Before and after guard arrays. Each item declares a readable field, eq/ne (any type), lt/lte/gt/gte (integer or fixed-currency money), a typed operand ({"arg":"name"} or {"value":...}), and an author error code beginning with RULE_. Before guards see the saved row; after guards see the complete proposed row and cannot mutate it.
- A nonempty set of explicit assignments to readable fields: assign a compatible argument/literal, or add/subtract a compatible integer/money value from the original record. Every assignment is evaluated against the original row and validated against the declared target field. Identity, tenant, local relationship references, row-policy variables and any owner-field used by a command on the same entity cannot be changed.
- An allowlist of readable fields to include in the receipt. Grants must hold for every role that can invoke a command.

The synthetic release policy must independently pin each command's authority by name: commandEffects maps each command to its exact {entity, roles, scope, data:"synthetic"}. Missing, stale or broader rules, conflicting role/operation/surface names and unsupported authorship all fail closed before output. The generated manifest records command profile paths/hashes, a bound read plan and exact command-plan hash.

## Use the generated host

Use the same app entry point:

    node packages/pac-appgen/build.mjs APP.pac.json SCENARIOS.json FRESH_OUTPUT_DIR

A command-bearing app emits command-plan.json and command-sqlite.mjs alongside its workflow and query artifacts, plus exact OpenAPI payloads and a separate authority receipt. The fixture API createSQLiteCommandFixture(readPlan, commandPlan, trustedSnapshot, unusedPath) validates the synthetic snapshot and seeds a new owner-only SQLite file with active record revisions and a durable receipt ledger. A read-only fixture or unrelated plan cannot be activated as a command store.

For this loopback synthetic host the operator must explicitly enable PAC_ENABLE_ENTITY_COMMANDS=synthetic and bind PAC_QUERY_DB and PAC_QUERY_PRINCIPALS as in the query port. Tokens and DB files belong outside specifications and repositories. The local listener does not authorize external clients or send external actions. Authorization comes exclusively from the trusted host's token mapping, not JSON, browser claims, query parameters, role headers, a model, or an agent output.

- POST /commands/NAME/revision accepts only {"id":...} and returns {ok,id,revision} for a row currently visible to that command's actor. It never mutates.
- POST /commands/NAME accepts exactly {id,revision,key,input} and either returns {ok,id,revision,record} or a deterministic failure. Keys are 8–64 ASCII letters, digits, underscores or hyphens. Record revisions start at zero. The runtime never guesses a version and does not retry application commands.
- Unknown command/record or unauthorized scope are indistinguishable. Invalid input is 400, missing credentials 401, denied scope 403, stale revision or incompatible key reuse 409, guard/typed business constraint failure 422, and unavailable storage explicitly 503.

### Atomicity and replay

Each authorized update validates the current scoped row, checks typed guards and expected revision, then commits the record update, revision increment and retained response bytes together in one SQLite transaction with synchronous=FULL. SQL uses generated allowlisted identifiers and bound values; no submitted expression becomes SQL. A new key that loses a revision race does not mutate or consume a ledger row. Failure in receipt insertion rolls the row/revision back. Only committed successes use a ledger slot. No route updates a receipt after commit.

The durable key is scoped to tenant and principal. The fingerprint covers command, principal role, target record, expected revision and values in compile-time canonical input order. Same key and payload return the exact prior success body, including after process exit/restart and after later authorized edits. Different payloads, roles, or command names under the same key conflict once the caller is entitled to the current target; current authorization is enforced before reading a prior receipt, so revocation may deny a formerly valid replay. Keys cannot return another principal's receipt. This fixture port stops accepting new commits at 10,000 retained receipts or above 16 KiB per success response; it never silently prunes receipts.

## Verification and boundaries

    node --test packages/pac-appgen/entity-command.test.mjs
    PAC_CHROME=/path/to/chrome-headless-shell PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      node --test packages/pac-appgen/entity-command.test.mjs

The eShop order workflow pins its existing upstream-derived subcontract plus a synthetic catalog/inventory command profile. The separate CRM workflow/profile exercises owner scope and a multi-field revision. Independent checks use actual generated servers, two competing writer processes, an induced SQLite receipt-insert failure and an abrupt child process exit after commit but before any acknowledgement. The optional Chromium test uses the live API on generated same-origin loopback pages, not a catalog UI. No external request, real payment, actual sales record or user account is required.

The form described here mutates one existing row. For the additive 2–6 record SQLite form with typed relation bindings, see [Atomic commands over related existing records](ATOMIC-ENTITY-COMMANDS.md). Neither form includes creation/deletion, periodic idempotency retention, audited admin transfer, Dapr/Postgres, offline synchronization/outbox, production auth, payments or generated UI. It does not connect the eShop order lifecycle to stock writes. Existing TLA+, Lean and Dafny artifacts concern their prior workflow-scope assertions; the single-record form has runtime and compile checks, no new formal proof. The atomic form separately emits a bounded committed-state abstraction, not a runtime refinement proof. Process failure recovery is tested; power-loss, filesystem failure and multi-node durability are not claimed.
