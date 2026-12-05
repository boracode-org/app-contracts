# Generated PAC realtime qualification

The connected reference runs real native Dapr Embedded, SQLite state, the Dapr
transactional outbox, in-memory pub/sub, and gRPC streaming subscriptions. App data and
receipts stay in the authoritative transactional command store. The browser sees a
contract-approved SSE projection, not the Dapr API. A crash can be repaired from the
durable command store, not retention in the in-memory pub/sub component.

## Reproduce

Use Node 22+, the PAC compiler and its pinned DESIGN.md dependency, Playwright with a
compatible Chromium binary, and an existing Dapr Embedded checkout whose go.mod pins
Dapr and components-contrib v1.17.2.

Build the relay in a new directory:

    bash reference/dapr-query-subscriptions/build-native.sh /path/to/dapr-embedded /tmp/pac-dapr-native

The builder passes upstream [v1.17.2 default header/body sizes](https://github.com/dapr/dapr/blob/v1.17.2/pkg/runtime/config.go)
if omitted by the Embedded wrapper; its zero-value configuration could not carry an
authenticated gRPC stream. The change is isolated to a temporary build copy. It does not
modify or publish the supplied checkout. All services bind only to loopback.

Run the complete qualification. Work and evidence directories must already exist.

    PAC_DAPR_BIN=/tmp/pac-dapr-native/dapr-query-broker \
    PAC_CHROME=/path/to/chrome-headless-shell \
    PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
    PAC_REALTIME_WORK=/tmp \
    PAC_REALTIME_EVIDENCE=/path/to/evidence \
    node reference/dapr-query-subscriptions/qualify.mjs

The harness builds both references from new output directories, drives actual generated
browser routes, and requires byte-identical renderer and host executables across the
different domains. It verifies live arrival, offline buyer catch-up, replay-window reset,
broker and authority restart, exact command retry, duplicate/late events, owner/tenant
isolation, revoked sessions, keyboard actions and 390px/1365px layouts. An optional
PAC_REALTIME_LOCAL=1 run is labeled separately and never substitutes for Dapr evidence.

## Scope

This is a connected native qualification, not the user's exact browser Embedded WASM
build, native device packaging, production credential service, P2P network, or a
durable distributed broker. Fixture payments and shipping are synthetic only.
The bounded TLA+ checks and seeded counterexamples establish results for that model,
not a refinement proof of JavaScript, SQL, browser APIs, or Dapr. No Lean/Dafny
implementation proof or production deployment is claimed.

See the [typed query subscription spec](../../packages/pac-appgen/SUBSCRIPTIONS.md).
