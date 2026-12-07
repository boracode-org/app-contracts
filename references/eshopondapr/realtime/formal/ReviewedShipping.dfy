datatype Saved = Address(revision: nat, street: string, city: string, region: string, country: string)
datatype Order = Snapshot(id: nat, owner: nat, desk: nat, tenant: nat, address: Saved)
datatype Receipt = None | Some(order: Order)
datatype Decision = Reject | Commit(value: Order) | Reuse(value: Order)

// Pure decision core only. A returned Commit authorizes one atomic transaction, but this
// verification neither models SQLite nor proves the JavaScript evaluator refines this abstraction.
method Decide(prior: Receipt, review: Saved, current: Saved,
              id: nat, owner: nat, desk: nat, tenant: nat) returns (answer: Decision)
  requires prior.Some? ==> prior.order.owner == owner && prior.order.tenant == tenant
  ensures prior.Some? ==> answer == Reuse(prior.order)
  ensures prior.None? && review != current ==> answer == Reject
  ensures answer.Commit? ==> prior.None? && review == current &&
                                    answer.value == Snapshot(id,owner,desk,tenant,review)
{
  if prior.Some? { return Reuse(prior.order); }
  if review != current { return Reject; }
  return Commit(Snapshot(id,owner,desk,tenant,review));
}

datatype Principal = Buyer(id: nat, tenant: nat) | Staff(id: nat, tenant: nat) | Other
datatype Result = Hidden | Visible(address: Saved)
method Detail(order: Order, p: Principal, exactId: nat) returns (result: Result)
  ensures result.Visible? <==> (exactId == order.id &&
    ((p.Buyer? && p.id == order.owner && p.tenant == order.tenant) ||
     (p.Staff? && p.id == order.desk && p.tenant == order.tenant)))
  ensures result.Visible? ==> result.address == order.address
{
  if exactId == order.id {
    match p
    case Buyer(id, t) => if id == order.owner && t == order.tenant { return Visible(order.address); }
    case Staff(id, t) => if id == order.desk && t == order.tenant { return Visible(order.address); }
    case Other =>
      return Hidden;
  }
  return Hidden;
}
