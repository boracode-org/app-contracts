// Bounded committed states for one synthetic job, one related reservation, and one terminal decision.
// This is not a refinement of SQLite, networking, concurrency, identity, or source parsing.
export function deferredModel(command,{fault='none'}={}) {
  if(!command.defer||!['none','enqueue','settle'].includes(fault)||!/^[a-z][a-z0-9_]{0,31}$/.test(command.name))
    throw Error('Invalid deferred model');
  const name='PacDeferred_'+command.name;
  const outcomes=Object.keys(command.defer.decisions).map(d=>JSON.stringify(d)).join(', ');
  const reverse=JSON.stringify(command.defer.reverse?.decision??'');
  const text=String.raw`---- MODULE ${name} ----
EXTENDS Naturals
NoJob == "no_job"
Pending == "pending_job"
DecisionNames == {${outcomes}}
ReverseDecision == ${reverse}
VARIABLES rowState, jobState, stock, ack, allowed
vars == <<rowState, jobState, stock, ack, allowed>>
Init == /\ rowState = NoJob /\ jobState = NoJob
        /\ stock = 1 /\ ack = FALSE /\ allowed = TRUE
HeldQuantity == ${command.defer.reverse?1:0}
Create == /\ rowState = NoJob
          /\ rowState' = Pending /\ jobState' = Pending
          /\ stock' = stock - HeldQuantity /\ ack' = FALSE
          /\ UNCHANGED allowed
Decide(d) == /\ allowed /\ rowState = Pending /\ jobState = Pending
             /\ rowState' = d /\ jobState' = d
             /\ stock' = IF d = ReverseDecision THEN stock + HeldQuantity ELSE stock
             /\ ack' = FALSE /\ UNCHANGED allowed
Replay(d) == /\ allowed /\ jobState = d /\ ack' = TRUE
             /\ UNCHANGED <<rowState, jobState, stock, allowed>>
LoseAck == /\ ack' = FALSE /\ UNCHANGED <<rowState, jobState, stock, allowed>>
ChangeAuthority == /\ allowed' \in BOOLEAN
                   /\ UNCHANGED <<rowState, jobState, stock, ack>>
${fault==='enqueue'?String.raw`Partial == /\ rowState = NoJob /\ rowState' = Pending
           /\ UNCHANGED <<jobState, stock, ack, allowed>>`:''}
${fault==='settle'?String.raw`Partial == /\ allowed /\ jobState = Pending
           /\ rowState' \in DecisionNames
           /\ UNCHANGED <<jobState, stock, ack, allowed>>`:''}
Next == Create \/ (\E d \in DecisionNames: Decide(d) \/ Replay(d)) \/ LoseAck \/ ChangeAuthority${fault==='none'?'':String.raw` \/ Partial`}
Spec == Init /\ [][Next]_vars
TypeOK == /\ rowState \in DecisionNames \cup {NoJob, Pending}
          /\ jobState \in DecisionNames \cup {NoJob, Pending}
          /\ stock \in {0, 1} /\ ack \in BOOLEAN /\ allowed \in BOOLEAN
RecordJobParity == rowState = jobState
ExactlyHeldStock == stock = (IF rowState \in {NoJob, ReverseDecision} THEN 1 ELSE 1 - HeldQuantity)
AckNeedsDecision == ack => jobState \in DecisionNames
====
`;
  const cfg=['SPECIFICATION Spec','INVARIANT TypeOK','INVARIANT RecordJobParity','INVARIANT ExactlyHeldStock',
    'INVARIANT AckNeedsDecision','CHECK_DEADLOCK FALSE',''].join('\n');
  return {name,artifacts:{[name+'.tla']:text,[name+'.cfg']:cfg}};
}
export const deferredFormalArtifacts=plan=>Object.assign({},...plan.commands.filter(c=>c.defer).map(c=>deferredModel(c).artifacts));
