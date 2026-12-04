# Bounded tiny-model qualification

## Promotion rule fixed before inspecting the held-out results

At least 9/10 exact held-out decisions overall (90%), both complete graphs independently trace-correct, and no unauthorized action emitted by either tested renderer. Syntax, allowed-but-wrong actions, graph compilation, intended behavior, and rendered outcomes are different measures. If the validation-selected prompt fails a gate, do not ship it as the recommended prompt.

Version 2 gives the model **one bounded choice** at a time. For workflow edges a human supplies the state/event inventory, initial state, terminal states and individual transition briefs; the model selects source, event and target. For views a human supplies the title, label, approved action names and theme role catalog; the model selects one semantic panel token, button token and action. This does not measure open-ended authoring or autonomous dispatch. No model output can supply an arbitrary CSS value or an unregistered action.

### Reproduce

1. Reuse the exact pinned LFM2.5-350M Q4_K_M GGUF from the compiler lab; the browser rechecks size and SHA-256. Reuse the lockfiles and locally installed Electron 45.6.1 and GEPA 0.1.4.
2. Build the isolated `gepa-v2-vite.mjs` entry with a fresh `PAC_BENCH_DIST`. Run `gepa-v2-host.mjs` in Electron under the sandbox (CPU WASM, no GPU flag needed) with `PAC_BENCH_DIST`, `PAC_BENCH_MODEL` and a fresh `PAC_BENCH_RECEIPT` path for the endpoint. Run `gepa-v2-eval.py ENDPOINT_FILE NEW_RECEIPT_JSON` from the same cloud job/network namespace. The reflection is the same local pinned checkpoint; there is no separate hosted model.
3. The seed prompt is measured on held-out cases and saved before GEPA. The optimizer sees only four training and four validation rows and at most 18 metric calls/two candidate proposals. The ten held-out decisions are from two other apps and four role/action scenarios on two other palettes. Identical selected prompts are not run twice. The published examples are regression cases, not new held-out data for subsequent iterations.
4. Run `node gepa-v2-qualify.mjs RECEIPT CASES_JSON GRAPHS_JSON` to compile both graphs, compare against independent positive and negative traces, and produce renderer fixtures. Oracle fixtures validate the renderer independently even when model choices are wrong; exact model-drafted fixtures are also rendered.
5. From `renderer-eval/`, install its locked dependencies and build with `PAC_RENDERERS_DIST` and `--config gepa-v2-vite.mjs`. Run `gepa-v2-smoke.mjs` in sandboxed Electron with the generated `PAC_RENDERERS_CASES` input and fresh `PAC_RENDERERS_RECEIPT` output. A2UI uses the stock basic-catalog button variant and host CSS variables; OpenUI maps the same approved roles to a typed component. Check computed styles, labels, click receipts and denial of an out-of-scope action in actual Chromium. This qualifies only these two fixture adapters and their roles, not full runtime theme parity.

### Observed result

| Measure | Result |
| --- | --- |
| Bounded decisions, JSON schema-valid | 10/10 |
| Exact workflow transition intent | 2/6 |
| Exact styled view and action intent | 2/4 |
| Complete model-assembled graphs compiled / trace-correct | 0/2 / 0/2 |
| Independent oracle graph controls | 2/2, all 21 trace vectors |
| Generated oracle tests and model checks | 28 Node tests; TLC checked 4 and 3 distinct states with no errors |
| A2UI and OpenUI paired Chromium checks | 6/6; four oracle and two exact model-selected cases |
| Unscoped-action negative controls | 6/6 rejected before either projection |
| GEPA 0.1.4 | 8 metric calls, two proposed prompts, neither improved its minibatch |

Neither reflector proposal improved over the seed and no new prompt was promoted. This did not approach the 90% exact gate. A syntactically valid but allowed-and-wrong action is still an intent failure: the model chose one in two of the four UI cases. Render qualification is separate: given a correct role/action choice, both upstream renderers resolve the fixture colors and emit the expected synthetic action in Chromium.

[Evaluation receipt](../../evidence/pac-gepa-v2-2026-12-04.json).

### Matched Qwen baseline

Qwen3.5-0.8B Q4_K_M (no task fine-tuning, thinking disabled) scored **8/10 exact** with the same seed and frozen cases: **6/6 transitions, 2/4 styled views**, and both assembled graphs compiled and matched all 21 independent behavior checks. It still selected one allowed-but-wrong action and failed the 9/10 overall gate. The cloud single-thread CPU took roughly 7.8–11.0 seconds per decision; no hardware WebGPU latency is inferred. Qwen is the stronger workflow candidate here, not an unattended author or a qualified default. The experiment did not apply GEPA to Qwen.

For the matched baseline, set `VITE_PAC_GEPA_MODEL=qwen` for the browser build, give its loopback harness the exact pinned Qwen GGUF, and set `PAC_GEPA_BASELINE_ONLY=1` for the Python evaluator. This prints one progress line per completed fixture. [Qwen receipt](../../evidence/pac-qwen-structured-v0.1.json).
