# Architecture and adoption options

The App Contract declares operation input/output, roles, command/query and agent visibility once. It generates OpenAPI 3.1, executable GraphQL and MCP tools. All three go through the same policy and typed operations. The browser uses Web Request/Response objects without a network; Node binds the same handler to loopback. The SDK stdio process exposes only a read-only synthetic tool and does not share browser state.

The same React view renders through DOM or Ink primitives, or directly to memory. Composition is modular at source level, not dynamic loading of remote microfrontends. Next, define versioned UI slots, interface compatibility and permissions before independent deployment. Start the backend as a modular monolith; split deployments only where isolation or scaling warrants it.

Independent practice notes use Yjs and persist in IndexedDB. The demo simulates two disconnected replicas; there is no network relay. Consent, evidence and score stay out of the CRDT. A real host must own scope, acceptance order, revision checks and idempotency in durable atomic storage. Separate device drafts/pending commands from accepted outcomes; do not let optimistic state grant recording or system permissions.

| Option | Choose it when | Cost / limitation |
|---|---|---|
| JS + Node with a Web Fetch kernel | One contract must run in browser, script tests and server. Default. | Keep Node-only APIs behind ports; browser is not a trusted host. |
| Browser Web Worker | Heavy evaluation starts to interrupt UI. | Message costs and lifecycle; not a security boundary by itself. Not shipped. |
| WASM adapter | Existing Rust/C logic or deterministic compute returns enough value. | Different host capabilities and packaging. Not shipped. |
| Browser VM | An unported service requires Linux or Node-specific behavior. | Startup/memory costs, no automatic production parity. Not needed here. |
| Yjs | Need collaborative notes/text and flexible transport. Shipped for a synthetic note document. | Own ACLs, remote sync and data lifecycle. |
| Automerge Repo | Need document history and storage/sync interfaces sooner. | Different data model; benchmark history size, concurrency and cold load. |
| Dapr Embedded fork | Need durable server workflows and delivery. | Pin Ronald’s exact fork and test outbox crash/retry; Dapr is not the browser kernel. |
| Pylon Sync | Need typed record replicas and row-policy sync. | The wider framework overlaps our stack. Qualify selective sync, permission revocation and portability before adopting it. |

Primary references: [Yjs](https://docs.yjs.dev/api/document-updates), [Automerge](https://automerge.org/docs/tutorial/local-sync/), [Ink](https://github.com/vadimdemedes/ink), [Dapr](https://github.com/dapr/dapr), [Pylon](https://github.com/pylonsync/pylon). No fork or managed service was installed.

Reject unknown and oversized inputs; authorize every operation and only publish opted-in MCP tools. Telemetry excludes payloads. Browser state and the public synthetic role tokens are never production authentication. Real authentication, tenant storage, grants and revocation, atomic dedupe and TLS belong on a trusted runner. OpenTelemetry can receive redacted runtime observations later; the current trace stays local.

TLC checks a finite consent model with four command IDs. It is not a JS refinement proof or a proof of distributed delivery. Add a receipt correspondence layer and explicit Lean lemmas before advertising formal verification of an app implementation.

## Version 0.3 portability gate

Focus Ledger has a separate contract, commands, roles, scope and output shape. Both it and RideAlong run unchanged on the same compiler and adapters. A bundle is statically registered by the host: manifest-declared schemas do not grant code execution and the runner does not install plugins from a URL. Dynamic module isolation is a separate requirement.

The format is deliberately a small versioned profile (formatVersion 1): flat required fields of string, signed GraphQL integer or boolean, nullable only in results. Commands need an idempotency field; an operation declares an output or references an output. Agents can read only explicitly exported queries. The host enforces the app-specific scope predicate from trusted identity. Every durable-store adapter must commit state, dedupe receipt and audit row atomically; the shipped reference store is in-memory and synchronous, not a distributed transaction implementation. Serialized data from another revision cannot be silently opened. Compatibility checks are conservatively structural; they do not certify behavior-preserving schema edits.

Scenarios are authored alongside the contract, replayed against network-free Fetch, real Node HTTP, and GraphQL; the browser exercises its own in-memory REST and GraphQL runners. The SHA-256 receipts identify the contract, runner and pass counts. These checks do not benchmark an LLM or replace a gated app build.
