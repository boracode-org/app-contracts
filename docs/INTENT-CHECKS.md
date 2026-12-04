# PAC independent intent checks

A valid state graph can be wrong. For example, a typo can make Approve lead to Declined while the graph still passes structural lint and TLC type/terminal-trapping checks. The graph's own generated tests merely restate the edges it contains. An independent assertion, written outside the candidate synthesis path, catches a difference.

Use the **Independent intent checks** panel in the Compiler Lab, or pass `--check intent.json` when compiling from the CLI:

```json
{"schema":"pac.intent/v1","scenarios":[
  {"id":"approval","steps":[["submit","review"],["approve","approved"]]},
  {"id":"no_review_bypass","steps":[["approve",null],["submit","review"]]}
]}
```

Each scenario starts at the app's initial state unless its optional `start` names a declared state. A step is `[event, expectedNextState]`. A `null` assertion expects no transition, so the next step still sees the same state. PAC reports the first mismatch in each scenario with the observed state, event, expected result and actual result. Workflow proposals do not populate or edit the separate assertions.

Without supplied assertions the lab compiles structural artifacts as before, labeled unqualified by independent checks. With assertions present, malformed cases or any mismatch block all artifact output. A passing run includes `intent-receipt.json` alongside the six structural artifacts. Passing shows only that these cases agreed with the graph, not what the user meant in cases they did not specify.

```text
node packages/pac-compiler/cli.mjs workflow.json new-output --check intent.json
```

`--design DESIGN.md` can be combined with `--check` in either order. On a failing intent check no output directory is created. No model, runtime service or network call is needed. The browser test swaps approve and decline destinations in a still-valid graph and checks that a visible mismatch replaces the artifact download controls.

The first harder qualification covered three new workflows with loops, inverted wording and plausible wrong choices. Qwen got **8/12** edges correct. Two model graphs failed structural validation. The reading-session graph compiled but substituted a permitted yet incorrect event; an independent check blocked it. All three known-good graphs passed. [Hard workflow receipt](../evidence/pac-hard-workflows-v0.1.json). Published cases are now regressions, not fresh holdouts.

## Receipt identity and independent event vocabulary

A v2 intent receipt includes `pacSha256` over the exact emitted UTF-8 `pac.json` and `intentSha256` over the authored intent JSON text supplied to the compiler. These bind the receipt to a particular contract and assertion source even when a different graph happens to pass the same traces. A digest is not a signature or additional proof of omitted behavior. Recompute from the original files and rerun the checks when verifying a shared receipt.

Optionally add top-level `events`, a list of independently approved event IDs. Candidate graph edges outside it and misspelled events in assertions are rejected. For deliberate unknown-event tests, list their names in `unknownEvents`; those steps may only assert `null`, and the candidate graph cannot implement those events. Legacy intent files without a vocabulary still run and do not distinguish a typo from a deliberate unrecognized event. The intent profile remains `pac.intent/v1`; only the output receipt changes to `pac.intent.receipt/v2`.
