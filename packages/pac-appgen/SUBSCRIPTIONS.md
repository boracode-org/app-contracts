# Typed query subscriptions and lifecycle actions

A composed PAC application imports a hash-pinned pac.subscription-profile/v1.
A subscription is a named read of an existing typed query, never a raw database
log. The query remains the source for projection, filters, scopes, types, ordering
and pagination. The subscription may narrow its roles and page size, not broaden
them. A view binds the same named subscription to its collection or create-result
readback. The compiler generates the plan and OpenAPI binding. An agent can use
the same typed snapshot and watch route without accessing the broker.

## One business authority, separate notification transport

1. The compiled command authorizes a host-bound actor, checks the revision and
   guards, and commits the entity and idempotency receipt. SQLite triggers
   co-commit a durable single-row high-watermark for admitted query dependencies.
2. The native relay sends only the store's opaque epoch and high-watermark through
   Dapr's real SQLite state transaction API. Dapr's configured outbox sends the
   invalidation through Dapr pub/sub. The private relay consumes that through
   Dapr streaming gRPC. The notification mirror is not authoritative business data.
3. At the browser edge, a POST server-sent event stream returns a currently
   authorized typed page. A cursor is encrypted and authenticated and bound to
   the store, query, role, identity, tenant and exact page parameters. Its page
   and authority watermark come from one database read transaction. No bearer
   key, query, or cursor enters the URL. No browser sees the broker or its API key.
4. Reconnect reads the latest authorized page, using the last cursor. It does
   not promise every intermediate state. A stale cursor beyond the authored
   revision window resets when the projection changed. Duplicate, late, unrelated
   or foreign-owner notifications cannot regress or broaden the displayed page.
   The host rechecks authorization before each delivery and at heartbeats.
   Revocation closes the stream and clears the UI. Broker loss labels the last
   confirmed page stale; it does not silently switch to polling.

The cursor and read projection are distinct from the business record's optimistic
revision. The separate local fixture profile is explicitly a same-process notification
adapter, not proof of Dapr Embedded in the browser.

## Lifecycle actions

An admitted single-entity command can bind a further app workflow edge to a received
decision: decisionOf names the existing deferred-created entity command, decision
names an allowed non-compensating outcome, and action names one app workflow edge.
The approved decision's value must equal the edge's source state. The compiler derives
the state guard, assignment and control availability; the browser supplies neither state
nor authority. Release policy pins the binding, and the new action's role must be distinct
from the decision worker, admitted for that edge, and scoped to records by actor identity.

Additional views compile from pinned App Contract views and DESIGN.md. They share one
React executable and retain their own generated route, schema, controls and role binding.
The first view is at / and secondary views at /views/<view-id>.

See the [qualification runner](../../reference/dapr-query-subscriptions/README.md),
[commerce contract](../../references/eshopondapr/realtime/README.md), and
[unrelated clinic contract](../../references/appointment-availability/README.md).
