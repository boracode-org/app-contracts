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

The legacy workflow's type/brand facet combination is not yet covered:
view navigation currently supports one relation selector. No claim of
dual-facet parity, population-level latency, native app parity, or whole
app completion is made. The bounded TLC results cover the unchanged
deferred reservation and fulfillment models, not browse correctness
or JavaScript/browser refinement. No Lean or Dafny proof was run for
the new facet.
