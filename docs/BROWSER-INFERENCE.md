# PAC local browser inference

**Decision:** use the existing llama.cpp GGUF runtime through wllama 4.0.0, with WebGPU as the preferred execution backend. Retain the same pinned checkpoint and deterministic tools. Do not add an ONNX model download or a separate WebGL executor for this profile. Transformers.js/WebGPU remains an alternative for models distributed in ONNX, not a required dependency.

- **Auto:** request a browser adapter, reject known software adapters for production acceleration, and try all-layer offload. The UI reports WebGPU only after llama.cpp reports a positive offloaded-layer count. If the attempt fails or no adapter is available, it explicitly labels the CPU WASM fallback.
- **Require WebGPU:** refuse to start when the browser lacks a usable adapter or llama.cpp does not confirm offload. **CPU WASM** is also selectable for comparisons.
- Model loading is explicit. PAC checks length and SHA-256 against a pinned checkpoint. A verified downloaded file stays in memory in this tab for switching backends; no user prompt is uploaded. The compatibility WASM is pinned and served by the same site. Browser permissions and GPU/driver combinations may differ.
- **Check local speed** measures model readiness, first emitted text, and completion time for a fixed 32-token-budget prompt. First text is not time from initial page load. Model readiness includes fetching or reading the model and verification; repeat with an already-loaded model to isolate generation. No timings are sent to a server.
- The model does not execute app actions or bypass the contract. Backend selection changes inference, not the set of authorized tools or the compiler.

## Qualification

The cloud Chromium runner has no hardware adapter. It exercised automatic fallback and strict refusal through the actual UI with a local GGUF. An isolated SwiftShader run confirmed WebGPU dispatch with the same pinned LFM checkpoint (17/17 layers) and with Qwen 0.8B (25/25). **SwiftShader is CPU software emulation**, not a measurement of GPU acceleration. The same two 32-token LFM prompts were used for both paths; this is a smoke benchmark, not a statistical performance comparison or an intent test.

See [measured receipts](../evidence/pac-browser-webgpu-v0.1.json). Actual hardware WebGPU latency, power and memory on Chrome/Safari and phones remain unmeasured. For an interactive release target, measure three warm repetitions at minimum on each target device and report the median and range for first text, total decode and accepted spec output, along with the exact backend and model digest. Do not pick a model solely because it decodes faster.

Reproduce using `PAC_BENCH=1 PAC_COMPILER_DIST=/path/to/out npm run pac:compiler:build`. Run `gpu-browser-smoke.mjs` with Electron 45.6.1 and `PAC_GPU_DIST`, `PAC_GPU_MODEL` (the exact cached GGUF), `PAC_GPU_RECEIPT` (a new JSON file), and `PAC_GPU_MODE=auto|cpu|webgpu`. Select `VITE_PAC_MODEL=qwen` when building for the Qwen comparison. With `PAC_GPU_UI=1`, the fixture additionally verifies the no-adapter browser UI. The test-only SwiftShader route is never a recommended browser setting for users.
