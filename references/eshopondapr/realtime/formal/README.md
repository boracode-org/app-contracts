# Reviewed checkout snapshot assurance

The eShop App Contract declares the typed owner-scoped source, the selected ID,
the copied fields, and the exact-order projection. The review covers the
source ID, revision and values as well as the basket. The retained receipt
lookup precedes re-resolving the source. No address bytes belong in the
receipt, generic list, or subscription payload. The exact order-detail query
requires the authorized parent and independent child scope; the generated
buyer and staff views request this detail only after choosing an order.

- `ReviewedShipping.tla`: bounded model (one basket, one retained key, two
  synthetic addresses under one source ID, at most three edits, one shipment).
  Run the supplied configuration with TLC. Replacing the strict Mode with
  `bypass_fresh`, `live_join`, `rewrite_replay`, or `feed_leak` must each
  violate an invariant, not merely fail to load.
- `ReviewedShipping.dfy`: independent pure review/replay and read-scope
  decisions. This does not prove refinement of the JS evaluator, SQLite, or Dapr.
- `GroupedStock.lean`: candidate exact/insufficient two-SKU obligations for
  the separate grouped-stock gate. Do not credit it until fresh challenge and
  solution exports are checked in the pinned, cached comparator (normal
  sandbox; no forbidden axioms, stale exports, or weakened statements).

These are synthetic checks only. They do not qualify existing-data migration,
address-book CRUD, a browser deep link, natural deadline performance under
load, distributed SQL authority, or a live carrier/payment provider.
