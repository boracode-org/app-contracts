# Contract-generated product views

Use the normal appgen entry point with a SHA-256 pinned **pac.view-profile/v1** leaf and a separately pinned **DESIGN.md** in the same App Contract. Both use the existing relative path/byte hash import rules; the Markdown is a bounded UTF-8 terminal leaf, not a document executor. Each product shell currently imports exactly one view and one design. It composes with typed reads and both atomic and [create commands](CREATING-ENTITIES.md); it cannot overwrite a legacy product screen in the same root.

## Authoring contract

The [Ridgeline Trade catalog](view-fixtures/catalog/catalog.view.json) and [Crownline Sales pipeline](view-fixtures/crm/crm.view.json) are authored profiles, not renderer branches. Each sets roles, layout, copy, collection, detail, action and focus behavior.

- A card view sets the desired desktop column count. A split view sets compact or comfortable row density. The chosen breakpoint collapses the inspector below the collection, with a narrower single-column card treatment. Product copy, loading/empty/failure text and focus choices are explicit inputs.
- Declare a typed authorized collection query, its primary key and title alias, allowlisted prefix search, bounded page size, and card/table and inspector field projections. Available presentations are text, count, money, badge, and boolean. Currency formatting derives from the typed field. Cards can optionally import ID-keyed decorative outline drawings as bounded SVG path data; no arbitrary HTML, script, remote assets or URL values are accepted.
- Describe an authorized atomic command. One participant comes from collection selection and the others come from a scoped lookup with an allowlisted equality filter bound to an already authorized collection field. The compiler checks each participant's entity and primary key, role grants, filter and field compatibility, and exact command input coverage. Form text controls are typed; other values can be bound to selected query fields or opted-in literals. A related picker never invents IDs. Multiple candidates require explicit selection. Typed availability rules can disable an already-completed or ineligible action from fresh query results; they are a UI affordance, never an authorization decision.
- For a deferred creation, an optional [status projection](STATUS-VIEWS.md) adds a contract-authored receipt status and owner-scoped status history.
- Set initial focus to the search or collection heading, selection focus to the inspector or keep it on the selected item, and post-commit focus to the inspector or receipt. The renderer has semantic labeled controls, a live status/receipt, distinct errors, and a no-motion reduced-motion mode.

## Build and run

    node packages/pac-appgen/build.mjs APP.pac.json SCENARIOS.json FRESH_OUTPUT_DIR

The normal generated localhost server serves the compiled product at the root route with a same-origin CSP. The build emits an identical reusable React bundle and base CSS for any valid view; labels/layout and theme values come from the data-only view JSON and generated CSS. The build records exact view and DESIGN.md provenance alongside read and command imports, with digests binding view/theme bytes to the exact generated read/command plans. No app-specific screen, backend route, model call, or generated claim is executed at the UI boundary.

Use the existing operator-configured synthetic SQLite store, bearer mapper and PAC_ENABLE_ENTITY_COMMANDS=synthetic. The access key is kept only in React memory; there is no local storage, cookie auth or remote provider. The generated command server remains the authority. The UI first obtains current revisions, then submits the explicitly chosen scoped action. After a confirmed receipt it refreshes query views. On a transport failure after submitting, clicking **Retry same request** resends the identical in-memory body and key; no invisible retry is attempted. Closing/reloading the tab drops unsent or pending UI attempts, not committed server receipts. No remote requests are needed.

## Verification

    PAC_CHROME=/path/to/chrome-headless-shell \
      PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      PAC_VIEW_EVIDENCE=/optional/existing/screenshot-folder \
      node --test packages/pac-appgen/product-view.test.mjs

Independent tests verify compile-time rejection, hash and role boundaries, real keyboard and focus flows, viewport geometry and reduced motion, empty/loading/real 401 states, exact retry after lost acknowledgement, and persisted two-row query readback in both product views. A view-only mutation changes cards to a compact table, title/label and focus without changing the renderer bundle/base CSS, design token bytes, backend, command or query plans.

Fixtures use the existing eShop-derived ordering and atomic stock/order reference and independent CRM account/opportunity commands. These are functional authorized **catalog allocation and CRM engagement** slices, not full eShop, a buyer's checkout, or a complete CRM. Native/TUI renderer lowering for this new view profile, production SSO, and full product journeys remain open. Related-row-based creation is documented separately in [creating entities](CREATING-ENTITIES.md). The existing debug renderer is not used by these product roots.

### Independent catalog facets

A collection's existing `navigation` can add an optional
`additionalFacets` array (one to three entries). Each declares
`query`, `id`, `title`, `match`, `pageSize`, and `labels: {heading, all}`.
Sort choices remain on the existing navigation. Each facet binds a distinct
ID equality filter to an explicitly visible, authorized relation on the
collection query. The renderer combines selected values with search in one
typed request, resets paging when a choice changes, and retains a separate
clear control for each facet. One selection per facet; no multi-select or
facet counts. Single-navigation contracts keep the same generated plan shape.

### Fixed collection predicates

A view may declare one to four `collection.predicates` with
`{field, op, value}`. The compiler checks each against its typed, explicitly
allowed collection query, rejects repeated field/operator pairs and prevents a
second definition of the view's text search. The renderer includes those
predicates in every initial, paged, or live request, alongside interactive
search and facets. This filters the view, not the actor's permissions.
Enforce row visibility and write authority in the query/command contracts
independently of these predicates.

### Direct record links

A read-only view can opt into a copyable detail link with
`collection.detailLink: {open, back, missing}`. The compiler requires an
equality filter on the collection query's typed primary ID. The generated
localhost host serves the same static shell at `/record/<id>` for its primary
view or `/views/<view>/record/<id>` for a secondary view. The browser requires
sign-in, then issues one exact-ID query through the existing authoritative
read policy instead of scanning history. Fixed collection predicates also
apply; view-level search and pagination do not. No child detail query runs
unless that parent query authorizes an exact match. Missing and out-of-scope
records have one buyer-facing not-found state. The shell itself contains no
record data or credentials, and supports the current synthetic workspace
key, not production OIDC.
