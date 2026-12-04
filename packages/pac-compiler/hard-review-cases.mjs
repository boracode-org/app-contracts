// Frozen before this run. Deliberately add loops, reversed order, and wrong-positive decoys.
export const hardCases=[
 {id:'incident_triage',initial:'new',states:['archived','mitigated','investigating','new'],terminal:['archived','mitigated'],events:['resolve','escalate','triage','dismiss'],
  transitions:[
   ['Investigating is reached from new on triage; do not escalate yet.',['new','triage','investigating']],
   ['It is not mitigated on escalate: while investigating, escalation sends it back to new for a different queue.',['investigating','escalate','new']],
   ['A new case may be archived directly; the event is dismiss, not resolve.',['new','dismiss','archived']],
   ['Resolve is the event that ends an investigation as mitigated.',['investigating','resolve','mitigated']],
  ]},
 {id:'permit_desk',initial:'submitted',states:['issued','withdrawn','awaiting_docs','submitted'],terminal:['issued','withdrawn'],events:['withdraw','issue','request_docs','resubmit'],
  transitions:[
   ['Awaiting_docs is the destination when the clerk requests documents from submitted. Event name: request_docs.',['submitted','request_docs','awaiting_docs']],
   ['After documents arrive, resubmit returns awaiting_docs to submitted.',['awaiting_docs','resubmit','submitted']],
   ['The permit may be withdrawn while awaiting_docs; withdraw lands in withdrawn, not submitted.',['awaiting_docs','withdraw','withdrawn']],
   ['Issue applies to submitted, not awaiting_docs, and ends in issued.',['submitted','issue','issued']],
  ]},
 {id:'reading_session',initial:'idle',states:['finished','paused','idle','reading'],terminal:['finished'],events:['begin','read','pause','resume','finish'],
  transitions:[
   ['Once begin fires, reading starts from idle. The event read is reserved and not part of this edge.',['idle','begin','reading']],
   ['When a reader takes a break, pause sends reading to paused.',['reading','pause','paused']],
   ['The next state is reading; resume takes paused back there.',['paused','resume','reading']],
   ['Finish ends the session from reading, not from paused.',['reading','finish','finished']],
  ]}
]
