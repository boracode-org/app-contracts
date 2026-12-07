-- Candidate only until checked by the pinned Lean comparator.
-- This models pure grouped demand for two SKUs, not database transactions.
def reserveGrouped (a b askA askB : Nat) : (Nat × Nat) × (Nat × Nat) :=
  if askA ≤ a ∧ askB ≤ b then ((a - askA, b - askB), (askA, askB))
  else ((a, b), (0, 0))

theorem reserve_exact (a b askA askB : Nat) (h : askA ≤ a ∧ askB ≤ b) :
    reserveGrouped a b askA askB = ((a - askA, b - askB), (askA, askB)) := by
  simp [reserveGrouped, h]

theorem reserve_denied_no_change (a b askA askB : Nat) (h : ¬ (askA ≤ a ∧ askB ≤ b)) :
    reserveGrouped a b askA askB = ((a, b), (0, 0)) := by
  simp [reserveGrouped, h]

theorem fixture_two_skus :
    reserveGrouped 2 2 2 2 = ((0, 0), (2, 2)) ∧ reserveGrouped 2 1 2 2 = ((2, 1), (0, 0)) := by
  decide
