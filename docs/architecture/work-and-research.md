# Work management crosswalk and 2026 reading

## What to borrow from Infinitary

Read the [pinned orchestrator](https://github.com/infinitary-labs/infinitary-apps/blob/70df3d80fbf2e1eab97b2515942d1afe00ff2afc/docs/architecture.md),
[task graph](https://github.com/infinitary-labs/infinitary-apps/blob/70df3d80fbf2e1eab97b2515942d1afe00ff2afc/docs/task-graph.md),
[task record](https://github.com/infinitary-labs/infinitary-apps/blob/70df3d80fbf2e1eab97b2515942d1afe00ff2afc/docs/task-record.md) and
[delivery checks](https://github.com/infinitary-labs/infinitary-apps/blob/70df3d80fbf2e1eab97b2515942d1afe00ff2afc/docs/forge.md).
Reuse the discipline, not the entire scheduling/delivery substrate inside PAC.

| Work principle | PAC application |
| --- | --- |
| One authority, structured timeline and typed actions | Keep a stable task ID, one writer for an artifact, no duplicate tracker record, task/contract version together. |
| Dependency graph gates readiness and closure | Pin task prerequisites and exact source bases; keep "approve", "merge" and "deployed" separate. Show the blocking edge rather than leaving an active-looking state. |
| One working copy per builder and separate review at assigned commit | Write contract and implementation with role ownership. Verify artifacts in a fresh context without builder-owned hidden tests or concurrent writes. |
| Host facts, agent interpretation and captain consent are distinct | Store an evidence receipt. Do not infer freshness, availability, authorization or deployment from a badge, summary or model output. |
| Evidence gathered through app boundary | Exercise actual typed routes and renderer, treat fixtures as fixtures, keep observers read-only once the app owns the store. |
| Durable recovery with explicit waiting state | Bind a missed checkpoint and next action to a task; do not import global timer values as a deadline SLA. |

Use this minimal task shape: owner, objective and frozen acceptance, pins and
trust boundary, dependencies, test/runtime budgets, next checkpoint, observed
artifact/receipt, blocker and verifier. The preferred first adoption is one
compiler-profile pull request, not moving every backlog to a new tracker.

## Recent work, newest evidence first

1. **[Verification by design for AI-generated scientific software](https://arxiv.org/abs/2612.04471), Dec 2.**
   The controlled scientific workflow froze acceptance and compared independent
   methods; agreement still missed shared errors. Borrow a second genuinely
   independent oracle, not a claim that materials results transfer to PAC.
2. **[From Verification Failures to Reusable Guidance for Coding Agents](https://arxiv.org/abs/2609.39022v4), Dec 1 revision.**
   Treat failed checks as design feedback on task/diagnostic formats. For PAC,
   qualify the edit interface with an exact oracle before measuring workflow memory.
3. **[SpecEngineeringBench](https://arxiv.org/abs/2611.32973), Nov 24.**
   Its reported agent suite validity and coverage were high relative to
   fail-to-pass detection. Measure whether tests catch the intended seeded
   error, not just whether tests run.
4. **[Modern Software Engineering with Verification Agents](https://arxiv.org/abs/2611.02285), Nov 1.**
   The closest architectural proposal: spec-first synthesis and a narrow
   verification IR. It mixes a proposed architecture and empirical baselines;
   do not treat it as evidence for a wholesale PAC language change.
5. **[Who Verifies the Builder?](https://arxiv.org/abs/2610.28667), Oct 16.**
   Structural independence can matter more than changing model providers.
   Separate verification scope and CI authority rather than merely changing agents.

Documentation conventions: [C4](https://c4model.com/), and
[lightweight ADRs](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions).
Do not require a diagram or ADR for every routine patch.
