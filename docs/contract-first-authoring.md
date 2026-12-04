# App Contracts: author the app, generate the implementation

Status: storefront authoring is executable; the enterprise profile below is a design and acceptance target, not coverage or compatibility.

## What to borrow instead of rebuilding

| Reference | Adopt | Do not inherit |
| --- | --- | --- |
| [Salesforce Metadata Coverage](https://developer.salesforce.com/docs/success/metadata-coverage-report/references/coverage-report/metadata-coverage-report.html), [Flow](https://developer.salesforce.com/docs/platform/api-metadata/references/meta-types/metadata-flow.html), [Lightning Data Service](https://developer.salesforce.com/docs/platform/lwc/guide/apex-security) | A versioned object/component inventory, workflow definitions and explicit object, field and record authorization. Report source, deployment and runtime coverage separately. | Metadata describes a Salesforce deployment; it doesn't implement the Salesforce runtime, and coverage varies by deployment channel. [Apex](https://developer.salesforce.com/docs/platform/webconsole/guide/work-with-code.html) is a separate programming surface; dumping its text into JSON is not contract generation. |
| [Frappe DocTypes](https://docs.frappe.io/framework/user/en/basics), [REST API](https://docs.frappe.io/framework/user/en/api/rest), [migrations](https://docs.frappe.io/framework/user/en/database-migrations) | A record definition should produce persistence, forms, lists, API and reporting building blocks. Use Frappe/ERPNext as an open executable behavior reference. | An unconstrained generic CRUD endpoint or separate application-specific code hooks for ordinary business behavior. |
| [Power Apps model-driven apps](https://learn.microsoft.com/en-us/power-apps/maker/model-driven-apps/model-driven-app-overview) and [Power Fx named formulas](https://learn.microsoft.com/en-us/power-platform/power-fx/reference/object-app) | Default layouts for dense business apps, plus typed reactive expressions whose computation is separate from effects. [Solutions](https://learn.microsoft.com/en-us/power-platform/alm/basics-alm) show how metadata travels as a release. | Making every app look like an admin console or assuming that a packaged solution specifies everything in a deployment. |
| [ServiceNow App Engine Studio](https://www.servicenow.com/docs/r/application-development/app-engine-studio/create-application.html) | An authoring session guides data, experience, automation and security together rather than asking authors to pick infrastructure. | Taking screenshots of a builder as proof that it can generate the final app. |
| [DESIGN.md](https://github.com/google-labs-code/design.md), [DTCG tokens](https://www.designtokens.org/tr/2025.10/format/), [A2UI](https://a2ui.org/) | Use DESIGN.md for rationale, DTCG for token interchange, and the component catalog as a downstream renderer boundary (alongside OpenUI where supported). | Treating tokens as an entire UX spec or agent-authored UI as permission to run actions. |

## Architecture and authoring loop

1. The author describes the users, jobs, data vocabulary, policies, UI and failure cases. A model can interview and propose typed choices. It should ask about material unknowns, show provenance and trade-offs, and never invent permissions, promises or secret values. The same path works with human-entered answers and no model.
2. Build a versioned, content-addressed graph of App Contracts: domain entities/relationships; typed queries and pure expressions; commands and invariants; workflows and effect bindings; policy and tenancy; views and layout/state/motion/accessibility; design tokens and assets; synthetic fixtures; deployment and migration declarations. Compose pinned subcontracts. The graph is editable; generated outputs are not.
3. Compiler emits storage and migration plans, transactions, jobs, API/GraphQL/MCP/events, UI and navigation, synthetic data, tests and proof obligations from the same graph. Trusted, replaceable runtime primitives still implement storage, rendering, identity and connector transport. Dapr Embedded is the reference runtime, not the spec. Unsupported features should be reported at their origin, not replaced with a placeholder that passes.
4. Preview behavior and visual states side by side. A contract semantic diff reports schema, access, effects and visual changes. Independent acceptance (including human design review where needed), immutable artifact receipts and separate promotion follow. Verify TLA+ models, Lean invariants, and Dafny operations at their actual scopes; compiling a model does not establish runtime refinement. Infrastructure access, secret provisioning, and production approval are outside app generation.

Extensibility: prefer typed expressions and composable workflow/UI primitives for application-specific behavior. New reusable runtime primitives may be independently reviewed and versioned, exposing typed inputs/outputs, effects, permissions, and target support. No arbitrary JavaScript in a layout, SQL in a filter, or connector credentials in a contract. A feature requiring hand edits to a generated application is a measured expression gap, not completion.

## Salesforce-scale expressibility target

Use a versioned capability inventory, by product and release, with columns for representable, generated per target, behaviorally verified, and exclusions. Scope Salesforce Platform and specific clouds explicitly before claiming parity. The Salesforce metadata inventory is one input, not a complete catalog of behavior; use user journeys, developer APIs and product docs too.

| Capability family | Contract must express | Independent acceptance example |
| --- | --- | --- |
| Objects and data lifecycle | Tables, typed fields, validation, formulas, cross-object rollups, relations, indexes, imports, export, dedupe/merge, versioned migration | Merge two accounts with dependent contacts without orphaning or exposing records; preserve audit trail |
| Security and org model | Tenant/workspace, role hierarchy, ownership, sharing and field policy, delegation, auth/session bindings, audit | Same field is hidden in UI, API, report, export and agent tool; tenant A cannot infer tenant B totals |
| Workflow and automation | Record/event/schedule/screen triggers, approvals, timers, retries, compensations, durable state, offline conflict policies | A retry after loss of acknowledgement cannot duplicate conversion, send or follow-up creation |
| Workspace UX | Navigation, responsive list/detail/form/kanban, saved views, searchable lookups, keyboard/focus, empty/error/offline states, motion, branding and locale | An authored layout edit changes real narrow/wide screens without editing renderer code; validate tab order and reduced motion |
| Search, reports, dashboards | Permission-filtered queries before aggregation, pivots/groupings, charts, saved filters, computed metrics and exports | Pipeline report agrees with authorized underlying opportunities and spreadsheet export |
| APIs, integrations and agents | Typed adapters for email/calendar, files, webhooks, bulk APIs, explicit scopes, idempotency and approvals | Reconnect a failed connector, inspect delivery receipt, and verify no duplicate or unauthorized external effect |
| App lifecycle | Dependencies and installation, fixture/demo segregation, compatibility, scoped overlays, version upgrades, observability, recovery | Upgrade a populated tenant, retain previous records and receipts, and prove failed upgrade leaves state intact |
| Product modules | Sales, service, portals, quoting/CPQ, marketing and other edition-specific features only when explicitly versioned and inventoried | Product-by-product acceptance against documented user jobs; no blanket parity from a generic CRUD screen |

First cross-domain check after the commerce release gate: an administrator authors lead intake → qualification → conversion to account/contact/opportunity → approval/task → stage-weighted pipeline report. Two importing modules must reuse the same record, permissions and design contracts. Run with two tenants and a restricted field, verify rendered UI and API/agent/report agreement across browser-hosted and connected mode, then change one stage/field policy, one visual layout and one follow-up rule via contracts only. That is a real expressibility test, not a claim that PAC recreates Salesforce.

## What runs today

`node packages/pac-appgen/author-storefront.mjs examples/commerce-checkout/product.pac.json` emits the interview and the exact base fingerprint. A human or assistant answers using the shape below plus `schema: "pac.storefront.answers/v1"` and the emitted `baseSha256`.

```json
{
  "identity": {"brand":"Ridge Outfitters","hero":"Go a little further.","tagline":"Equipment built for everyday adventures."},
  "design": {"background":"#e8eef4","paper":"#ffffff","ink":"#152c40","accent":"#153858"},
  "presentation": {"typography":"system","cardRadius":26,"collectionGap":30,"heroArt":"text_only","collectionHeading":"Built for the next mile"},
  "interaction": {"motionMs":260,"navigationFocus":"content"}
}
```

Pass the two remaining arguments `answers.json new-draft.json` to generate a review-only contract patch with refreshed import pin. The CLI cannot overwrite an existing output or change source/permissions/workflows. The existing compiler compiles the reviewed files normally. `authoring-acceptance.mjs` checks a real generated browser build and five rejected inputs; the contrast check covers the specific foreground/background combinations in the form, not WCAG conformance for the entire app.

Limits: this is the storefront presentation authoring profile, not a general natural-language authoring UI, production commerce completion, or proof of Salesforce equivalence. It advances the authoring mechanism without substituting for the pending retail catalog, payment/refund, reconciliation and upgrade release gates.
