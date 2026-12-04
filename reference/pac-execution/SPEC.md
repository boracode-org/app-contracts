# PAC execution contract v0.1

This contract defines how a Portable App Contracts operation runs when the same app is standalone or attached to a backing authority. It does not choose a UI framework, a use case, a state engine or a transport for every app.

## Agent-first API

A caller discovers a contract version, the identity of its authority and the operations its session can use. An operation declares a stable ID, input and result schemas, kind, permission and execution class. Commands take a stable caller-generated request ID. Permission-filtered discovery is an affordance, never proof that a later call remains authorized. The static manifest and MCP tool descriptors are generated from the same definitions; the manifest is not an MCP server. An actual MCP or HTTP binding MUST authorize again and bind the authenticated caller to a target scope. Developers can use the same bindings; a GUI is optional.

| Execution class | Behavior |
|---|---|
| Portable | Pure deterministic function usable in-process or in a worker, without credentials or network. Browser/server outputs should match. |
| Device | A local authority may commit operations explicitly scoped to that device. Do not report a synchronized or server-confirmed write. |
| Authority | A standalone install may bootstrap a local trust domain as its actual authority. A connected app may send to a configured server or a trusted relay for that same logical authority. Losing network never promotes the client to authority. |
| Host-only | Invoke a narrowly defined capability through trusted native IPC or an authenticated app gateway. No automatic execution in a browser, no arbitrary URLs, raw sidecar access, or shared tokens. |

Connected and standalone use one contract and operation IDs. Promotion from standalone to shared requires explicit enrollment and migration; it is not automatic failover. A candidate peer is not an authority. Cross-machine task execution, when added, MUST authenticate the peer, fence ownership and transfer the correct scope with explicit acceptance.

## Delegation and receipts

- A trusted route belongs to one configured authority and accepts the same authenticated intent. Routes may relay or serve through the same durable journal. They MUST NOT be independent effect writers. Reauthorize on acceptance; a denial, validation error or conflict is not failover.
- All authority operations write intent before sending. A definitive pre-dispatch refusal is queued; a send with no trustworthy receipt is uncertain. Retry only against the same logical authority, with the same operation and request ID. The authority commits the result and outbox intent atomically. A replay returns the original receipt; a rewritten request under the same ID conflicts.
- Operation keys are isolated by contract, scope, principal and request ID, inside the authority's store. The caller cannot supply identity, scope, route, service address or permission.
- If access is revoked before a previously unsent intent reaches the authority, reject it. If the caller may already have committed and now cannot read the receipt, report unresolved. Do not imply that nothing happened.
- Confirmed means committed by the named authority, never that an external effect was delivered. Effect adapters own delivery retries and should return separate receipts; this prototype records, but does not deliver, outbox entries.
- Production queues need bounded size/retention, encryption where required, and reconciliation of in-flight receipts. Reference fixture is single coordinator per client store; no cross-tab worker election or browser data-retention promise.

## Frontend Dapr surface

Frontend code uses PAC capability IDs. A Dapr Embedded runtime may be present in a worker for approved nonsensitive components; that worker provides isolation for app code organization, not a trust boundary from the user or same-origin scripts. With native Dapr, the frontend reaches the capability through a broker. Provider credentials and privileged bindings remain behind a trusted native host or a remote authority. A hosted frontend calls a same-origin app gateway instead of the raw sidecar. Keep sidecar allowlists and credentials as defense in depth. Revocation cannot retroactively hide bytes previously given to an offline replica.

Version one implements the minimal readiness capability against a real loopback Dapr Embedded process; it does not retest in-browser Dapr Wasm, launch a production API gateway, or grant frontend access to secrets. Its HTTP command tests use synthetic authenticated loopback routes sharing SQLite. IndexedDB was tested using a headless simulation, not a browser device. Real cross-host identity, port mappings, PowerSync transport and Postgres-backed effects require later runs with identical published conformance vectors.

## Executable reference patch 0.1.1

[ADR-002](ADR-002.md) defines canonical fingerprints, legacy-compatible replay and Unicode field validation. Stable operation and authority identities are unchanged. Static schemas now explicitly say which text must contain a non-whitespace code point. This does not extend the fixture into a production JSON gateway.
