# PAC compiler and browser authoring agent

[Review one transition at a time](../../docs/REVIEWED-AUTHORING.md) with a user-approved graph change.

This is the open **finite-state workflow profile**, not a compiler for arbitrary applications. The shell-free agent can propose data and receive lint diagnostics; deterministic tools own source generation. Correct syntax does not prove the author's intent. Generated transition tests check compiler behavior, and separate intent vectors check the authored graph against the request.

- **Source:** pac.machine/v1 has an identifier, initial state, 1–16 named states, at least one terminal, and up to 48 deterministic [from,event,to] transitions.
- **Lint:** reject unknown/ambiguous/unreachable states, terminal escape and branches with no path to a terminal. A path to terminal is not a liveness guarantee. Stuttering is permitted.
- **Compile:** canonical JSON, reducer module, generated node tests, OpenAPI shape, and TLA+ with finite-state type and terminal-stability invariants. The browser only emits TLA+; TLC runs separately in the offline/cloud build fixture. The reducer is generated text, not evaluated by the browser.
- **Agent:** on explicit request, download or select the verified official Liquid AI LFM2.5-350M Q4_K_M checkpoint, 229,312,224 bytes. Use the pinned llama.cpp/wllama [local browser runtime](../../docs/BROWSER-INFERENCE.md), WebGPU preferred with a labeled single-thread CPU WASM fallback, and a JSON-schema constrained decode with at most one repair. A deterministic host calls propose, lint and compile. No secrets, shell, tool-server credentials, write or deploy operations are exposed to the model. This checkpoint may already be instruction-tuned upstream; PAC adds no fine-tuning.
- **Evidence:** model/browser tests use a localhost mirror of the exact pinned GGUF, verify SHA-256 inside Chromium, and block nonlocal network. Check hosted weight download separately. The WebGPU receipt separates hardware-unavailable cloud evidence from software offload; hardware Safari and mobile RAM are not qualified.
- **Usage:** from the repo root, run `npm ci --ignore-scripts`, `npm ci --prefix packages/pac-compiler --ignore-scripts`, `npm run build`, then `npm run pac:compiler:build`. Serve dist with any static HTTPS server. The compiler is at /compiler/page.html; no inference backend is required.
- **CLI:** `node packages/pac-compiler/cli.mjs --example NEW_OUTPUT_DIR`; substitute a JSON file for --example to compile your own. Run `node --test NEW_OUTPUT_DIR/machine.test.mjs`. To model-check, change into that output directory and run `java -cp /path/to/tla2tools.jar tlc2.TLC -workers 1 -config PacModel.cfg PacModel.tla`.

Upstream: [Official Liquid AI checkpoint](https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF), [wllama](https://github.com/ngxson/wllama), [TLA+ tools](https://github.com/tlaplus/tlaplus).

## Renderer and prompt qualification

The Agent UI projection accepts a typed title, label and named operation. The compiler produces A2UI, OpenUI Lang and json-render outputs only if the action is in the host's approved catalog. The browser lab shows a non-interactive preview. The independent browser fixture under renderer-eval runs the actual upstream renderers and clicks each button in Chromium; these fixture actions produce synthetic receipts, not production effects.

A reproducible browser evaluation uses bench.html (only built with PAC_BENCH=1), browser-smoke.mjs and an explicit local copy of the pinned checkpoint. VITE_PAC_MODEL=qwen selects the benchmark-only comparison checkpoint at build time. An isolated loopback browser harness (optimize.html, optimize-host.mjs) exposes bounded model calls for gepa-eval.py using GEPA 0.1.4, no remote reflection service. Training, validation and held-out cases are separate. The public receipt and published benchmark fixtures are regression cases and must not be treated as held-out for future tuning.

See `evidence/pac-agent-renderers-v0.1.json` for actual results and unqualified targets. Lint, generated tests and TLC cannot certify what the user meant. The tested 350M model is suitable as an interactive draft authoring aid, not an unsupervised spec compiler or releaser. No additional training adapters were used.

The hosted lab pins the approved action in a user-controlled selector. The tiny model drafts title and label only; even an otherwise approved model-selected substitute is rejected. See [GEPA v2 and renderer proof](GEPA-V2.md) for the separate baseline in which model action choice was intentionally evaluated.

For typed collections and authorized portable queries, see [Portable read query profiles](QUERY-PROFILES.md).
