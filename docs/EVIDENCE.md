# Evidence levels, not one leaderboard number

The two grades are independent. **A2/R1** can mean a particular agent/model/harness worked unattended on a given benchmark, but the reference application's build is only runnable with ordinary receipts. **A0/R3** can mean no agent has been evaluated on that contract, yet an independent person can rebuild it from a published trace.

A release must report what is included: contract, implementation, environment lock, fixtures, machine command receipts, and at higher levels a sanitized coding-session trace and independent replay. A coding-session trace is not hidden model reasoning. It is a consented sequence of visible prompt/response events, commands, patches, exit codes, artifact digests and intentional omissions. Preserve enough evidence for reruns without requiring publication of private transcripts. Never promote a candidate because it marked itself done.

Use the protocol in contracts/evidence-levels.json. This release is **A0 / R1**. It includes generated conformance step results, not a full coding-session log. No claim is made that hosted model responses can be replayed bit-for-bit.
