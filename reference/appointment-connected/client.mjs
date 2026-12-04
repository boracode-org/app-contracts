import {createDaprOutbox} from './dapr-outbox.mjs'
import {enqueue,flush,readOutbox} from './outbox.mjs'
const $=id=>document.getElementById(id)
let snapshot,principal,actorRef,boundToken,pending,busy=false,queued=0,outboxReady=false
const dapr=document.documentElement.dataset.outbox==='dapr'
const outbox=dapr?createDaprOutbox():localStorage
const status=x=>{$('status').textContent=x}
const queue=()=>{$('queued').textContent=outboxReady?queued+' pending actions':(dapr?'Dapr outbox unavailable or initializing':'Outbox unavailable or initializing')}
async function refreshQueue(){
 const entries=await readOutbox(outbox)
 queued=entries.length;pending=entries[0];outboxReady=true
}
const slotLabel=slot=>({morning:'Morning',afternoon:'Afternoon',next_day:'Next day'})[slot]??slot
async function showAvailability(){
 const a=await api('/api/availability')
 $('availability').textContent=a.ok?a.slots.map(x=>slotLabel(x.slot)+': '+(x.available?'open':'taken')).join(' · '):'Availability unavailable'
}
const replayText={
 SLOT_TAKEN:'That slot was taken while you were offline.',
 STALE_REVISION:'The case changed since this action was queued.',
 OUTBOX_PRINCIPAL_MISMATCH:'Sign in as the scheduler who queued this action.',
 OUTBOX_UNBOUND:'This older entry has no saved owner and cannot be replayed automatically.',
}
const session={storage:sessionStorage,key:'pac.connected.browser.snapshot.v1'}
try{
 const cached=JSON.parse(session.storage.getItem(session.key)??'null')
 if(cached){snapshot=cached.snapshot;principal=cached.principal;actorRef=cached.actorRef;$('case').value=snapshot.caseId;$('auth').value=''}
}catch{/* Not connected */}
function paint(){
 $('send').disabled=busy||!outboxReady||!snapshot||!actorRef||($('auth').value!==''&&$('auth').value!==boundToken)||$('case').value!==snapshot.caseId
 $('read').disabled=busy
 $('retry').disabled=busy||!outboxReady
 $('current').textContent=snapshot?principal+' · '+snapshot.caseId+' · '+snapshot.state+' · r'+snapshot.revision+(snapshot.visit?' · '+snapshot.visit.slot:''):'Not connected'
 const cmd=actorRef&&pending?.actorRef===actorRef?pending?.command:null
 $('pending-detail').textContent=outboxReady&&pending?(cmd?'Next queued action: '+cmd.event+(cmd.payload?.slot?' · '+slotLabel(cmd.payload.slot):'')+' for '+cmd.caseId+'. Not confirmed.':'A pending action is tied to another sign-in or an older queue.'):''

 queue()
}
async function api(path,body){
 const t=$('auth').value
 if(!t)throw Error('Enter the fixture token')
 const r=await fetch(path,{headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 return r.json()
}
function remember(){
 session.storage.setItem(session.key,JSON.stringify({snapshot,principal,actorRef}))
}
function apply(x){
 if(x.caseId===$('case').value&&(!snapshot||snapshot.caseId!==x.caseId||x.revision>=snapshot.revision)){snapshot=x;remember()}
}
async function doOnce(fn){
 if(busy)return
 busy=true;paint()
 try{await fn()}catch(e){status(e.message)}finally{
  try{await refreshQueue()}catch(e){outboxReady=false;status(e.message)}
  busy=false;paint()
 }
}
$('case').onchange=paint
$('auth').oninput=paint
$('read').onclick=()=>doOnce(async()=>{
 const x=await api('/api/state?case='+encodeURIComponent($('case').value))
 if(!x.ok){status(x.code);return}
 snapshot=x;principal=x.role;actorRef=x.actorRef;boundToken=$('auth').value;remember();status('Connected.');await showAvailability()
})
$('send').onclick=()=>doOnce(async()=>{
 const event=$('operation').value
 const cmd={caseId:snapshot.caseId,expectedRevision:snapshot.revision,event,key:crypto.randomUUID(),payload:event==='schedule'?{service:'assessment',slot:$('slot').value}:null}
 if($('offline').checked){await enqueue(outbox,cmd,principal,actorRef);status('Queued, not confirmed.');return}
 let x
 try{x=await api('/api/commands',cmd)}catch{
  await enqueue(outbox,cmd,principal,actorRef);status('No acknowledgement. Queued the same command for safe retry.');return
 }
 if(x.ok){apply(x);status('Confirmed by server.');await showAvailability()}else status(x.code)
})
$('retry').onclick=()=>doOnce(async()=>{
 if($('offline').checked){status('Reconnect before retrying.');return}
 const selected=await api('/api/state?case='+encodeURIComponent($('case').value))
 if(!selected.ok){status(selected.code);return}
 snapshot=selected;principal=selected.role;actorRef=selected.actorRef;boundToken=$('auth').value;remember()
 const r=await flush(outbox,async cmd=>{
  const x=await api('/api/commands',cmd)
  if(x.ok&&x.key===cmd.key)apply(x)
  return x
 },principal,actorRef)
 status(r.code?'Replay paused: '+r.code+'. '+(replayText[r.code]??'')+' Pending commands were retained.':'Replayed '+r.sent+' actions.')
 if(r.code==='SLOT_TAKEN'||!r.code)await showAvailability()
})
paint()
void refreshQueue().then(paint,e=>{status(e.message);paint()})
