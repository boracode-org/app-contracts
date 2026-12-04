import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync} from 'node:fs'
import {enqueue,flush,readOutbox} from './outbox.mjs'
const fixture={intake:randomBytes(24).toString('hex'),scheduler:randomBytes(24).toString('hex')}
const entry=new URL('./serve.mjs',import.meta.url).pathname
async function launch(path){
 const proc=spawn(process.execPath,[entry,path],{env:{...process.env,PAC_FIXTURE_INTAKE:fixture.intake,PAC_FIXTURE_SCHEDULER:fixture.scheduler},stdio:['ignore','pipe','pipe']})
 let error='',buf='';proc.stderr.on('data',x=>error+=x)
 const url=await new Promise((ok,no)=>{
  const timer=setTimeout(()=>{proc.kill();no(Error('Server readiness timed out'))},12000)
  proc.once('exit',()=>{clearTimeout(timer);no(Error('Server exited: '+error.slice(-500)))})
  proc.stdout.on('data',chunk=>{buf+=chunk;if(buf.includes('\n')){clearTimeout(timer);ok(JSON.parse(buf.split('\n')[0]).url)}})
 })
 const stop=()=>new Promise(resolve=>{if(proc.exitCode!==null||proc.signalCode!==null)return resolve();proc.once('exit',resolve);proc.kill()})
 return {url,stop}
}
const make=(caseId,event,expectedRevision,payload=null,key=randomUUID())=>({caseId,event,expectedRevision,key,payload})
const call=async(url,role,cmd)=>{
 const r=await fetch(url+'/api/commands',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+fixture[role]},body:JSON.stringify(cmd)})
 return {status:r.status,body:await r.json()}
}
const snapshot=async(url,id,role='intake')=>(await fetch(url+'/api/state?case='+id,{headers:{Authorization:'Bearer '+fixture[role]}})).json()
test('two real server processes share the slot invariant; acknowledged results survive retry and restart',async t=>{
 const path=join(mkdtempSync(join(tmpdir(),'pac-appt-db-')),'state.sqlite')
 const a=await launch(path),b=await launch(path);t.after(a.stop);t.after(b.stop)
 assert.equal((await fetch(a.url+'/api/state?case=case_a')).status,401)
 assert.equal((await fetch(a.url+'/api/state?case=case_a',{headers:{Origin:'http://foreign.invalid',Authorization:'Bearer '+fixture.intake}})).status,403)
 const visit={slot:'morning',service:'assessment'}
 assert.equal((await call(a.url,'scheduler',make('case_a','schedule',0,visit))).body.code,'STATE_DENIED')
 for(const id of ['case_a','case_b']){
  assert.equal((await call(a.url,'intake',make(id,'begin',0))).body.state,'awaiting_consent')
  assert.equal((await call(b.url,'scheduler',make(id,'grant',1))).status,403)
  assert.equal((await call(b.url,'intake',make(id,'grant',1))).body.state,'ready')
  assert.equal((await call(a.url,'intake',make(id,'schedule',2,visit))).status,403)
 }
 const cmds=[make('case_a','schedule',2,visit),make('case_b','schedule',2,visit)]
 const results=await Promise.all([call(a.url,'scheduler',cmds[0]),call(b.url,'scheduler',cmds[1])])
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409])
 const i=results.findIndex(x=>x.status===200)
 assert.equal(results[1-i].body.code,'SLOT_TAKEN')
 const winner=cmds[i],loser=cmds[1-i]
 // The client sees an unrelated later status or loses the acknowledgement, then resends the same command.
 assert.deepEqual((await call(b.url,'scheduler',winner)).body,results[i].body)
 assert.equal((await call(a.url,'scheduler',{...winner,payload:{...visit,slot:'next_day'}})).body.code,'KEY_REUSE')
 assert.equal((await call(a.url,'scheduler',make(winner.caseId,'reschedule',2))).body.code,'STALE_REVISION')
 await a.stop();await b.stop()
 const fresh=await launch(path);t.after(fresh.stop)
 assert.equal((await snapshot(fresh.url,winner.caseId)).visit.slot,'morning')
 assert.deepEqual((await call(fresh.url,'scheduler',winner)).body,results[i].body)
 assert.equal((await call(fresh.url,'scheduler',make(winner.caseId,'reschedule',3))).body.visit,null)
 assert.equal((await call(fresh.url,'scheduler',loser)).body.state,'scheduled')
})
test('lost acknowledgement retries the same queued key; conflict retains intent without auto-rebase',async t=>{
 const path=join(mkdtempSync(join(tmpdir(),'pac-appt-outbox-')),'state.sqlite'),a=await launch(path);t.after(a.stop)
 const mem=new Map(),store={getItem:k=>mem.get(k),setItem:(k,v)=>mem.set(k,v)}
 const cmd=make('case_a','begin',0)
 await enqueue(store,cmd,'intake')
 const r=await flush(store,async c=>{assert.equal((await call(a.url,'intake',c)).status,200);throw Error('lost ack')},'intake')
 assert.equal(r.code,'OFFLINE');assert.equal((await readOutbox(store)).length,1)
 assert.equal((await flush(store,c=>call(a.url,'scheduler',c).then(r=>r.body),'scheduler')).code,'OUTBOX_ACTOR_MISMATCH')
 assert.equal((await flush(store,c=>call(a.url,'intake',c).then(r=>r.body),'intake')).sent,1)
 assert.equal((await snapshot(a.url,'case_a')).revision,1)
 await enqueue(store,make('case_a','grant',0),'intake')
 assert.equal((await flush(store,c=>call(a.url,'intake',c).then(r=>r.body),'intake')).code,'STALE_REVISION')
 assert.equal((await readOutbox(store)).length,1)
 assert.equal((await snapshot(a.url,'case_a')).state,'awaiting_consent')
})

test('real MCP stdio reads the same server state and exposes no writes',async t=>{
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js')
 const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js')
 const path=join(mkdtempSync(join(tmpdir(),'pac-appt-mcp-')),'state.sqlite'),a=await launch(path);t.after(a.stop)
 assert.equal((await call(a.url,'intake',make('case_a','begin',0))).body.ok,true)
 const mcp=new Client({name:'appointment-check',version:'0.1.0'})
 t.after(()=>mcp.close())
 await mcp.connect(new StdioClientTransport({command:process.execPath,args:[new URL('./mcp.mjs',import.meta.url).pathname],env:{...process.env,PAC_CONNECTED_URL:a.url,PAC_FIXTURE_TOKEN:fixture.scheduler}}))
 assert.deepEqual((await mcp.listTools()).tools.map(x=>x.name),['read_appointment'])
 const result=await mcp.callTool({name:'read_appointment',arguments:{caseId:'case_a'}})
 assert.deepEqual(JSON.parse(result.content[0].text),await snapshot(a.url,'case_a','scheduler'))
 assert.equal((await mcp.callTool({name:'schedule',arguments:{caseId:'case_a'}})).isError,true)
})

test('outbox fails closed when storage is corrupt or refuses a write',async()=>{
 const broken={async getItem(){return '[{"actorKind":"intake","command":null}]'}}
 let contacted=false
 await assert.rejects(flush(broken,async()=>{contacted=true},'intake'),/Invalid offline queue/)
 assert.equal(contacted,false)
 const unavailable={async getItem(){return null},async setItem(){throw Error('Dapr storage offline')}}
 await assert.rejects(enqueue(unavailable,make('case_a','grant',0),'intake'),/Dapr storage offline/)
})

test('same-role principals and legacy unbound commands fail before dispatch',async()=>{
 let state=null
 const storage={async getItem(){return state},async setItem(_k,v){state=v}}
 const cmd=make('case_a','schedule',2,{service:'assessment',slot:'morning'})
 const never=()=>{throw Error('dispatch must not run')}
 await enqueue(storage,cmd,'scheduler','scheduler-a')
 assert.equal((await flush(storage,never,'scheduler','scheduler-b')).code,'OUTBOX_PRINCIPAL_MISMATCH')
 assert.deepEqual((await readOutbox(storage))[0].command,cmd)
 const legacy={async getItem(){return JSON.stringify([{actorKind:'scheduler',command:cmd}])}}
 assert.equal((await flush(legacy,never,'scheduler','scheduler-a')).code,'OUTBOX_UNBOUND')
})
