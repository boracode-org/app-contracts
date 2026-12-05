# Semantic Compiler Contract v1

This stage owns normalization and machine/typed state-ownership policy. It does not emit the six machine backend files or replace production. Its source is a JSON Compiler Contract, not a pasted compiler. Each named program has an ordered set of checks. A check comprises a predicate, exact diagnostic code and path, and optionally a bounded loop over an array. Early stops guard later operations. The host provides typed access, bounded boolean and collection operations, graph closure and canonical sorting, but no PAC machine-specific diagnostics or validation sequence. The limits and all diagnostic paths are authored.

The intermediate form admits only declared operations, no code evaluation, dynamic imports, external data, macros or arbitrary functions. Canonical output sorts mapping keys, preserves ordered clauses, and serializes deterministically. The generated compiler is an executable ESM module; the only generated-module dependency is the fixed, separately audited generic host. It can check and normalize other machine contracts, evaluate typed write policies, and lower a validated Compiler Contract including its own into a next-generation executable. Compiler Contract structural validation (an essential bootstrap primitive) stays in the host; generated semantic checks decide candidate admission before emission. Backends are deferred.

The independent harness compares ordered diagnostics and normalized machine IR against pinned Stage 0. It checks intermediate generated modules from separate fresh folders, runs a disposable diagnostic-only compiler-contract mutation, and exercises denied sibling reads. Node filesystem permissions are not an OS/network sandbox; lack of verified network isolation keeps the full release gate closed.

## Machine targets

The emission declaration has ordered bindings, six named artifact expressions, and a vector count. It uses bounded collection operations, formatting, ordered JSON objects, and text templates. Ordered JSON objects are encoded as pairs so deterministic compiler generation cannot reorder the target schema. The legacy machine module is an independent qualification oracle, never a dependency of the generated executable. This targets the machine layer only, not the composed app emitter, renderer or deployment.

## Default machine entry point

The portable implementation behind `packages/pac-compiler/spec.mjs` uses the generated module by default in Node and in the built browser compiler. The legacy file is now an exact, digest-pinned test oracle, never imported by either runtime. Studio's v3 lock records the authored source, generated module and host digests; the test suite regenerates the module and compares exact bytes. To regenerate into a fresh file for review:

    node references/compiler-core/semantic/regenerate.mjs > /tmp/pac-machine-regenerated.mjs

The bundle preserves the old API and all six target bytes on the qualified corpus. Composition, product profiles and application-level emitters still include handwritten code; the full self-host release check remains closed.
