// Finite committed-state abstraction for one competition window and two keys.
// It does not model SQLite, authentication code, operand/guard values, or refine either.
export function atomicModel(command,{partialFault=false}={}) {
  if(!command.atomic||!/^[a-z][a-z0-9_]{0,31}$/.test(command.name)||
    !Array.isArray(command.records)||command.records.length<2||command.records.length>6||
    command.records.some(x=>!/^[a-z][a-z0-9_]{0,31}$/.test(x.alias)))
    throw Error('Invalid formal participant set');
  const name='PacAtomic_'+command.name;
  const names=command.records.map(r=>JSON.stringify(r.alias)).join(', ');
  const text=[
    '---- MODULE '+name+' ----',
    'EXTENDS Naturals, FiniteSets',
    'Participants == {'+names+'}',
    'Keys == {"request_a", "request_b"}',
    'VARIABLES rev, receipts, ack, allowed, guardOK',
    'vars == <<rev, receipts, ack, allowed, guardOK>>',
    'Init == /\\ rev = [r \\in Participants |-> 0]',
    '        /\\ receipts = {} /\\ ack = FALSE /\\ allowed = TRUE /\\ guardOK = TRUE',
    'Commit(k) == /\\ allowed /\\ guardOK /\\ receipts = {}',
    '             /\\ (\\A r \\in Participants: rev[r] = 0)',
    '             /\\ rev\\\' = [r \\in Participants |-> 1]',
    '             /\\ receipts\\\' = {k} /\\ ack\\\' = FALSE',
    '             /\\ UNCHANGED <<allowed, guardOK>>',
    'Replay(k) == /\\ allowed /\\ k \\in receipts /\\ ack\\\' = TRUE',
    '             /\\ UNCHANGED <<rev, receipts, allowed, guardOK>>',
    'LoseAck == /\\ ack\\\' = FALSE /\\ UNCHANGED <<rev, receipts, allowed, guardOK>>',
    'ChangeGate == /\\ allowed\\\' \\in BOOLEAN /\\ guardOK\\\' \\in BOOLEAN',
    '              /\\ UNCHANGED <<rev, receipts, ack>>',
    'Rollback == UNCHANGED vars',
    ...(partialFault?[
      'First == CHOOSE r \\in Participants: TRUE',
      'PartialWrite == /\\ allowed /\\ guardOK /\\ receipts = {}',
      '                /\\ rev\\\' = [rev EXCEPT ![First] = 1]',
      '                /\\ UNCHANGED <<receipts, ack, allowed, guardOK>>',
    ]:[]),
    'Next == (\\E k \\in Keys: Commit(k) \\/ Replay(k)) \\/ LoseAck \\/ ChangeGate \\/ Rollback'+(partialFault?' \\/ PartialWrite':''),
    'Spec == Init /\\ [][Next]_vars',
    'TypeOK == /\\ rev \\in [Participants -> {0, 1}] /\\ receipts \\subseteq Keys',
    '          /\\ ack \\in BOOLEAN /\\ allowed \\in BOOLEAN /\\ guardOK \\in BOOLEAN',
    'AllWritten == \\A r \\in Participants: rev[r] = 1',
    'AtomicRows == AllWritten \\/ (\\A r \\in Participants: rev[r] = 0)',
    'ReceiptParity == Cardinality(receipts) = (IF AllWritten THEN 1 ELSE 0)',
    'AckNeedsReceipt == ack => receipts # {}',
    '====',''
  ].join('\n').replaceAll("\\'", "'");
  const cfg=['SPECIFICATION Spec','INVARIANT TypeOK','INVARIANT AtomicRows',
    'INVARIANT ReceiptParity','INVARIANT AckNeedsReceipt','CHECK_DEADLOCK FALSE',''].join('\n');
  return {name,artifacts:{[name+'.tla']:text,[name+'.cfg']:cfg}};
}
export function atomicFormalArtifacts(plan){
  return Object.assign({},...plan.commands.filter(c=>c.atomic).map(command=>atomicModel(command).artifacts));
}
