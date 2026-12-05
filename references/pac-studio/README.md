# PAC Studio: contract-first bootstrap gate

This is the first **local Studio dogfood** reference. [The App Contract](app.pac.json) composes independently pinned workspace and build fragments. It specifies roles, actions, guards, effects and transitions, and uses the existing PAC compiler and runtime. The [independent acceptance oracle](ACCEPTANCE.md) and [recorded qualification](qualification.json) document what passed.

## Run it

Use the repository and compiler dependencies from their lockfiles, and Node 24 for the verified profile. From the repo root:

```sh
export PAC_STUDIO_REPO="$PWD"
export PAC_STUDIO_WORK="$(mktemp -d)"
node packages/pac-toolchain/bootstrap.mjs "$PWD" "$PAC_STUDIO_WORK/stage-zero"

node "$PAC_STUDIO_WORK/stage-zero/cli.mjs" inspect-build --project jellyfin
printf '%s\n' '{"action":"inspect_build","project":"studio"}' |
  node "$PAC_STUDIO_WORK/stage-zero/machine.mjs"

PAC_STUDIO_TEST_WORK="$PAC_STUDIO_WORK" node --test references/pac-studio/qualify.test.mjs
```

The generated CLI and JSON-over-stdin entry share the same normalized workflow but are independently invoked. Operation names, descriptions, prerequisites, and role gates come from the compiled App Contract. The JSON request contains only an operation ID and an admitted local project name; the compiler proof bits in the underlying workflow are internal. The local example registry admits the Studio and the unrelated Jellyfin reference; it is operator configuration, not a remote API. Lowering renders a request schema, executable entry points, and the workflow's normal PAC artifacts. The filesystem/compile/test adapters are intentionally shared hand-authored code, not patched generated files.

Each operation runs its prerequisite prefix in a fresh local invocation. It checks authorization and authored guards before effects, and commits only after the local evidence is observed. `validate-contract` checks composed source, core machine rules, supported scenario size, and release policy; deeper media/query/design validation happens in the real compiler during `generate-artifacts`. `inspect-build` additionally runs the referenced project's generated tests and returns file hashes, compiler outputs, and structured diagnostics. It does not re-run Jellyfin's separate Chromium qualification.

## Browser workbench

After the same stage-zero build, run:

    node "$PAC_STUDIO_WORK/stage-zero/browser.mjs"

Open the **local** access URL it prints. Do not share the capability fragment or expose the listener. The [companion App Contract](workbench.pac.json) pins the editor view, design and Studio workflow. The generated browser can edit an admitted Jellyfin contract draft, validate it, and invoke the same compiler/test workflow as the machine entry. Drafts run from isolated temporary snapshots; original sources are unchanged. Generated diagnostics, file inventories and digests are returned without workspace paths.

See [browser acceptance](BROWSER-ACCEPTANCE.md) and [qualification](browser-qualification.json). The local example permits editing the application root only. Imported fragments are pinned and read-only; multi-file editing, external workspaces, production identity and deployment are not included.

## What is pinned

Stage zero verifies [twenty-five selected compiler/bootstrap inputs](compiler-lock.json) by file digest. The source commit records the original trusted bootstrap; the v7 lock seals the promoted ownership policy, generated machine compiler, generated app composition, semantics, base target emission and query-profile emission, and their authored sources. It also hashes the selected PAC application-generator and compiler source trees and lockfiles on the actual checkout; stage one rejects a different source fingerprint before touching a project. This allows a newly run stage zero on integrated main to produce a new sealed package. The generated loaders bind the seal to the workflow, runtime, and schemas and reject altered bundled files. The loader itself is the entry trust root; this is not a signature for downloaded packages or a hermetic build claim about the installed Node runtime and dependencies.

The generated machine entry can compile Studio's own App Contract again using the pinned PAC compiler. The qualification independently compares relative filenames, modes, sizes and hashes of all stage-zero and stage-one outputs. This is reproducible Studio surface self-rebuild, **not a self-hosted PAC compiler**. No production identity, public-network serving, shell tool, deployment, or formal verification of the compiler is claimed. See the [independent compiler ownership shadow pass](../compiler-core/ownership/README.md) for separate compiler-core progress.
