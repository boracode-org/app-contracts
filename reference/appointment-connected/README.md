# Connected PAC appointment reference

The same independently validated contract and reducer used by the static appointment demo now drive an authoritative loopback service. A browser can lose the connection, keep a pending command through reload, and replay it without booking twice. It does not treat an offline selection as a confirmed booking. Two independent Node processes may compete for the same slot in one SQLite database; one wins, the other receives `SLOT_TAKEN`.

## Run

Node 24. Work in a disposable folder for the fixture DB; never point this at a real appointment database.

```sh
node reference/appointment-connected/serve.mjs /path/to/fixture.sqlite
```

Open the loopback URL printed by the server. Paste one of the two local fixture tokens (Intake or Scheduler) into the page and select a case. The server, not the selector or the command payload, determines the authorized role. Start a case and grant consent with the intake token; reconnect with the scheduler token and confirm a slot. **Queue offline** queues a draft action locally; uncheck it and choose **Replay queued actions** only when ready to submit. You can deliberately disconnect Chromium networking to exercise the same lost-ack queue. Fixture tokens are never saved by the browser. On restart, the CLI prints new tokens unless you supplied two separate preconfigured fixture credentials; the database and receipt history remain.

Commands carry the case ID, expected revision, operation, bounded payload, and a client-generated idempotency key. A SQLite immediate transaction and uniqueness constraint protect reservations across processes; revisions reject stale state. A previously committed command with the same principal, key and payload returns its original receipt, including after process restart. A reused key with different bytes or an occupied slot is rejected. The browser will not silently rebase or discard a conflicted queue.

## Agent surface

Install the repo's existing lockfile, then run `reference/appointment-connected/mcp.mjs` in an MCP stdio host with `PAC_CONNECTED_URL` set to the exact loopback service and `PAC_FIXTURE_TOKEN` set locally. It exposes one operation, `read_appointment`, and no mutation. The real MCP client qualification checks its result against HTTP. Operator mutations still use the same constrained HTTP command path.

## Qualification and boundaries

```sh
node --test reference/appointment-connected/connected.test.mjs
```

A real Chromium check cuts network, submits, reconnects, reloads the browser, and replays the same stored action to one new revision. Node integration separately simulates a server commit whose acknowledgement is lost, races two actual server processes and checks persistence after restart. Use `browser-smoke.mjs` with cached sandboxed Electron, a fresh `PAC_CONNECTED_DB`, `PAC_CONNECTED_RECEIPT` and a Node executable in `PAC_NODE`.

Synthetic, two-case, loopback-only reference. It does not use external identity, a calendar or a production database. Local storage is a single-user reference outbox, not a conflict-free cross-tab data structure; server idempotency and revision gates remain authoritative. SQLite proof applies to processes sharing a local file, not distributed nodes sharing a filesystem. There is no automatic retry beyond the explicit Replay action. This connected slice does not establish Dapr runtime parity.

### Optional Dapr Embedded browser outbox

For a host-staged socket-free Dapr Embedded bundle, run
`PAC_DAPR_BROWSER_ASSETS=/absolute/path/to/browser-assets node serve.mjs /path/to/fixture.sqlite`.
The server serves only listed runtime files from that folder. The trusted module worker exposes health and the private appointment queue via the Dapr local state API. If configured and the worker fails, the UI disables writes and replay instead of falling back to localStorage. Without this flag, the legacy fixture still uses localStorage. Neither mode stores bearer tokens in its command queue. The cached read-only server view remains separate from the outbox, and the server is always the authority for scheduling.

This reference is for a single tab/client. It does not claim cross-tab conflict handling, browser actors or workflows, or production authentication. The optional WASM bundle is not shipped in this public repo or on GitHub Pages.

To rerun the Dapr browser acceptance, use a fresh database and a Chromium executable:
```sh
PAC_PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core/index.mjs \
PAC_CHROMIUM=/absolute/path/to/chromium \
PAC_CONNECTED_DB=/absolute/path/to/new-fixture.sqlite \
PAC_DAPR_BROWSER_ASSETS=/absolute/path/to/browser-assets \
node dapr-browser-smoke.mjs
```

### Two-client offline conflict

Run the same command as the Dapr browser acceptance, substituting `dapr-two-client-smoke.mjs` and using a fresh fixture database. Two separate browser contexts run against one authoritative server. One goes offline and queues an action; the second scheduler books the slot. The first browser reloads and refuses replay by a different same-role principal before dispatch. The actual owner gets a visible slot conflict. The original intent remains unchanged. After a release, only an explicit retry succeeds and a second replay does nothing.

The availability endpoint returns authenticated slot availability only, not other case or contact details. It is a current snapshot, not a streamed view or reservation guarantee. Older role-only queued actions are retained but not replayed silently. This fixture still does not prove peer discovery, multi-server replication, or collaboration across real devices.
