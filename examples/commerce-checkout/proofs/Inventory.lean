theorem reserve_release_identity (stock qty : Nat) (available : qty ≤ stock) :
    (stock - qty) + qty = stock :=
  Nat.sub_add_cancel available

theorem reserve_never_increases (stock qty : Nat) : stock - qty ≤ stock :=
  Nat.sub_le stock qty

theorem no_increase_when_reservation_is_consumed (stock qty : Nat) :
    stock - qty + 0 ≤ stock := by
  rw [Nat.add_zero]
  exact Nat.sub_le stock qty

theorem reserve_preserves_total (stock qty held : Nat) (available : qty ≤ stock) :
    stock - qty + (qty + held) = stock + held := by
  rw [← Nat.add_assoc, Nat.sub_add_cancel available]
