# Generated query subscriptions with Dapr Embedded

Two reference contracts, one compiler and renderer: [eShop fulfillment](../references/eshopondapr/realtime/app.pac.json) and [clinic availability](../references/appointment-availability/app.pac.json). The root contract binds typed writes and reads, role-scoped views, subscription page limits, lifecycle rules, and DESIGN.md. The apps use synthetic fixtures. These are acceptance slices, not complete eShop or clinic products.

## Runtime and recovery

- An authoritative SQLite transaction commits the write, idempotency receipt, and invalidation journal together. The journal retries when Dapr is unavailable.
- The native Dapr Embedded v1.17.2 adapter uses SQLite transactional outbox, in-memory pub/sub and authenticated streaming gRPC. The pub/sub signal tells the generated host to re-read the authorized projection; it never supplies browser-visible records. This is not a single transaction across two databases.
- The browser receives an authenticated server-sent events stream, not direct broker access. Cursor recovery resumes or resets to a current authorized projection within bounded policy, not full event history. Duplicate and older signals cannot overwrite a newer projection. The browser profile under test is a connected client, not the separate WASM Embedded profile.
- The standalone process-local adapter is useful for development. The tested Dapr profile does not fall back to it when the broker is down. A durable multi-node broker, cross-node placement, and load qualification are future gates.

## Reproduce and inspect evidence

See the [native build and browser verification runbook](../reference/dapr-query-subscriptions/README.md), [typed subscription specification](../packages/pac-appgen/SUBSCRIPTIONS.md), and [qualification evidence](../evidence/pac-realtime-dapr-v0.1.json). Timing samples are local smoke checks, not throughput or p95 benchmarks. The finite TLC models are not implementation-refinement proofs.
