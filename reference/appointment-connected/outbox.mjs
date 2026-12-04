const queueKey='pac.connected.appointment.v1'
export async function readOutbox(storage){
 const data=JSON.parse(await storage.getItem(queueKey)??'[]')
 if(!Array.isArray(data)||data.length>16||data.some(x=>!x||!['intake','scheduler'].includes(x.actorKind)||
   !x.command||typeof x.command.key!=='string'||!x.command.key||typeof x.command.caseId!=='string'||
   !Number.isSafeInteger(x.command.expectedRevision)||x.command.expectedRevision<0||
   typeof x.command.event!=='string'||!x.command.event))throw Error('Invalid offline queue')
 return data
}
export async function enqueue(storage,command,actorKind){
 const data=await readOutbox(storage)
 if(data.length===16)throw Error('Offline queue full')
 if(data.some(entry=>entry.command.key===command.key))throw Error('Offline key already in queue')
 await storage.setItem(queueKey,JSON.stringify([...data,{actorKind,command}]))
}
export async function flush(storage,transport,actorKind){
 let sent=0
 // Leave blocked head entries in place; no automatic rebase or overwrite.
 while(true){
  const entries=await readOutbox(storage)
  const entry=entries[0]
  if(!entry)return {sent,remaining:0}
  if(entry.actorKind!==actorKind)return {sent,remaining:entries.length,code:'OUTBOX_ACTOR_MISMATCH'}
  let r
  try{r=await transport(entry.command)}catch{return {sent,remaining:entries.length,code:'OFFLINE'}}
  if(!r.ok)return {sent,remaining:entries.length,code:r.code}
  if(r.key!==entry.command.key)return {sent,remaining:entries.length,code:'RECEIPT_MISMATCH'}
  const now=await readOutbox(storage)
  if(now[0]?.command.key!==entry.command.key)return {sent,remaining:now.length,code:'QUEUE_CHANGED'}
  await storage.setItem(queueKey,JSON.stringify(now.slice(1)))
  sent++
 }
}
