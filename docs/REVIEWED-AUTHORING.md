# Reviewed PAC authoring

A local model proposes one state transition. PAC, not the model, owns the allowed state list, event list, final compile, and action catalog. The user owns meaning and approval. This profile is not open-ended app generation.

1. In the Compiler Lab, select Qwen 0.8B if you want the workflow candidate; LFM remains the lightweight default. Pick WebGPU or CPU WASM. Inference is local; use the exact pinned GGUF file to skip download.
2. Declare the workflow ID, initial state, states, terminals and existing edges in **PAC JSON source**. An empty edge list is allowed while drafting.
3. Under **Review one workflow transition**, list permitted event IDs and describe one transition. The constrained proposal can only name existing nonterminal sources, permitted events and declared destinations.
4. Inspect all three fields. **Accept into source** appends at most one edge to the exact source revision; it does not publish or execute anything. Dismiss changes nothing. Duplicate state/event pairs, stale proposals and undeclared IDs cannot overwrite a workflow.
5. **Lint and compile** is separate. A partially assembled workflow need not compile, and a passing compile does not prove that it matches the user's intent. Run independent positive and negative workflow checks before relying on it.

For views, select the approved theme and action outside the model. The model supplies title and button copy only. PAC resolves panel and primary-button colors from the compiled DESIGN.md, applies them to the React preview, and includes the resolved palette as separate host theme data next to renderer output. This does not qualify every A2UI or OpenUI renderer as consuming that host-theme payload natively.

Model downloads are cancelable until runtime initialization starts. A stalled transfer has a 30-second idle limit plus a 15-minute overall bound; slow, progressing transfers are not killed at 90 seconds. Exact byte length and SHA-256 verification remain mandatory. Do not mistake a warm model run for first-run time. Full-size WAN measurements and hardware WebGPU latencies remain separate qualification.

Run the browser's synthetic held-out suite via `PAC_BENCH=1 PAC_COMPILER_DIST=/path/to/fresh/build npm run pac:compiler:build` and the sandboxed Chromium harness in `packages/pac-compiler/gpu-browser-smoke.mjs` with `PAC_GPU_ENTRY=review`. Supply the pinned Qwen local file via `PAC_GPU_MODEL`, a fresh path in `PAC_GPU_RECEIPT`, `PAC_GPU_MODE=cpu`, and the built location in `PAC_GPU_DIST`. Use `PAC_GPU_ENTRY=review-ui` for the actual accept-and-compile UI check. Refuse to describe these fixtures as held out after publishing them.

In the first fresh bounded check, Qwen matched all **8/8** requested edges; both assembled graphs compiled and satisfied **40** independent positive/negative checks. A separate production-entry Chromium run verified that showing a real Qwen proposal did not mutate source, explicit acceptance added exactly one edge, and the draft then compiled into six artifacts. These small synthetic results justify exposing the reviewed profile, not removing review. [Receipt](../evidence/pac-reviewed-workflow-v0.1.json).

[Add independent intent checks](INTENT-CHECKS.md) to block structurally valid but behaviorally wrong workflows.
