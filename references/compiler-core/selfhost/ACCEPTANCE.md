# PAC compiler self-hosting acceptance

Studio self-building is not compiler self-hosting. The published Node compiler mixes generated field-write ownership with handwritten loading, validation, lowering and emission. A stage that just packages the same handwritten source, or regenerates a stored compiler blob, does not close this gate.

The [release App Contract](app.pac.json) defines the passing state. Its inputs are **observations from an independent runner**, not claims supplied by the compiler, an agent, a release JSON, or a public endpoint. No release credential belongs in the runner that executes a compiler candidate.

## Build to close all gates

1. **Compiler contracts, not a second bespoke compiler.** Author a shared typed compiler IR. Express composition, normalization, machine validation, app semantics and diagnostics against it. Migrate the related semantic passes together rather than promoting one isolated predicate per milestone. Separate the small native host (bytes, deterministic evaluation, artifact I/O and digests) from policy; inventory the host and review every primitive. The host cannot contain an alternative compiler or a hidden implementation of a claimed generated phase.
2. **Complete admitted targets.** Lower contracted profiles through a common pipeline: views and design, query and commands, media and subscriptions, API and agent surfaces, runtime and verification outputs. Keep renderer/runtime libraries as explicit dependencies; do not pretend these are authored compiler logic. No silent fallback or dropped unsupported features.
3. **Rebuild with the generated compiler.** Pin stage zero; stage zero builds stage one from Compiler Contracts. Stage one builds stage two, and stage two independently builds stage three. Require stage two and stage three path, executable mode, byte and manifest equality. Do not normalize away semantics-relevant differences. Hold a deterministic build budget, start from fresh directories, and record exact source, dependency and run hashes.
4. **Isolate the rebuild.** Stage one/two see only normalized contract sources, a bounded pinned host and declared dependencies. Stage-zero source/binary, prior generated outputs, secrets and external network are not mounted. Verify the boundary with planted forbidden reads/writes and a copied-compiler control; filename searches alone are not isolation proof.
5. **Qualify and ship.** Run a sealed held-out corpus with preserved diagnostics and artifact baselines, property/negative tests, and predeclared resource budgets. Require a freshly generated build of Studio from CLI and real Chromium plus distinct app references. Use bounded model checks on critical workflow claims; do not infer compiler correctness from one bounded proof. Keep the independent qualifier and provenance attached to the release.

Run the gate for current status with `node references/compiler-core/selfhost/status.mjs`; append `--require-self-hosted` for a rejecting exit code until the independent stage receipts can be produced. There is intentionally no flag or fixture that can declare the current toolchain ready. The next implementation slice is the shared semantic IR and one stage-one executable that can lower its own semantic contracts, with the trusted host boundary enumerated before code migration.

### First profile-level qualification: Jellyfin query emission

Run `node references/compiler-core/selfhost/query-receipt.mjs` from a Git checkout.
The local runner composes pinned imports, compiles and fingerprints both emitted
query artifacts, then runs the independent query cutover suite and checks the
same evidence again. The receipt binds Git HEAD and compiler source bytes
separately (including on a dirty tree), app root and imports, test inputs, suite,
runner, Node executable and results. It rejects skips, todo, stale or mismatched
evidence; the nine negative controls live in `query-receipt.test.mjs`.

This is a local qualification runner, not a signed attestation or authorization
for publication. A submitted receipt is not trusted: rerun from the candidate
checkout in the verifier's environment. Installed dependencies are not fully
attested and the run is not hermetic. This covers the query profile only and
does not advance or bypass any of the whole-compiler self-hosting criteria.
