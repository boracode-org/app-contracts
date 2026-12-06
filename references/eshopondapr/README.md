# eShopOnDapr reverse specification

**Readiness: contract and evidence only.** Upstream: [eShopOnDapr](https://github.com/dotnet-architecture/eShopOnDapr/tree/ad9a07b4d2b4aa564c53bcefcca25744642dc243), final main snapshot used here. PAC source: [5c6e2cd](https://github.com/boracode-org/app-contracts/tree/5c6e2cdacc1eebf8403031aab72390bb9f58614a). No upstream launch, networked App Contracts generation, integrated browser demo or native release. No edits to compiler, renderer, adapters, or the paused merchant prototype.

## Full application target comes before implementation

The [full application target](contracts/full-application.reference.json) composes the reference inputs and maps each item in the upstream source inventory to a requirement and acceptance scenario, or an explicit exclusion. Author against that complete scope, not against what today's generators can lower. A missing primitive is a compiler/runtime backlog item, not a reason to leave the behavior out or handwrite it in the generated application.

Checkout has **two** commit boundaries: first accept one immutable reviewed basket revision and return a durable Submitted receipt; after the grace period, reserve every SKU or none before requesting the simulated payment decision. This keeps the upstream Submitted/cancel UX while fixing the non-atomic stock behavior. Live payment, refunds, and merchant authoring are not upstream release requirements; the optional returns/reconciliation extension is synthetic and separate.

The root is intentionally a proposal; `node --test references/eshopondapr/full-application.test.mjs` checks authoring coverage, links, pins, and negative controls, not deployed behavior. The existing [basket evidence](realtime/basket-qualification.json) remains evidence for its tested slice only. Generation, executable acceptance, native/browser-WASM parity, performance and formal evidence are separate gates.

## What came from the source

- First journey: [Catalog](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Web/BlazorClient/Pages/Catalog.razor#L16-L81) provides brand/type facets, responsive grid, pagination, and a buyer-only add action. The [controller](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Catalog/Catalog.API/Controllers/CatalogController.cs#L15-L89) exposes lookup GETs, not keyword search or a merchant catalog editor. An administrator's product authoring is a new product requirement, not something reverse-engineered from this reference.
- Checkout accepts an event, it does not synchronously confirm payment. [Basket checkout](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Basket/Basket.API/Controllers/BasketController.cs#L46-L84) returns 202; an order actor sets a timer, confirms stock, and reaches a [simulated payment decision](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Payment/Payment.API/IntegrationEvents/EventHandling/OrderStatusChangedToValidatedIntegrationEventHandler.cs#L20-L47). The scoped order projection and notifications arrive later. Customer cancellation is shown for Submitted only; shipment is a backend API, not a merchant screen.
- Deliberate PAC corrections, not parity claims: a [failure callback](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Ordering/Ordering.API/Actors/OrderingProcessActor.cs#L126-L138) sets actor state to Paid before [publishing Cancelled](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Ordering/Ordering.API/Actors/OrderingProcessActor.cs#L273-L282). The production contract must keep both authoritative state and projection Cancelled on failure. Stock is checked before payment but not reserved, and [paid processing can decrement below zero in the reference model](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Catalog/Catalog.API/Model/CatalogItem.cs#L41-L49). Require an atomic reservation in the new implementation. Do not carry raw card data from the reference into PAC. The cancellation route's per-order ownership is not established in the inspected source and must be independently verified in PAC.

The full [journey inventory](journeys.json) uses namespaced exact source paths, pinned line ranges and explicit observed/proposed statuses. It includes role, route, network/notification boundary, and documented deployment modes. The route inventory and all line ranges are independently checked against the pinned source. No visual state was observed by executing upstream.

## What an author has specified

| Input | Status |
| --- | --- |
| [Reference manifest](reference.pac.json) | Pinned review bundle, deliberately not accepted by current PAC composer |
| [Catalog, basket, queries and projections](contracts/catalog.reference.json) | Proposed generic data model; compiled UI/API/data bindings not available |
| [App experience](contracts/experience.reference.json) | Proposed declarative view trees, design tokens, route/role navigation, loading/empty/failure, keyboard/focus and motion constraints |
| [Durable effects, profiles and recovery](contracts/integration.reference.json) | Proposed durable timers, payment fixture, state/ownership, event/projection semantics |
| [Synthetic fixture world](fixtures.reference.json) | 13 product records, near-tied sort keys, multiple principals, competing last-unit baskets, nonproduction payment cases |
| [Ordering root](ordering.pac.json) + [import](contracts/order-lifecycle.json) | Current PAC composes and generates a **single-order** synthetic status machine (no actual external actors, connection, timers, payments, inventory reservation or row authorization) |
| [Acceptance vectors](acceptance-vectors.json) | Independent expectations for the compiled subset and explicit future runtime gates |

The projected ordering behavior includes role-bound commands, one numeric subtotal, explicit stock and payment outcomes and terminality. It deliberately models only visible Submitted cancellation, stricter scope than upstream controller behavior. It deliberately takes a reviewed synthetic subtotal argument because catalog lookups are not lowered; never expose that fixture command as a checkout authority. The independent test demonstrates that a role-only executor cannot protect an owned row. Its passing result documents a known gap, not authorization. Generated OpenAPI/MCP describe isolated action primitives, not deployment-ready services.

## Generic compiler backlog, in dependency order

1. **Entities, relationships, typed inputs and query projection.** Lower strings, money, principal IDs, aggregate keys, lists, optional filters, sort+paging and exclusion of private fields to schema/API/storage/validation. Qualify against eShop catalog and one unrelated entity model, not merchant-specific lowering.
2. **Multi-instance, row-scoped actions and transactional effects.** Bind identity to ownership for writes, reads, projections and notifications; add version checks and idempotency keys scoped to the entity. Declare stock reservation/commit/release using generic transactions and contention tests.
3. **Durable event/timer/projection semantics.** Add scheduled triggers, retries, outbox/inbox dedup, monotone projection updates, and revoke/resume verification. Out-of-order or late results cannot resurrect cancelled work.
4. **Declarative renderer.** Compile role-aware route trees, collection/forms, focus/layout/token/motion and failure states to browser UX. Exercise 390/1280 widths with keyboard and reduced motion, no hand-authored route screens. Verify agent surfaces independently.
5. **Runtime adapters and operating evidence.** Start with the synthetic simulator; qualify a tokenized payment sandbox separately, then monetary refund/reconciliation under independent receipts. Checkout lineage must survive seeded upgrades; do not publish production readiness based on generated checks or a formal state projection alone.

## Reproduce in the pinned PAC checkout

With the upstream archive extracted into a disposable directory and existing PAC dependencies available:

```sh
node packages/pac-appgen/build.mjs references/eshopondapr/ordering.pac.json references/eshopondapr/scenarios.json /tmp/eshop-order-proof
node --test /tmp/eshop-order-proof/*.test.mjs
PAC_ESHOP_SOURCE=/path/to/pinned/eshop node references/eshopondapr/independent-check.mjs /tmp/eshop-order-proof
```

[Receipt](verification.json) scopes the results. No real provider, event broker, credentials, or application runtime was started. Generated compiler outputs stay out of this source bundle.

## Generated multi-row checkout, grace, and stock

The [composed realtime profile](realtime/app.pac.json) is separate from the single-order model above. Its [reviewed basket command](realtime/contracts/basket.commands.json) binds existing workflow actions to a generated collection executor. The [basket view contract](realtime/contracts/basket.view.json) supplies the cancel action's wording; the shared renderer supplies keyboard, status and retry behavior. No reference-specific endpoint is needed.

- Submit creates the immutable reviewed basket, Submitted state, deadline and retained response together. The buyer can cancel only before the authority's deadline and only their own order. At the exact deadline the clock role wins; cancellation does not restore basket lines.
- The clock and catalog roles have separate pending queues and cannot act as the buyer. The catalog decision groups the captured demand by product, checks every requested quantity under one transaction, and records either all the holds and a stock-confirmed receipt or zero holds and a stock-rejected receipt. A retained response is scoped to the same principal.
- The synthetic host can bind the contract's clock, catalog and payment roles to existing admitted principals for one tenant. The existing Dapr signal stream wakes that host; its existing heartbeat reconciles missed or delayed signals. Neither path trusts a payload to authorize an order. A single SQLite authority owns the deadline, current phase, immutable rows, holds and retained receipts.
- A successful hold queues one synthetic payment in the same transaction. The immutable fixture choice selects accept or decline; the payment worker never trusts a caller-supplied outcome. Accept commits the holds; decline restores the exact held stock and records released holds without deleting the audit rows. A cancelled or insufficient order never queues payment.
- This is not Dapr Jobs, a business-event replay log, a real payment rail or a distributed scheduler. Settlement fails closed if restoring stock violates scope or bounds. Durable multi-host operation, production clock discipline, migrations and the live buyer/fulfillment projection are distinct gates.

For a synthetic host using the existing Dapr profile, set PAC_COLLECTION_WORKERS on the host to an array of explicit bindings. This example uses the fixture principals:

```json
[{"command":"submit_reviewed_basket","tenant":"north","workers":{"expire":"dispatch_clock","reserve":"dispatch_catalog","payment":"dispatch_payment"}}]
```

Without this flag no due work executes automatically. Bindings for unknown roles, actors, tenants or commands fail closed; revocations are checked before each phase. Each wake attempts at most 16 transitions, with an authored per-stage batch limit.

```sh
node --test tests/eshop-collection-lifecycle.test.mjs
BUILD=$(mktemp -d)
node packages/pac-appgen/build.mjs references/eshopondapr/realtime/app.pac.json references/eshopondapr/realtime/scenarios.json "$BUILD"
node references/eshopondapr/realtime/verify-collection-lifecycle.mjs "$BUILD" /path/to/tla2tools.jar
```

The generated TLA+ checks are bounded committed-state checks, not a refinement of SQLite or proof of worker liveness.

## Buyer history and assigned fulfillment

The checkout receipt links to the generated **Your orders** view. The separate **Checkout fulfillment** view uses the same order identity and exact reviewed subtotal. The lifecycle binds the typed projection to the buyer and an explicitly assigned synthetic desk. Submit, cancellation, stock and payment each update the projection in the authority transaction. Marking an order shipped requires that order to be paid, the correct desk and tenant, and the current projection revision. The canonical state, projection and shipment receipt either all commit or all roll back.

The older reserve-first fixture remains for regression coverage; its history is not the reviewed checkout's order history. This release does not call a carrier, migrate existing ledgers or claim full upstream eShop parity. The TLA+ projection model is finite and complements, rather than replaces, the generated-host/browser and independent SQL fault tests.

## Original order lines

The generated checkout now snapshots the product name together with the server-reviewed SKU, quantity and unit price. It writes a typed, immutable line projection in the same SQLite transaction as the buyer's order. The existing generated buyer and assigned-desk views fetch only a selected order's original lines. A same-tenant buyer or operator cannot read a line unless their principal passes both the line and the parent order scopes. Catalog edits after submission do not alter the display or fulfillment data.

The [coverage matrix](coverage-matrix.json) tracks all 18 pinned upstream journey entries, including exclusions and gaps. It does not conflate synthetic qualification with a complete upstream release. In particular, the original order route/deep link, identity provider, shipping-address workflow, standalone and distributed deployment qualification remain distinct gates.
