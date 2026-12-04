# Durable asynchronous decisions from App Contracts

A [generated create command](CREATING-ENTITIES.md) can declare one later decision. Normal appgen consumes the same local SHA-256 pinned `pac.command-profile/v1` leaf and generates the API, SQLite work ledger and optional bounded committed-state model. No renderer, webhook, route or provider implementation is authored per application.

This separates *we stored your request* from *the decision was made*. In the eShop-derived reference, creation reserves inventory and returns HTTP 202; a separately authorized synthetic operator may later confirm the request or decline and return the reserved units. In the independent CRM fixture, the same facility records a contact, then a CRM manager qualifies or archives it. Neither example contacts a provider; the eShop role name denotes the existing simulated decision boundary, not a charge.

## Contract

Add `defer` to one create command, declaring the **typed text** state `field`, an initial `pending` literal matching its create initializer, two to eight distinct named terminal `decisions` and explicit decision `roles`. Decision roles must be distinct from creator roles, have authorized access to the new row, and be permitted to read its primary ID and state. The state itself cannot also be a row-access predicate. The compiler rejects other commands that could change the lifecycle state or create a second pathway to that entity around the decision queue. This edition intentionally permits one deferred creator per entity.

Pin the exact deferred entry again under the independently reviewed `release-policy.commandEffects[COMMAND].defer`. Stage, roles and terminal choices are all checked. Assertions and policies carry through the existing command-plan digest. See both [order](deferred-fixtures/catalog.decision.json) and [CRM](deferred-fixtures/crm.decision.json) inputs used in their normal composed build.

An optional `reverse:{decision,field}` restores the exact positive integer decrement that creation applied to the existing tenant-scoped source record. Release authority also pins the source entity and tenant scope. Creation persists the source ID and actual applied amount as typed internal values. The resolve body cannot select a record, request a quantity, or pick a state beyond the named outcome. Before reversing, the host must still authorize the related row and field, and the sum must fit its typed storage bounds. An expired source grant, overflow or failed operation leaves both rows and the work item unchanged.

## Durable transport

The normal build command emits OpenAPI and the exact staged plan along with the existing frontend assets:

    node packages/pac-appgen/build.mjs APP.pac.json SCENARIOS.json FRESH_OUTPUT_DIR

This is presently a loopback synthetic command host with the existing explicit command enablement and host-established bearer principal. `createSQLiteCommandFixture` initializes an unused database bound to the plan hash. Existing fixtures do not silently migrate into deferred ones.

- **POST /commands/COMMAND** retains the normal typed create request. For a deferred command it responds **202** with the created record and a pending `job:{id,status}`, but only after stock or other source changes, the new row, the queue item and the exact acceptance receipt are all durably committed. Exact retry returns the original 202 even after a decision; use the normal read query for current state.
- **POST /commands/COMMAND/pending** accepts only `{limit}` (1–25). The decision principal sees `{ok,items:[{id,target}]}` for pending work in its tenant and current authorized record scope, filtered before limiting. It is a read, not a lease. Unknown jobs and cross-tenant or forbidden jobs cannot be distinguished by resolution.
- **POST /commands/COMMAND/resolve** accepts only `{id,decision}`. If still pending, the fixed typed transition, optional inverse and retained decision receipt commit together. Same job and same decision, even after acknowledgement loss or process restart, replay the exact prior response under current authorization. An incompatible second decision is 409; an impossible current stage is also 409. There are no automatic provider calls, retries, or extra triggers. Competing workers can read the same pending item; they cannot apply it twice.

The existing React bundle accepts a 202 and uses the same scoped readback. Product copy can say queued, and the typed query exposes the subsequently committed state. The optional [generated status view and history](STATUS-VIEWS.md) visibly displays updated decisions after a manual check. The browser does not auto-poll; there are no notifications or background worker execution, and users do not need a model to run the tested paths.

## Verification and boundary

    PAC_CHROME=/path/to/chrome-headless-shell \
      PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      TLA_TOOLS_JAR=/path/to/tla2tools.jar \
      node --test packages/pac-appgen/deferred-command.test.mjs

Independent tests cover SQLite/store restart, row and tenant denial, forged fields, wrong jobs and state, competing decisions, forced late rollback, same-key acceptance and decision replay, and writer SIGKILL after commit. Chromium verifies both generated apps at phone and desktop screen widths. The generated TLA+ models check record/job parity and the held quantity in one finite committed-state abstraction, with partial-enqueue and partial-settlement mutants; no SQL refinement, real identity proof, or general liveness claim.

This is one terminal decision, not a general scheduler or multi-step outbox. Worker leases, retries/dead-letter, retention/migration, live updates, orchestration of multiple providers, real authentication, actual payment/fulfilment and the complete eShop journey are outside this increment. The synthetic host caps stored jobs at 10,000 without deletion or automatic retention.
