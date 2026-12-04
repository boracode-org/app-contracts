# Contract-generated reference applications

The contract is the source of domain behavior, UI affordances, API/event shape and test inputs. The portable compiler must not depend on one renderer, one network topology, one data store, or one model. Keep trusted host primitives (crypto, storage, UI rendering, identity) replaceable; generated business behavior may not be patched outside its contract. A release gate uses a separately authored acceptance bundle and promotion decisions must not rely on the proposing agent.

| Reference | First independently verifiable journey | Required promotion properties |
| --- | --- | --- |
| Commerce | basket → stock → simulated payment → fulfillment, or compensate | no stock creation, idempotency, role isolation |
| Streaming | catalog → preview → playback position and resume | ready-state UX, account isolation, entitlement and expiry, conflict reconciliation |
| Dispatch | rider request → competing driver accepts → trip | exactly one assignment, ticket ownership, reconnect, synthetic location |
| Mobile money | wallet-to-wallet, cash-in/out, fees and reversal | conserved minor units, agent liquidity, duplicate resistance, approvals, reconciliation |
| Core banking | balances, holds, posting and reversal | double-entry journal, authorization, recovery and reconciliation |
| EHR and LIMS | synthetic encounter → lab order → specimen status → reviewed result | identity linkage, authorization, traceability, no real patient/specimen data |
| HMIS | connect encounters, admissions, pharmacy stock, billing and reporting | scoped reads across modules, purpose and disclosure controls, trustworthy corrections |

## What counts as verified
- Regenerate from content-addressed inputs. Use separate surfaces for browser, native app (as supported) and headless/agent clients; measure visual usability, keyboard navigation, reader labels, localization and clean narrow layout, not just snapshot tests. Publish an explicit platform/feature matrix with untested devices kept unqualified.
- Exercise the actual generated application and APIs, including bad outcomes; show changed behavior from a contract edit without handwritten business/UI changes. Include negative vectors not generated from the same correctness logic.
- TLA+/TLC checks the bounded workflow, concurrency and recovery model. Lean proves selected invariant statements. Dafny verifies critical operation implementations or models against explicit pre/postconditions. Record checked versions and scope; to claim generated runtime refinement, provide a traceable relation and evidence, not matching names.
- The security gate is independent of the proposing agent and compiler. Separate deterministic controls and held-out AI evaluation. Record deny-by-default effect permissions, proof of correct subject/tenant, exact approval binding, replay/idempotency, log redaction and auditability. Give AI only approved capabilities; a model verdict never authorizes an effect. Verify that denials produce no effects. Record deployment-specific purpose, retention/deletion and transfer policies for real data separately.
- Reference controls: [OWASP ASVS](https://asvs.owasp.org/), [OWASP AISVS](https://owasp.github.io/www-project-artificial-intelligence-security-verification-standard-aisvs-docs/), and the deployment jurisdiction (for Uganda, [Data Protection and Privacy Act](https://publications.ulrc.go.ug/laws-of-uganda/19/acts/218)). Alignment is not legal compliance or certification.
- [Bend 2](https://github.com/bendlang/bend) is optional research for pure compute kernels. Require correctness parity and a measured end-to-end win on target hardware before introducing it. It is not a mandatory compiler target or a replacement for host authorization or other formal verification.

## Product acceptance is separate from compiler acceptance

Do not call an application complete or move to the next application family based on a successful canary, runtime, or debug view. Compare the mature product reference by user role, end-to-end job, normal/empty/error/offline states, and receipt across supported surfaces. Add missing workflows before announcing equivalence, then validate with independent tests and real users where authorized. For commerce, the current generated customer storefront, service host, and agent surface are only one release increment. Account and tenant isolation, persistent connected customer checkout, sandbox payments/fulfillment, inventory administration, refunds and reconciliation remain explicit product gates.

UX is part of the contract: information architecture, design tokens, accessible names, keyboard focus, transitions, interaction cues, recovery, and reduced-motion behavior are inspectable and tested. Keep tooling/debug affordances off the user-facing route by default. Application changes flow as proposals against an exact version. Readiness for autonomous suggestions is not permission to apply or release.

Later commerce increment: one generated storefront now has a verified same-origin connected mode behind the durable SQLite host, in addition to its standalone preview. This qualifies the synthetic checkout and restart. The connected account/tenant, operational admin, returns, real delivery and payment adaptation, and full-refinement gates still apply.

The commerce operations contract adds an imported lifecycle and a synthetic fixture profile. Customer identity is a host-bound principal, not a choice of role in the UI. Order and return actions are resolved from the imported workflow and tested under competing server processes. Focus on credential failures is covered in Chromium. Extension points for account enrollment, real payments/fulfillment adapters, and full formal refinement remain explicit release gates.

## Authoring and enterprise expressibility

The app author's deliverable is the App Contract, not a collection of handwritten layers. See the [contract-first authoring profile and Salesforce-scale acceptance matrix](contract-first-authoring.md) for the product/platform distinction and explicit coverage targets. The published storefront interview is a software-backed authoring increment; it does not satisfy the commerce product gates above.

## Existing applications are the benchmark briefs

For the reference series, reverse-spec existing applications rather than eliciting a new product brief. Start with [eShopOnDapr](https://github.com/dotnet-architecture/eShopOnDapr), then Netflix-style streaming, Uber-style dispatch, mobile money, core banking, hospital EHR/LIMS, and full HMIS. The Salesforce platform remains an enterprise expressibility benchmark. Use exact upstream versions, code and observable product journeys. Separate observed behavior, inferred behavior, and production requirements missing even in the reference. Never assert parity with a product based on parity with a sample upstream repository.

Keep three artifacts separate: the reverse-spec evidence and coverage matrix, the composed contract source, and the independent acceptance bundle. Record each covered feature by role, state, platform and source. Include ordinary, empty, error, concurrency/retry, denied and recovery paths as applicable. Screen flow, tokens, content, focus, motion, accessibility and fixtures are authored contract inputs, not renderer patches. Add no bespoke application code to the benchmark implementation. A feature the compiler cannot lower stays explicitly unsupported until a reusable platform primitive passes independent tests and a second, unrelated contract demonstrates reuse. An LLM may accelerate source review or contract drafting; it is not a prerequisite for reverse-specifying the supplied references or running the generated application.
