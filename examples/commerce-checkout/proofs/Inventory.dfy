method Reserve(stock: nat, qty: nat) returns (available: nat, reserved: nat)
  requires qty <= stock
  ensures available == stock - qty
  ensures reserved == qty
  ensures available + reserved == stock
  ensures available <= stock
{
  available := stock - qty;
  reserved := qty;
}

method DeclineAndRelease(available: nat, reserved: nat) returns (stock: nat, outstanding: nat)
  ensures stock == available + reserved
  ensures outstanding == 0
{
  stock := available + reserved;
  outstanding := 0;
}

method Consume(available: nat, reserved: nat) returns (stock: nat, outstanding: nat)
  ensures stock == available
  ensures outstanding == 0
  ensures stock + outstanding <= available + reserved
{
  stock := available;
  outstanding := 0;
}
