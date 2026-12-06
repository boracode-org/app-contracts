# Atomic commands over related existing records

Use the same hash-pinned pac.command-profile/v1 leaf and normal appgen entry point as [single-record commands](ENTITY-COMMANDS.md). An author chooses the atomic form by declaring **records** and **bindings** instead of a single entity and scope. A generated app may contain both forms; legacy command bodies, return schemas, authority policies and idempotency behavior remain compatible. Both forms share one durable ledger in that compiled app. The artifact does not migrate a persisted database from a different plan; mismatching databases fail closed.

## Authoring

- **records**: a map of 2–6 aliases, each declaring an existing typed entity and its own tenant or explicit owner scope. One trusted principal must be authorized for every record. All targets and their actual binding fields must be readable for each command role.
- **bindings**: connected edges of {from,relation,to} between aliases. Each relation must be a typed relationship already declared on the source entity, targeting the correct entity on the destination. Require all stored reference values to match submitted, independently scoped target IDs. Disconnected/duplicate/missing/mismatched bindings are not supported.
- **input**: typed named arguments as in single-record commands. Before and after contain {ref:{record,field},op,rhs,code}. Operands can use {arg:...}, {value:...} or a readable {record,field} of the same type/currency. Before guards see the current rows; after guards see the whole proposed snapshot.
- **set**: an alias-keyed map of explicit field assignments; every participant needs at least one. Assignment operators evaluate against the original snapshot, not earlier textual assignments. Identity, tenant, typed relationship ID, visibility fields, and any owner field used for a command on the same entity are immutable through this path.
- **returns**: an alias-keyed map of allowed, readable receipt fields.
- **commandEffects**: independent exact release policy for each atomic operation, {roles,records:{alias:{entity,scope,fields}},bindings,data:"synthetic"}. The declared mutation fields and relation topology cannot silently broaden beyond the release policy.

See the authored [stock/order profile](atomic-fixtures/catalog.atomic.json) and unrelated [CRM engagement profile](atomic-fixtures/crm.atomic.json). The eShop-derived proof uses two persisted, pre-existing synthetic rows (a stock item and an awaiting order), not a new order disguised as a write to a placeholder. It tests a contract-defined **new atomic combination** against the eShop lifecycle reference, not a claim that upstream eShop already implements this transaction. CRM binds an existing opportunity to its existing account and independently exercises owner scope.

## Generated API and persistence

The existing host's synthetic enablement and explicit trusted local principal mapping still apply. The generated routes have the same paths as unary commands, distinguished by their typed shapes:

- **POST /commands/NAME/revision** accepts {"records":{"alias":{"id":"existing-id"}, ...}} and returns current visible/bound revisions from one read transaction. No mutation.
- **POST /commands/NAME** accepts {"records":{"alias":{"id":"existing-id","revision":0}, ...},"key":"client_key","input":{...}} and returns all aliases with their ID, new revision and authorized projection. No IDs or expected revisions are invented by the compiler.
- Invalid or duplicated physical targets are 400; any missing/forbidden record is 403 without naming the failing alias. A mismatched typed relationship is 409 (COMMAND_TARGET_MISMATCH) after all targets prove visible. Stale revision, incompatible key reuse and guard/constraint failures retain their existing meanings.

SQL authorizes and loads each record before effects, in stable physical (entity name, ID) order. Then it validates every binding, key, before guard, proposed field, after guard and current authority before doing writes. The updates and the retained response commit under one SQLite transaction; if a later UPDATE or the receipt insert fails, no row, revision or receipt can persist on its own. Retry permissions are checked on every participant before receipt lookup. The key scope remains tenant/principal, and the fingerprint covers command, role, canonically ordered target IDs and revisions, and typed input. No hidden retries are performed.

Integration checks cover eShop and CRM live generated loopback APIs, actual Chromium calls (no external requests), a confirmed first SQL update followed by forced second-record failure, two competing processes, exact replay across process restart and after lost acknowledgement, and replay denial on a now-forbidden second record. These are SQLite runtime checks, not a model proof.

## Finite model evidence

Each atomic command additionally generates PacAtomic_NAME.tla and its TLC configuration. The abstract model uses the actual participant aliases, two competing keys, Boolean authority/guard flags, one initial revision window, commit/rollback and lost/replayed acknowledgement. It verifies no partially committed revision set, one receipt iff all revisions advance, valid state types, and acknowledgement only with a receipt. A verifier test plants one partial-write transition and requires TLC to reject it with an AtomicRows counterexample. The model is not a refinement proof of SQLite or HTTP; it does not model authorization implementation, requested data, all guard values, process races, filesystem faults or multi-region durability. No new Lean/Dafny proof is claimed.

Run from the repo:

    TLA_TOOLS_JAR=/path/to/tla2tools.jar PAC_CHROME=/path/to/chrome-headless-shell \
      PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      node --test packages/pac-appgen/atomic-command.test.mjs

Browser and TLC tests explicitly skip if their executable path variables are absent; the SQLite runtime tests still execute.

## Deliberate limits

Existing rows only; no entity creation/deletion, checkout orchestration, durable external events/outbox, process-to-process principal delegation, cross-tenant or cross-database transaction, live payment, auth change or generated UI. The reference test is a reusable platform proof, not a fully shipped eShop or CRM implementation. The next gate is to compose and generate usable views that read and invoke the same authorized contracts.

## Bounded owner collection submission

A collection command is a separate form in `pac.command-profile/v1`. It
declares one typed owner-scoped entity, a bounded active predicate, a typed
value that clears that predicate, a readable snapshot projection, and a
named deadline effect. Optional totals multiply a projected nonnegative
integer quantity by a projected exact minor-unit amount, then sum within
the compiler-checked bound. The independent release policy must match
the collection shape, scope, inputs' effect boundary, and event identity.
No caller-supplied row subset, tenant, owner, price, or total is accepted.

The generated review endpoint returns the entire bounded active collection
with a version digest; the generated submit endpoint takes that digest,
the request key, and typed inputs. In one authority transaction it records
the immutable result, one logical deadline/outbox row with the result ID,
consumes the reviewed rows, and retains the response. An authenticated
exact retry looks up its owner-scoped receipt before looking at current
basket rows. This is critical when the original active rows are gone or a
newer collection exists. Distinct actors cannot reuse that receipt.
Cap overflow, stale content, malformed input, incompatible reuse, and
database failure fail closed.

The configurable React review panel consumes the same compiled routes and
uses the same key on an ambiguous reply. The synthetic eShop uses fixture
shipping/payment references. This form does not run or publish the
deadline, reserve inventory, call a payment service, or migrate previous
database versions. Its app outbox is distinct from the Dapr projection
invalidation path. Browser-side retry state stays in the open tab.
