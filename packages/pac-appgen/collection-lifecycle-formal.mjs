// Bounded model of committed lifecycle outcomes, not a refinement proof of the JS/SQLite adapter.
export function collectionLifecycleModel(command,{fault='none'}={}){
  const l=command.collection?.lifecycle;
  if(!l||!/^[a-z][a-z0-9_]{0,31}$/.test(command.name)||!['none','late_cancel','partial_hold','double_hold',...(l.payment?['early_pay','lost_release']:[])].includes(fault))
    throw Error('Invalid collection lifecycle model');
  const name='PacCollection_'+command.name,s=x=>JSON.stringify(x);
  const payment=l.payment;
  const vars=['phase','now','start','left','held','premature'];
  const text=String.raw`---- MODULE ${name} ----
EXTENDS Integers
Submitted == ${s(l.submit.to)}
Ready == ${s(l.expire.to)}
Accepted == ${s(l.accept.to)}
Cancelled == ${s(l.cancel.to)}
Rejected == ${s(l.reject.to)}
${payment?`Paid == ${s(payment.yes.to)}
Declined == ${s(payment.no.to)}`:''}
Demand == 2
VARIABLES ${vars.join(', ')}
vars == <<${vars.join(', ')}>>
Init == /\ phase = Submitted /\ now = 0 /\ start \in {1, 2, 4}
        /\ left = start /\ held = 0 /\ premature = FALSE
Tick == /\ now = 0 /\ now' = 1 /\ UNCHANGED <<phase, start, left, held, premature>>
Cancel == /\ phase = Submitted /\ now ${fault==='late_cancel'?'\\in {0, 1}':'= 0'}
          /\ phase' = Cancelled /\ premature' = (now = 1)
          /\ UNCHANGED <<now, start, left, held>>
Expire == /\ phase = Submitted /\ now = 1 /\ phase' = Ready
          /\ UNCHANGED <<now, start, left, held, premature>>
Reserve == /\ phase = Ready /\ phase' = IF left >= Demand THEN Accepted ELSE Rejected
           /\ held' = IF left >= Demand THEN Demand ELSE ${fault==='partial_hold'?'1':'0'}
           /\ left' = left - held' /\ UNCHANGED <<now, start, premature>>
Replay == ${fault==='double_hold'?String.raw`/\ phase = Accepted /\ left >= Demand /\ held' = held + Demand
          /\ left' = left - Demand /\ UNCHANGED <<phase, now, start, premature>>`:'UNCHANGED vars'}
${payment?String.raw`Pay == /\ phase ${fault==='early_pay'?'\\in {Submitted, Accepted}':'= Accepted'} /\ phase' = Paid
       /\ UNCHANGED <<now, start, left, held, premature>>
Decline == /\ phase = Accepted /\ phase' = Declined
           /\ left' = ${fault==='lost_release'?'left':'left + held'} /\ held' = ${fault==='lost_release'?'held':'0'}
           /\ UNCHANGED <<now, start, premature>>`:''}
Next == Tick \/ Cancel \/ Expire \/ Reserve \/ Replay${payment?String.raw` \/ Pay \/ Decline`:''}
Spec == Init /\ [][Next]_vars
DeadlineWinner == ~premature
AtomicHold == /\ left >= 0 /\ left + held = start
              /\ held = (IF phase ${payment?'\\in {Accepted, Paid}':'= Accepted'} THEN Demand ELSE 0)
NoPrematureStock == (phase \in {Ready,Accepted}) => now = 1
====
`;
  const cfg='SPECIFICATION Spec\nINVARIANT DeadlineWinner\nINVARIANT AtomicHold\nINVARIANT NoPrematureStock\nCHECK_DEADLOCK FALSE\n';
  return {name,artifacts:{[name+'.tla']:text,[name+'.cfg']:cfg}};
}

export const collectionLifecycleArtifacts=plan=>Object.assign({},...plan.commands.filter(c=>c.collection?.lifecycle).map(c=>collectionLifecycleModel(c).artifacts));
