# Query target emission
The validated query plan is still normalized and authorized by the existing
query-profile compiler. This cutover moves query OpenAPI generation (envelope,
routes, paging, filters, projections, nullable joins, roles and response
schemas) into the authored compiler contract. The production wrapper serializes
the unchanged query plan and assembles one bounded emitted operation per
validated query. It does not infer field or authorization rules.

To regenerate, run `node references/compiler-core/query-emission/regenerate.mjs`
and compare its stdout with
`packages/pac-compiler/query-emission/targets.generated.mjs`.
`node --test tests/query-emission-cutover.test.mjs` verifies the seal,
differential parity with the original emitter, a maximum-size profile, and
that an authored response edit reaches the generated target without drift.
The old emitter is a tests-only oracle. No runtime query, authentication,
command, subscription, media, or view behavior is claimed to be newly verified
by this cutover.
