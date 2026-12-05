# Portable App Contracts (PAC)

PAC is an agent-first standard for specifying a whole app: behavior, data, interfaces, execution, design, optional agents, and verification. The same app can run standalone, in the browser, or with a backing server. Use only the profiles the app needs; an app can run headless without design or agents. See the [optional design contract](docs/DESIGN-CONTRACT.md). Start with the [execution spec](reference/pac-execution/SPEC.md), [architecture decisions](reference/pac-execution/ADR-001.md) and [headless conformance tests](reference/pac-execution/README.md). The board and standalone unit converter exercise the execution contract without depending on RideAlong. The RideAlong and Focus Ledger lab below are illustrations, not requirements for all PAC apps.

Read the [architecture handbook](docs/architecture/README.md) for the C4 views, decision records, and evidence boundaries.

## App Contracts lab v0.3

Apache-2.0 reference implementation: one App Contract, a portable backend and multiple React renderers. All data is synthetic; this is not the customer app.

Use Node 22+ (verified 24): npm ci --ignore-scripts, npm test, npm run build, npm run dev. npm start binds a synthetic API to localhost port 4317. npm run tui runs interactive Ink, or prints an example when piped. npm run mcp starts a separate, synthetic read-only MCP process over stdio. These instances do not share authoritative state.

Click Capture fixture before granting consent, then Grant, Capture, Score, Switch to manager and Merge offline notes. The fixture produces 20/100 and evidence at 16s. Reopening the page resets the scenario, not the synthetic practice-note document. There is no recording or remote sync.

For GitHub Pages, use a new repo on main and set Settings → Pages → Source → GitHub Actions, then run the included workflow. dist/ is portable under a project subpath. Do not include credentials or customer data.

TLC command (using an official tla2tools.jar): java -Xmx256m -cp "$TLA_TOOLS_JAR" tlc2.TLC -workers 1 -metadir test-evidence/tlc -config formal/Consent.cfg formal/Consent.tla

Read [architecture and alternatives](docs/ARCHITECTURE.md) and [the Agentic Gardens direction](docs/GARDENS.md). Production identity, network sync, provider integrations including Hermes Agent, native shells, Lean correspondence proof, live capture and model benchmarks are not claimed.

## Two contracts, one runner (v0.3)

The browser now includes Focus Ledger and a local conformance panel. Run npm start -- focus-ledger for the same Node runner with Focus instead of RideAlong; run npm run mcp -- focus-ledger to list and call that app's read-only tool. npm run verify emits contract hashes and scenario receipts. npm run verify -- --compare previous.json proposed.json flags structural and access changes for review. A proposal that passes still needs behavioral evidence. The app rules, renderer slots and sync implementation are deliberately separate.

See the [capability and reproducibility evidence levels](docs/EVIDENCE.md). Both example contracts carry R1; agent capability remains A0.
