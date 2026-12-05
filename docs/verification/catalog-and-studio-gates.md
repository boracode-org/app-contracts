# Contract-first verification: catalog and PAC Studio

These are independent acceptance gates recorded before implementation results. No conformance result is implied by this document.

## Catalog and library navigation

Source anchors: Jellyfin's pinned [user views](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/UserViewsController.cs#L54-L94) and [scoped item query](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/ItemsController.cs#L410-L455). PAC's first gate is a scoped, deterministic adaptation, not upstream endpoint or generalized dynamic ACL parity.

1. Author the library source, item-to-library relationship, visibility rules, selected-library ID binding, field and sort allowlists, page size, labels and focus semantics in App Contracts. The host derives identity from its authenticated principal. UI route bindings and filter keys are generated, not hand-written per app.
2. Use a published child in a hidden library, a published child with a missing parent, and the same item ID in a different tenant. Visibility of the parent is a prerequisite **before** computing counts, paging, search, exact lookup and the playback grant. Require identical observable allow/deny results in both portable and SQLite query engines.
3. Browser: a library switch clears stale detail, updates result count and scope, and preserves deliberate keyboard focus at desktop and 390px. Search, sorting and pagination do not expose hidden titles. Test an empty library, no results, and denial without relying only on hidden buttons. Existing playback/resume still passes with admitted titles.
4. Independently mutate only approved view copy, limit or sort declarations and show the emitted behavior changes without edits to generated code. Use a compiler negative control that binds a navigation query to a filter without declared authority. Record real test counts, output hashes and limits.

## PAC Studio dogfood

1. Author the Studio App Contract before implementing its adapter. It declares who can run validate, compose, generate and verify; operation inputs and outputs; structured diagnostics; artifact hashes; the concrete boundary for allowed local inputs; and no implicit publish or deployment operation.
2. Pin a stage-zero PAC compiler and all tool versions. In two clean output directories, build the declared surfaces from the same inputs and compare normalized bytes by digest. Invoke at least two generated surfaces against the same actual PAC reference and require equivalent results. A mock implementation does not qualify.
3. Require the generated tool to consume Studio's own contract through the same path it uses for another app. Change an allowed Studio declaration and observe the corresponding generated difference. Corrupt a pinned input or withhold permissions and require an independently asserted, actionable diagnostic with no publish side effect.
4. Keep three statuses separate: **contract-generated tool surfaces**, **tooling can regenerate its own surfaces**, and **compiler is itself self-hosted**. The first two do not prove the third. Do not call an authored but unexecuted test a pass. An independent oracle must be able to reject the output.
