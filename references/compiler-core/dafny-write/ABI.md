# Dafny pilot: app state-write frame

This pilot generates an executable-shaped Dafny model from the real commerce-checkout `reserve` action. It checks which service owns each declared write, extracts role and guard predicates, translates arithmetic over exact mathematical integers, preserves fields outside the action's write set, and denies guard-, role-, or bound-invalid writes without changing the modeled state. Two planted defects must fail verification. The production Node path remains a separate implementation checked via differential fixtures; this is not a proof of JavaScript code, persistence, Dapr or SQLite.

The companion runtime policy defines exact intermediate arithmetic and safe JSON integer writes. A large nested expression can produce a safe small final integer, so checking only the final range while using floating-point intermediates is unsound. Dedicated integration tests exercise the ordinary app compiler and runtime, including a false guard that previously passed, stable snapshot evaluation of two writes, and a rejected late write with no receipt, event, revision or persistence callback.

## Reproduce

Use Dafny 4.11.0 and Node 22 or newer. From the repo root, set `DAFNY` to the path to that binary and run:

```sh
work=$(mktemp -d)
for case in clean allowed denied rounded; do
  node references/compiler-core/dafny-write/generate.mjs "$case" > "$work/$case.dfy"
  "$DAFNY" verify "$work/$case.dfy"
done
node --test tests/exact-write.test.mjs
```

The clean proof must succeed. The other three intentionally implement an unlisted write, a mutation on denial, and the rounded arithmetic result, respectively. Each must fail with a postcondition error, not a parse or tool error. The proof is conditional on how the generated model represents roles, stock checks and write bounds. Action availability, event/receipt persistence and authenticated identity are exercised separately by runtime tests, not proved here. No specialized profile is switched to this verifier.
