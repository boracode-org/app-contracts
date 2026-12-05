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
