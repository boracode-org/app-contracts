# PAC-ADR-002: One authority per state scope across placements

Date: 2026-12-05. Status: accepted direction; runtime qualifications are per profile.

## Context

One App Contract should run in a browser, standalone process or connected host
without equating the browser with an authenticated server. Sync, retry and
distributed delegation can manufacture duplicate or unauthorized writes.

## Decision

Use the same typed operations and core semantics across compatible hosts.
Resolve capabilities and principals at host boundaries. A browser may own
local-only state or stage pending edits; an authenticated host owns writes to
shared records and secrets. Server-backed realtime emits a typed, filtered
projection with cursor recovery. Outbox and replay are explicit; a logical
node is not a grant. Prefer compatible Dapr Embedded components for the
reference adapter instead of inventing replacements. CRDT only where the
domain's merge semantics permit it.

## Alternatives and consequences

Reject implicit mutation authority for clients and default microservice
splitting. A second embedded runtime is useful only when exercising the same
capability semantics with bounded authority. End-to-end test role revocation,
two-client ordering, lost acknowledgement, restore and denied access before
expanding a profile. Multiply deployment modes only after each mode shows its
own receipt. Current browser, native and server-side proofs are scope-specific.
