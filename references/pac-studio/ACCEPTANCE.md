# PAC Studio independent acceptance gates

These expected results are authored independently of the generated tool list and runtime. The Studio is not the PAC compiler; it drives the pinned existing compiler.

| Case | Independent result required |
| --- | --- |
| Stage zero | Compile the composed Studio App Contract twice into new output directories. Hash every output, not just the manifest, and demand identical names, modes, bytes, and hashes. |
| Two surfaces | A newly emitted CLI and a distinct newly emitted request/response machine entry must execute the same operation from the same contract and return equivalent results except for runtime-only fields. The caller may select an admitted local project and operation; callers must not supply compiler or verification proof. |
| Real project | Through the generated Studio, build and test a separately authored PAC reference. Inspect the artifact manifest, the upstream PAC OpenAPI and, on the selected media project, the compiled media profile and actual test exit results. Building the Studio contract alone is insufficient. |
| Fail closed | A referenced source import with modified bytes and the original pin fails validation before product artifacts exist. Admitting an unknown project, providing a foreign role or proof field, or modifying an already compiled Studio bundle must not run a compiler. |
| Stage one | If supported, invoke a generated Studio command to build the same Studio contract again; compare the entire normalized application/runtime package. This qualifies self-rebuilding surfaces against a pinned compiler, not a self-hosted compiler. |
| Boundaries | Synthetic local projects only; no browser UI, production auth, repository writes, publish/apply action, or external inference claimed. Tests are not whole-PAC verification. |
