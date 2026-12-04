# PAC browser-local Dapr API compatibility profile (experimental)

This is an original implementation of a narrow Dapr-style HTTP request surface, not the Dapr runtime, a build of Dapr Embedded, or a native-sidecar proxy. Go executes route and capability decisions as WebAssembly inside a dedicated Chromium Worker. The Worker runs the storage commands in IndexedDB. The page communicates by structured Worker messages, with no loopback TCP/UDP socket, DNS, service daemon, or remote fallback. The prior full embedded build's browser startup needed an internal gRPC listener; its JavaScript request bridge also expected a loopback HTTP server. A build that merely loads its WASM does not remove either requirement.

| Contract in this profile | Behavior |
| --- | --- |
| `GET /v1.0/healthz` | 204 when both WASM and IndexedDB are ready |
| `POST /v1.0/state/local` | Array of 1–32 distinct `{key,value}` records, up to 64 KiB; committed as one IndexedDB transaction, 204 on completion |
| `GET /v1.0/state/local/{key}` | 200 raw JSON if present; 204 if absent |
| `DELETE /v1.0/state/local/{key}` | 204, including if key is already absent |
| Every other Dapr capability or store | 403 `PAC_CAPABILITY_NOT_BROWSER_LOCAL` before any side effect; no client-side auto-delegation |

Keys use a conservative ASCII allowlist; metadata, conditions/ETags, TTLs and other extensions are not accepted. The Worker stores JSON value text without a JavaScript number conversion. The IndexedDB scope is the browser origin, not an application security boundary against other scripts sharing the same origin. Do not put secrets or multi-user protected data into this profile. Server delegation, authorization, audit, Postgres, P2P, realtime collaboration, actors, workflow, and distributed consistency are intentionally not implemented here. A server adapter needs separately issued, narrowly scoped authority, stable idempotency identifiers and an outbox with explicit retry/cancel semantics. It must show which effects are still pending; a browser proof must not stand in for a server acknowledgment. Cold-start offline asset caching and non-Chromium engines are not verified.

## Reproduce

Requires Go 1.24+ (tested on Go 1.26), Node, and Electron. Build uses Go's bundled WASM host; neither generated file should be committed.

```sh
sh build.sh
node test-wasm.mjs
ELECTRON=/absolute/path/to/electron sh test-browser.sh
```

Browser harness serves static assets over a verified, secure Electron-internal protocol without an HTTP server. It blocks requests outside that origin and uses a sandboxed Chromium renderer, with Node integration off. It verifies state across a full document navigation that creates a fresh Worker. The test never connects to Dapr or supplies real secrets. For a manual smoke test, serve this directory over HTTPS/localhost after building and visit `index.html?write`, then `index.html?reload`. HTTPS deploy, service workers and browser caching are separate concerns, not required to run the custom-protocol test.

`receipt.json` records the observed browser run; durations are illustrative, not a performance benchmark. Build facts from the recorded run: Go 1.26; WASM 3,787,896 bytes; SHA-256 `7fa10b39171eeafd1c0e5ed828c795502816b1aaa08a2ffeb2cdf446845ce064`. Native Go tested 15 route cases and Node instantiated the actual WASM for eight ABI assertions.
