import {createDaprOutbox} from './dapr-outbox.mjs'
import {enqueue,flush,readOutbox} from './outbox.mjs'
const $=id=>document.getElementById(id)
let snapshot,principal,busy=false,queued=0,outboxReady=false
const dapr=document.documentElement.dataset.outbox==='dapr'
const outbox=dapr?createDaprOutbox():localStorage
const status=x=>{$('status').textContent=x}
const queue=()=>{$('queued').textContent=outboxReady?queued+' pending actions':(dapr?'Dapr outbox unavailable or initializing':'Outbox unavailable or initializing')}
async function refreshQueue(){queued=(await readOutbox(outbox)).length;outboxReady=true}
const session={storage:sessionStorage,key:'pac.connected.browser.snapshot.v1'}
try{
 const cached=JSON.parse(session.storage.getItem(session.key)??'null')
 if(cached){snapshot=cached.snapshot;principal=cached.principal;$('case').value=snapshot.caseId;$('auth').value=''}
}catch{/* Not connected */}
function paint(){
 $('send').disabled=busy||!outboxReady||!snapshot||$('case').value!==snapshot.caseId
 $('read').disabled=busy
 $('retry').disabled=busy||!outboxReady
 $('current').textContent=snapshot?principal+' · '+snapshot.caseId+' · '+snapshot.state+' · r'+snapshot.revision+(snapshot.visit?' · '+snapshot.visit.slot:''):'Not connected'
 queue()
}
async function api(path,body){
 const t=$('auth').value
 if(!t)throw Error('Enter the fixture token')
 const r=await fetch(path,{headers:{Authorization:'Bearer '+t,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 return r.json()
}
function remember(){
 session.storage.setItem(session.key,JSON.stringify({snapshot,principal}))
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
$('read').onclick=()=>doOnce(async()=>{
 const x=await api('/api/state?case='+encodeURIComponent($('case').value))
 if(!x.ok){status(x.code);return}
 snapshot=x;principal=x.role;remember();status('Connected.')
})
$('send').onclick=()=>doOnce(async()=>{
 const event=$('operation').value
 const cmd={caseId:snapshot.caseId,expectedRevision:snapshot.revision,event,key:crypto.randomUUID(),payload:event==='schedule'?{service:'assessment',slot:$('slot').value}:null}
 if($('offline').checked){await enqueue(outbox,cmd,principal);status('Queued, not confirmed.');return}
 let x
 try{x=await api('/api/commands',cmd)}catch{
  await enqueue(outbox,cmd,principal);status('No acknowledgement. Queued the same command for safe retry.');return
 }
 if(x.ok){apply(x);status('Confirmed by server.')}else status(x.code)
})
$('retry').onclick=()=>doOnce(async()=>{
 if($('offline').checked){status('Reconnect before retrying.');return}
 const selected=await api('/api/state?case='+encodeURIComponent($('case').value))
 if(!selected.ok){status(selected.code);return}
 snapshot=selected;principal=selected.role;remember()
 const r=await flush(outbox,async cmd=>{
  const x=await api('/api/commands',cmd)
  if(x.ok&&x.key===cmd.key)apply(x)
  return x
 },principal)
 status(r.code?'Replay paused: '+r.code+'. Pending commands were retained.':'Replayed '+r.sent+' actions.')
})
paint()
void refreshQueue().then(paint,e=>{status(e.message);paint()})
