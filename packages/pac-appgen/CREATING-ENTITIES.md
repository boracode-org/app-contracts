# Create a typed record from an App Contract

A SHA-256 pinned `pac.command-profile/v1` leaf can declare a command with `create`. This edition creates exactly one typed record from one pre-existing related record. It can change authorized scalar fields of that related record in the same SQLite transaction. It uses the existing app build, generated command API, synthetic SQLite host and React product renderer.

## Authoring

- Name the relationship participant and new entity. Give the related row the existing tenant or owner scope and declare typed caller inputs, guards, and explicit source reads/assignments. Leave those assignments empty when the existing row should not change.
- Declare the new entity's owner field and each field the command needs to initialize. The host assigns a fresh ID and derives its tenant and owner from the authenticated caller; they are not inputs. Every relationship to an existing typed entity is assigned from the verified source row's primary key, not directly from an untrusted field. Other fields may take checked arguments, checked source values, or compatible typed literals. Crucial row-policy fields must have fixed values, and the new record must satisfy its creator's actor-relative owner rule.
- Pin `release-policy.commandEffects` separately. A command requires the exact former-row scopes and mutable fields as well as the created entity, owner, initial fields and relationship bindings. Broader, missing and stale permissions fail compilation. Query grants remain independent.
- In a `pac.view-profile/v1` leaf, bind the selected related row and declare the form fields. Integer and text input controls are available; bounds remain enforced by the API. A creation view specifies a permitted readback query which filters by the new ID, with contract-authored formatting. The visible receipt shows only that contract-authored content, not storage revisions, and can receive post-submit keyboard focus.

See [buyer order request](create-fixtures/catalog.create.json) and [CRM contact creation](create-fixtures/crm.create.json), and the paired [buyer](create-fixtures/catalog.view.json) and [CRM](create-fixtures/crm.view.json) views. Both start with empty destination tables and compile through the same path.

## Execution

Use the normal App Contract build:

    node packages/pac-appgen/build.mjs APP.pac.json SCENARIOS.json FRESH_OUTPUT_DIR

The existing generated synthetic command API accepts the expected related revision, unique request key and typed inputs. First it checks the authenticated principal, current related row, scope, revision and guards. Then it inserts the new row, optionally updates the existing row, and persists the exact response bytes in one transaction. A repeat with the same key and identical payload returns the same prior ID and result, even after process restart, provided the caller still holds the required scope. A conflicting payload, stale revision, guard violation or failed receipt write does not create a row or partially update the related one. A command can read only the release-authorized source fields. SQL values are bound parameters.

An optional [deferred decision](DEFERRED-DECISIONS.md) returns HTTP 202 after atomically enqueuing a separately authorized decision.

An acknowledgement failure is visibly different from a rule rejection: **Retry same request** sends the body and key the browser already submitted, with no hidden retry. The browser does not invent records, infer that a submission succeeded, or treat a display rule as authorization.

## Evidence and limits

    PAC_CHROME=/path/to/chrome-headless-shell \
      PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      PAC_CREATE_SCREENS=/optional/existing/screens-folder \
      node --test packages/pac-appgen/create-command.test.mjs

The tests use two composed domains, real SQLite and Chromium: creation from zero rows, checked ownership and active readback, rejected forged ownership and relationships, quantity competition with no oversell, transaction rollback after a late receipt failure, and exact acknowledgement recovery across writer termination. The UI uses localhost synthetic identities only.

The catalog proves **order creation plus stock reservation**, not full checkout, payment, refund, resupply, or an eShop replacement. The CRM case proves creation of a new contact for an owned account, not a full CRM. General multi-create workflows, arbitrary relational writes, stale-plan migration, cross-process coordination outside SQLite, production identity, Dapr/Postgres parity, and offline reconciliation are outside this edition. The prior atomic transaction model is not a formal proof of this create runtime; this increment makes no new TLA+, Lean or Dafny claim.
