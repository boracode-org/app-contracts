# PAC Shop: generated commerce fixture

Inspired by [eShopOnDapr](https://github.com/dotnet-architecture/eShopOnDapr), not a port of its code. This first slice models basket, catalog and stock reservation, simulated payment, and ordering. Checkout either fulfills, fails for insufficient stock, or compensates a declined payment by releasing inventory. Field ownership is checked at compile time and role authority against a separate release policy. No real payment, shipping, accounts, PII, or network access is needed by the browser fixture.

Build from the repo root:

```sh
npm ci --ignore-scripts
node packages/pac-appgen/build.mjs
node --test dist/shop/app.test.mjs dist/shop/machine.test.mjs
node dist/shop/server.mjs
```

The input is `app.pac.json`. Independent `scenarios.json` and `release-policy.json` describe expected journeys and approved effect authority. The build emits the React preview, normalized execution plan, local HTTP fixture, OpenAPI, MCP tool schemas (metadata only, no live MCP dispatch), event schema names, test suites, and TLA+ models. The React preview runs in the browser with the same reducer as the loopback HTTP fixture. The programs execute four logical service boundaries in one generated host; this does not run four independently deployed microservices. State is in-memory and synthetic in the commerce host. Desktop and native mobile builds, durable commerce storage, and live Dapr PubSub are not qualified here. Appointment PostgreSQL failover is independent infrastructure evidence, not commerce proof.

Use `packages/pac-appgen/acceptance.mjs` with a Playwright module and Chromium from the existing environment for independent browser and HTTP checks. Run TLC on both generated models; `PacAppModel` abstracts a single aggregate, finite role-scoped keys, and at most eight committed revisions. The independent Lean and Dafny proofs concern reserve/release/consume arithmetic, not a refinement proof of JavaScript, UI, transport, or production deployment. The synthetic-only safety verifier checks effect ownership and role mapping against an independent manifest. It does not confer standards compliance.

## Product storefront and composed source

The default source now is `product.pac.json`, a `pac.compose/v1` root. It pins reusable identity, catalog, basket, ordering, payment, workflow, storefront and agent fragments by SHA-256. Shared nested imports are resolved once. The resolver rejects cycles, dirty hashes, conflicts, traversal and symlinks. Generated `composition.json` records the resolved graph, without exposing workstation paths. The earlier `app.pac.json` is the original atomic checkout seed, not the current product.

`/shop/` is the customer surface; `/shop/debug.html` is the explicitly separate operation debugger. The customer can browse/search and filter, inspect three products, adjust quantities, reload a bag, check out through either simulated payment result, and revisit a retained order history. The view contract includes theme tokens, transition duration, confirmation timing and reduced motion, heading-focus and cart announcements. The shipped tests measure these behaviors at phone width. This is a single-browser synthetic storefront; it is **not** proof of multi-user production tenancy, native clients, real delivery/payment or full eShop parity.

The same generated program runs behind loopback HTTP. For a durable **fresh fixture**, run with `PAC_APP_DB=/absolute/path/to/new-fixture.sqlite` and `PAC_APP_TOKENS` containing independent random 48-hex strings by role, including maintainer. The database pins the generated plan hash; a later contract version requires an explicit migration rather than silent reuse. Token values are not printed in this mode. Browser local preview and durable server are independently tested, not yet one deployed synced storefront. Product UI actions from the browser stand-alone preview cannot charge, email, or dispatch. Before real production use, add account isolation, payment/shipping adapters, fulfillment controls, tax/returns, accessible visual parity, multi-device coverage, model verifier and deployment policy checks.

The generated capability manifest describes the app to an agent. Use `PAC_APP_URL=http://127.0.0.1:PORT PAC_APP_TOKEN=TOKEN node dist/shop/product-mcp.mjs` from the repo after npm install. It advertises descriptions/state and, only to the fixture maintainer, an auditable-shaped proposal for storefront text. Drafts are in-memory and must be reviewed; there is no apply tool, connector execution or model-level self-approval. HTTP roles are derived from host tokens, not prompt strings. `packages/pac-appgen/product-acceptance.mjs` exercises the real stdio MCP through the SDK, unauthorized effects, restart persistence, import negative tests and customer flows. Reuse the same Playwright runner env as for the first acceptance.

### Same-origin connected storefront

The generated loopback host also serves a connected version of the actual customer UI at its root. In this mode a synthetic shopper credential authorizes the bag operations. Only the host runs the pinned service steps behind `POST /api/checkout`; the browser never receives a payment, stock, or order-operator credential. For a persistent host supply the SQLite fixture environment above. An order acknowledges only after the transaction saves the result. A lost response retries an identical key and payload, including when the process has restarted. This qualification uses simulated payments and one fixture customer, not actual providers or multi-tenant account isolation. Static Pages still serves the standalone mode.

Run `packages/pac-appgen/connected-product-test.mjs` with the generated output directory and Playwright/Chromium parameters. It checks signed-role entry, actual server-backed checkout, dropped response after commit, exact replays, a restart, the order screen and deny cases.
