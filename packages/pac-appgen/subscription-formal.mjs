// Bounded transition/receipt/projection model. This models the declared shape,
// not a proven refinement of SQLite, the browser, identity, or Dapr.
export function projectionModel(command,{fault='none'}={}) {
  if(!command.lifecycle||!['none','ineligible','partial','trust_hint','stale_hint','leak'].includes(fault)||
    !/^[a-z][a-z0-9_]{0,31}$/.test(command.name))throw Error('Invalid lifecycle model input');
  const name='PacLive_'+command.name;
  const plus={
    none:'',
    ineligible:'Bad == /\\ phase = 0 /\\ phase\\x27 = 2 /\\ receipt\\x27 = TRUE\\n       /\\ UNCHANGED <<ownerView, otherView, allowed, connected>>',
    partial:'Bad == /\\ phase = 1 /\\ phase\\x27 = 2 /\\ UNCHANGED <<receipt, ownerView, otherView, allowed, connected>>',
    trust_hint:'Bad == /\\ allowed /\\ connected /\\ ownerView\\x27 \\in 0..2\\n       /\\ UNCHANGED <<phase, receipt, otherView, allowed, connected>>',
    stale_hint:'Bad == /\\ allowed /\\ connected /\\ ownerView > 0 /\\ ownerView\\x27 = 0\\n       /\\ UNCHANGED <<phase, receipt, otherView, allowed, connected>>',
    leak:'Bad == /\\ phase > 0 /\\ otherView\\x27 = phase\\n       /\\ UNCHANGED <<phase, receipt, ownerView, allowed, connected>>'
  }[fault].replaceAll("\\x27","'").replaceAll("\\n","\n").replaceAll("\\\\","\\");
  const model=String.raw`---- MODULE ${name} ----
EXTENDS Integers
\* 0=waiting, 1=${command.lifecycle.from}, 2=${command.lifecycle.to}, 3=declined.
VARIABLES phase, receipt, wasEligible, highest, ownerView, otherView, allowed, connected
vars == <<phase, receipt, wasEligible, highest, ownerView, otherView, allowed, connected>>
Init == /\ phase = 0 /\ receipt = FALSE /\ wasEligible = FALSE
        /\ highest = -1 /\ ownerView = -1 /\ otherView = -1 /\ allowed = TRUE /\ connected = TRUE
Decision == /\ phase = 0 /\ phase' \in {1,3} /\ wasEligible' = (phase' = 1)
            /\ UNCHANGED <<receipt, highest, ownerView, otherView, allowed, connected>>
Commit == /\ phase = 1 /\ phase' = 2 /\ receipt' = TRUE
          /\ UNCHANGED <<wasEligible, highest, ownerView, otherView, allowed, connected>>
Replay == /\ receipt /\ UNCHANGED vars
Disconnect == /\ connected' \in BOOLEAN
              /\ UNCHANGED <<phase, receipt, wasEligible, highest, ownerView, otherView, allowed>>
Revoke == /\ allowed /\ allowed' = FALSE /\ ownerView' = -1
          /\ UNCHANGED <<phase, receipt, wasEligible, highest, otherView, connected>>
Deliver(hint) == /\ hint \in 0..3 /\ allowed /\ connected
                 /\ ownerView' = phase /\ highest' = phase
                 /\ UNCHANGED <<phase, receipt, wasEligible, otherView, allowed, connected>>
${plus}
Next == Decision \/ Commit \/ Replay \/ Disconnect \/ Revoke \/
         (\E hint \in 0..3: Deliver(hint))${plus?' \\/ (Bad /\\ UNCHANGED <<wasEligible, highest>>)':''}
Spec == Init /\ [][Next]_vars
TypeOK == /\ phase \in 0..3 /\ wasEligible \in BOOLEAN /\ receipt \in BOOLEAN /\ allowed \in BOOLEAN
          /\ highest \in {-1,0,1,2,3} /\ ownerView \in {-1,0,1,2,3} /\ otherView \in {-1,0,1,2,3} /\ connected \in BOOLEAN
ReceiptParity == receipt <=> phase = 2
EligibleOnly == phase = 2 => wasEligible
ProjectionNotFuture == ownerView <= phase
ProjectionMonotone == ownerView = -1 \/ ownerView >= highest
ForeignOwnerDenied == otherView = -1
RevokedClearsProjection == ~allowed => ownerView = -1
====
`;
  const cfg=['SPECIFICATION Spec','INVARIANT TypeOK','INVARIANT ReceiptParity','INVARIANT EligibleOnly',
    'INVARIANT ProjectionNotFuture','INVARIANT ProjectionMonotone','INVARIANT ForeignOwnerDenied','INVARIANT RevokedClearsProjection','CHECK_DEADLOCK FALSE',''].join('\n');
  return {name,files:{[name+'.tla']:model,[name+'.cfg']:cfg}};
}
export const subscriptionFormalArtifacts=plan=>Object.assign({},...plan.commands.filter(c=>c.lifecycle).map(c=>projectionModel(c).files));
