# eShopOnDapr: generated fulfillment and buyer tracking

This composition imports the upstream-derived workflow, typed queries and commands,
buyer and staff views, design, fixtures and subscriptions. There is no eShop-specific
renderer, browser runtime, or event adapter.

The upstream [ship endpoint](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Ordering/Ordering.API/Controllers/OrdersController.cs#L36-L56)
calls the [actor's Paid → Shipped transition](https://github.com/dotnet-architecture/eShopOnDapr/blob/ad9a07b4d2b4aa564c53bcefcca25744642dc243/src/Services/Ordering/Ordering.API/Actors/OrderingProcessActor.cs#L172-L188).
The separately authorized staff UI and per-desk record assignment are deliberate PAC
additions, not claims about eShop's shipped UI.

The buyer reserves synthetic stock and follows the persisted order without refresh.
An independent synthetic payment role settles it without collecting any money.
The generated /views/fulfillment can mark only paid orders assigned to its authenticated
desk. It does not generate a shipping label or contact a carrier.

The wider reverse spec and parity gaps remain in the [eShop reference](../README.md).
Run both generated use cases with the [Dapr qualification runner](../../../reference/dapr-query-subscriptions/README.md).

## Buyer catalog: brand and sort

The buyer view now exposes the source-observed single brand facet and
name/price orderings. The same generic navigation used by Jellyfin builds
this UI from pinned `read.json` and `view.json`. The buyer's selected
brand, search and sort key determine the live typed query; the host does
not accept a private or other-tenant brand as a visible section.
Synthetic Summit stock is assigned to a visible brand for this journey;
no production catalog data is used. The old wider reverse-spec README
describes the initial isolated machine and is not the current connected
capability report.

The independent connected test drives the actual generated browser,
keyboard controls, Dapr and SQLite, and checks a second tenant and the
existing fulfillment path. The separate contract-only test checks
byte-identical builds, then changes the All label and default sort in the
contract without generator edits, and rejects an invalid filter binding.
See [qualification receipt](brand-qualification.json).

### Combined brand and type

Both selectors are authored in the buyer contract and execute as an intersection
before sort and pagination. Each can be cleared independently, and the set of
choices is scoped to the authenticated buyer's tenant. The same generic view
still compiles single-selector Jellyfin. See the [dual-facet test record](dual-facet-qualification.json).
The prior single-brand receipt above remains historical.

This remains a synthetic connected commerce reference, not full eShop parity,
a production service, or a performance SLO. Multiselect and per-facet counts
are not part of the pinned upstream journey. Existing workflow proofs do not
establish facet correctness, native installation, or production assurance.

### Durable buyer basket

`/views/basket_add` adds quantities from the scoped catalog, and
`/views/basket` shows active lines and lets the buyer change quantities.
Saving zero removes the line from the active view without deleting its
history. Both views, live readback and idempotent owner-scoped commands
are authored in composed App Contracts, on the same SQLite/Dapr host.
Adding a line does not reserve inventory. No payment or external call is made.
The [basket receipt](basket-qualification.json) records tests through the generated
browser and HTTP routes, including restarts, identical replay, a stale edit and
tenant/owner isolation.

This release uses explicit generated routes. It does not yet provide a unified
catalog-to-basket navigation affordance, combine the same SKU added with
distinct intents, or checkout a whole basket atomically. The single-item
order and fulfillment tests above continue to be a separate qualified path.
No new Lean/Dafny proof, production migration, or full-app qualification is
claimed.

### Reviewed line prices

The buyer's basket view reads the persisted, typed USD unit price that the
server captures from the catalog when a line is added. An unrelated catalog
update does not reprice a saved line, and changing its quantity does not
rewrite the unit price. The independent generated SQLite test exercises a
catalog-only reprice, replay after reopening, buyer isolation, and rejection
of an attempted client-supplied price. This does not implement an aggregate
basket revision, checkout submission, reservation or payment.

### Generated checkout submission

The basket now generates a whole-basket review and a Submitted receipt
from a bounded collection command. The HTTP transport returns 202; the
receipt is not a payment approval or a stock reservation. The generated host
captures the exact displayed values, consumes only the reviewed active
rows, and saves one deadline and one logical outbox record in the same
SQLite commit. After an ambiguous reply, the browser's retry keeps the
original request key and snapshot rather than forming another order.

This slice uses synthetic references, fresh fixture stores, and the existing
Dapr invalidation adapter. The durable effect is not yet dispatched.
Cancellation, post-grace reservation, simulated settlement, full app parity,
existing-database migration, and browser Embedded WASM remain unqualified.
