# PAC execution reference v0.1

Agent-first executable reference for Portable App Contracts, independent of product domain.

- Node 24: `npm ci --ignore-scripts --no-audit --no-fund` then `npm test`. Only the browser API simulator is a dev dependency. `node --test test.mjs` needs no dependencies or installation.
- `node export.mjs` generates the static discovery manifest and proposed MCP tool descriptions from shared definitions. `frontend(...).manifest()` filters discovery by capability. No active MCP service is required for this fixture.
- `node dapr-smoke.mjs <local-dapr-http-port>` checks a running, trusted Embedded Dapr instance over an explicitly configured loopback port. No token or external system is needed for the fixture. Never reuse the fixture authorization for a production app.
- See [spec](SPEC.md), [record of the decision](ADR-001.md), and [test output](receipt.txt). The [Dapr smoke receipt](dapr-receipt.json) covers the narrow capability through a real instance only.
