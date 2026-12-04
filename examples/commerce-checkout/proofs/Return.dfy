method AcceptReturn(alreadyReturned: bool, stock: nat, qty: nat)
  returns (returned: bool, newStock: nat)
  ensures returned
  ensures alreadyReturned ==> newStock == stock
  ensures !alreadyReturned ==> newStock == stock + qty
{
  returned := true;
  newStock := if alreadyReturned then stock else stock + qty;
}
