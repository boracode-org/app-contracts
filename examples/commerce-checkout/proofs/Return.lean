def restock (returned : Bool) (stock quantity : Nat) : Bool × Nat :=
  if returned then (true, stock) else (true, stock + quantity)

theorem first_return_credits_units (stock qty : Nat) :
    (restock false stock qty).2 = stock + qty := rfl

theorem returned_order_does_not_credit_again (stock qty : Nat) :
    (restock true stock qty).2 = stock := rfl

theorem return_replay_is_idempotent (returned : Bool) (stock qty : Nat) :
    restock (restock returned stock qty).1 (restock returned stock qty).2 qty =
    restock returned stock qty := by
  cases returned <;> rfl
