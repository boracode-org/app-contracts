# ADR: Reuse the embedded runtime's direct component API in browsers
Status: accepted for the connected appointment fixture. This is not an assertion that every Dapr capability runs in every browser.

The browser host may supply a Dapr Embedded build exposing the in-process component API. An embedded local state component is the only browser capability exercised here. The tested host runs Go WASM in a dedicated module worker and uses a wa-sqlite state component. Browser-to-worker calls are messages, not HTTP fetches to a sidecar. Hosts are responsible for provisioning and verifying the runtime assets. Assets are same-origin and served from a fixed list; no third-party runtime fetch is required by the running fixture.

Browser queue writes must await a committed storage result. An unavailable configured runtime fails closed. Reconnect replays an unchanged command with its original idempotency key after resolving the authenticated role; it cannot authorize or simulate a booking. The fixture's remote HTTP and native SQLite authority remain separate. The standalone compatibility example remains a test fixture, not the configured runtime for this integration.

Neither possession of browser storage nor control of worker messages grants server authority. This is one trusted-origin tab/client, not an origin security sandbox, multi-user replication profile or full browser Dapr. The test does not qualify schedulers, actors, workflow, service invocation, browser-hosted confidential secrets or peer discovery.
