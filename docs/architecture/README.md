# PAC architecture handbook

PAC uses a **contract compiler with a functional core and imperative hosts**.
Host ports are typed. Browser, CLI, React renderers, HTTP and storage adapters
do not redefine authorization or domain semantics. The deployable reference is
a modular monolith by default, not a network service per module. Extract a
module only when a measured isolation, scaling or deployment requirement needs it.
Command/query separation is selective, and an outbox is not an event store.

- [C4 views and delivery sequence](c4.md)
- [PAC-ADR-001: evidence for generation and promotion](decisions/PAC-ADR-001-evidence-and-promotion.md)
- [PAC-ADR-002: authority across runtime placements](decisions/PAC-ADR-002-runtime-authority.md)
- [Infinitary crosswalk and 2026 research](work-and-research.md)
- Existing decisions: [execution host ADR](../../reference/pac-execution/ADR-001.md) and
  [browser runtime ADR](../adr-browser-runtime-profile.md). This handbook does
  not supersede those narrower decisions.

## Standards and blueprints

| Surface | In repository today | Adopt next, or prove explicitly |
| --- | --- | --- |
| Contract and compiler | Versioned PAC syntax, content-pinned imports, bounded semantic IR, reproducible emitted artifacts. Node ESM for core and React/JSX plus Ink for renderer references. | Keep authored policy separate from generated output; freeze/identify schema dialect per exported interface; validate compatibility at cutover. |
| Interfaces | [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html), JSON Schema payloads, [GraphQL](https://spec.graphql.org/) and [MCP](https://modelcontextprotocol.io/specification/) on named supported reference paths. Generated query OpenAPI is exercised by reference builds. | Do not claim every profile implements every interface. Pin external specs and SDK versions, contract-test each adapter, and fail closed if a capability is absent. |
| State and transport | SQLite authority with idempotency and transactional outbox on tested reference paths. Dapr Embedded components on qualified modes; an authorized SSE projection with cursor recovery; Yjs for an isolated collaborative notes surface. | State ownership and delivery guarantees must be explicit per placement. Production identity, multi-node durability, P2P handoff and capacity certification need separate receipts. |
| Design | Optional upstream [DESIGN.md](https://github.com/google-labs-code/design.md) parsing; scoped actions, keyboard focus and viewport checks for selected renderers. | Use [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) as an acceptance target, including human and assistive-technology checks. Do not infer conformance from tokens, sample screens or lint. |
| Verification | Generated conformance, independent intent tests, browser and service integration, bounded TLA+/TLC and a Dafny pilot; some references include Lean lemmas. | Name the invariant, model limits, actual tested runtime and version, and planted negative controls. A model proof is not runtime correspondence. |
| Security, telemetry, releases | Fail-closed role/scope checks, privacy-filtered traces and hash-bound local evidence in tested paths. | Map controls to [OWASP ASVS](https://asvs.owasp.org/) where appropriate; standardize traces via [OpenTelemetry](https://opentelemetry.io/docs/specs/otel/), and evaluate [SLSA provenance](https://slsa.dev/spec/). No present claim of complete adoption, penetration-test, compliance or certification. |

For each architecture change, commit the contract delta and a small ADR if an
operational boundary changed. Update only affected C4 views and include an
independent receipt or name the missing gate. No architecture artifact grants
release permission or substitutes for observing the deployed system.
