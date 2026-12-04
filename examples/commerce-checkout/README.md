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
