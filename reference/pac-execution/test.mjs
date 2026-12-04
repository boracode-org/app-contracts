import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {memory,frontend,host} from './runtime.mjs'
import {sqlite} from './sqlite.mjs'
import {httpPort} from './ports.mjs'
import {serveFixture} from './fixture-http.mjs'
const session={subject:'agent-fixture',scope:'board'}
const allowed=()=>true
const command=(requestId,text='draft')=>({operation:'board.publish',requestId,input:{text}})
const conf=(options)=>({mode:'connected',authorityId:'one',session,allowed,device:memory(),...options})
test('agent manifest includes execution class and schemas, denies extra dispatch fields',async()=>{
 const client=frontend(conf({allowed:(_,p)=>p==='read'}))
 assert.deepEqual(client.manifest().operations.map(x=>x.name),['board.preview'])
 assert.equal(client.manifest().operations[0].result.properties.preview.type,'string')
 assert.equal((await client.invoke({operation:'board.preview',input:{text:' hi   agent '}})).result.preview,'hi agent')
 assert.equal((await client.invoke({...command('one'),delegateTo:'untrusted'})).state,'invalid')
 assert.equal((await client.invoke(command('one'))).state,'denied')
})
test('standalone: SQLite survives reopen and authority work stays scoped',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'pac-draft-')),'state.sqlite')
 let device=sqlite(file)
 let local=host({authorityId:'one',store:device,allowed})
 let client=frontend(conf({device,mode:'standalone',primary:local}))
 const draft={operation:'board.saveDraft',requestId:'draft-1',input:{text:'persist'}}
 assert.equal((await client.invoke(draft)).state,'local-saved')
 assert.equal((await client.invoke(command('pub-1'))).state,'confirmed')
 device.close();device=sqlite(file)
 local=host({authorityId:'one',store:device,allowed})
 client=frontend(conf({device,mode:'standalone',primary:local}))
 assert.equal((await client.invoke(draft)).state,'local-saved')
 assert.equal((await client.invoke(command('pub-1'))).state,'confirmed')
 assert.equal((await client.invoke(command('pub-1','changed'))).state,'conflict')
 assert.equal(Object.values((await device.read()).outbox).length,1)
 device.close()
})
test('real HTTP primary outage selects only a configured relay for the same authority',async(t)=>{
 const store=sqlite(':memory:'), h=host({authorityId:'one',store,allowed})
 const cfg={handler:h,session,token:'fixture-internal'}
 const first=await serveFixture({...cfg,down:()=>true}), next=await serveFixture(cfg)
 t.after(async()=>{await first.close();await next.close();store.close()})
 const port=(x,authorityId='one')=>httpPort({...cfg,...x,authorityId})
 const client=frontend(conf({primary:port(first),relay:port(next)}))
 assert.equal((await client.invoke(command('relay'))).state,'confirmed')
 assert.equal(Object.keys((await store.read()).outbox).length,1)
 const wrong=frontend(conf({primary:port(first),relay:port(next,'other')}))
 assert.equal((await wrong.invoke(command('unavailable'))).state,'queued')
 assert.equal(Object.keys((await store.read()).outbox).length,1)
})
test('commit then lost HTTP acknowledgment, two routes, exactly one outbox entry',async(t)=>{
 const store=sqlite(':memory:'), h=host({authorityId:'one',store,allowed})
 const cfg={handler:h,session,token:'fixture-internal'}, first=await serveFixture({...cfg,loseAck:x=>x.state==='confirmed'}), next=await serveFixture(cfg)
 t.after(async()=>{await first.close();await next.close();store.close()})
 const port=x=>httpPort({...cfg,...x,authorityId:'one'})
 const c=frontend(conf({primary:port(first),relay:port(next)}))
 assert.equal((await c.invoke(command('lost'))).state,'confirmed')
 assert.equal(Object.keys((await store.read()).items).length,1)
 assert.equal(Object.keys((await store.read()).outbox).length,1)
})
test('offline restart then revocation rejects queued command; no fallback on denial',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'pac-queue-')),'state.sqlite')
 let device=sqlite(file), store=memory(), pass=true, relayCalls=0
 const primary=host({authorityId:'one',store,allowed:()=>pass})
 const n=frontend(conf({device}))
 assert.equal((await n.invoke(command('offline'))).state,'queued')
 device.close();device=sqlite(file);pass=false
 const again=frontend(conf({device,primary,relay:{authorityId:'one',invoke(){relayCalls++}}}))
 assert.equal((await again.replay())[0].state,'denied')
 assert.equal(relayCalls,0)
 assert.deepEqual((await device.read()).queue,{})
 assert.deepEqual((await store.read()).outbox,{})
 device.close()
})
test('lost acknowledgment followed by revocation remains unresolved, not cleanly rejected',async()=>{
 const device=memory(), store=memory()
 let pass=true
 const h=host({authorityId:'one',store,allowed:()=>pass})
 const gone={authorityId:'one',async invoke(r){await h.invoke(r,session);throw Error('ack lost')}}
 assert.equal((await frontend(conf({device,primary:gone})).invoke(command('unknown'))).state,'uncertain')
 pass=false
 assert.equal((await frontend(conf({device,primary:h})).replay())[0].state,'unresolved')
 assert.equal(Object.keys((await device.read()).queue).length,1)
 assert.equal(Object.keys((await store.read()).outbox).length,1)
})
test('browser portal exports readiness only; raw state, secrets and cross-scope replay are unavailable',async()=>{
 const d=memory(), request={operation:'runtime.health',input:{}}
 assert.equal((await frontend(conf({device:d})).invoke(request)).state,'unavailable')
 const upstream={authorityId:'one',async invoke(){return {state:'completed',result:{ready:true},unsafeDebug:'not exported'}}}
 assert.deepEqual(await frontend(conf({device:d,hostPort:upstream})).invoke(request),{state:'completed',operation:'runtime.health',requestId:null,result:{ready:true}})
 assert.equal((await frontend(conf({device:d})).invoke({operation:'secrets.get',input:{}})).state,'invalid')
 assert.equal((await frontend(conf({device:d})).invoke(command('mine'))).state,'queued')
 const impersonator=frontend(conf({device:d,session:{subject:'other',scope:'other'}}))
 assert.deepEqual(await impersonator.replay(),[])
})
test('second unrelated contract: offline unit conversion, no board code or host required',async()=>{
 const scalar={type:'object',required:['amount'],additionalProperties:false,properties:{amount:{type:'string',maxLength:15}}}
 const contract={id:'pac.fixture-units/v1',operations:{'units.kmToM':{kind:'query',permission:'read',execution:'portable',input:scalar,result:scalar,description:'Convert a distance from kilometers to meters.'}},portable:{'units.kmToM':r=>/^\d{1,8}$/.test(r.input.amount)?{amount:String(Number(r.input.amount)*1000)}:null}}
 const client=frontend(conf({mode:'standalone',contract}))
 assert.deepEqual(client.manifest().operations.map(o=>o.name),['units.kmToM'])
 assert.deepEqual((await client.invoke({operation:'units.kmToM',input:{amount:'3'}})).result,{amount:'3000'})
 assert.equal((await client.invoke({operation:'units.kmToM',input:{amount:'three'}})).state,'unavailable')
 assert.equal((await client.invoke(command('board-free'))).state,'invalid')
})
test('same two-field authority command survives reordered direct and HTTP retries',async(t)=>{
 const st=sqlite(':memory:'), scalar={type:'string',minLength:1,maxLength:100}
 const contract={id:'fixture-tags-v1',operations:{'tags.add':{kind:'command',permission:'publish',execution:'authority',input:{type:'object',required:['title','label'],properties:{title:scalar,label:scalar}},result:{type:'object',required:['ok'],properties:{ok:{type:'boolean'}}}}},authority:{'tags.add':(r,s,k)=>{s.outbox[k]=r.input;return {ok:true}}}}
 const h=host({authorityId:'one',store:st,allowed,contract})
 const cfg={handler:h,session,token:'fixture-internal'}, srv=await serveFixture(cfg)
 t.after(async()=>{await srv.close();st.close()})
 const port=httpPort({...cfg,...srv,authorityId:'one'})
 const c=frontend(conf({contract,primary:port}))
 const orig={operation:'tags.add',requestId:'duo',input:{title:'a',label:'b'}}
 const first=await h.invoke(orig,session)
 assert.equal(first.state,'confirmed')
 const reordered={...orig,input:{label:'b',title:'a'}}
 assert.deepEqual(await h.invoke(reordered,session),first)
 assert.deepEqual(await c.invoke(reordered),first)
 assert.equal((await c.invoke({...reordered,input:{label:'different',title:'a'}})).state,'conflict')
 assert.equal(Object.keys((await st.read()).outbox).length,1)
 // A persisted v0.1.0 receipt has an unprefixed serialized fingerprint.
 const legacy={...orig,requestId:'old'}
 const previous={...first,requestId:'old'}
 await st.update(s=>{s.receipts[JSON.stringify([contract.id,session.scope,session.subject,'old'])]={sign:JSON.stringify([legacy.operation,legacy.input]),result:previous}})
 assert.deepEqual(await c.invoke({...reordered,requestId:'old'}),previous)
 assert.equal(Object.keys((await st.read()).outbox).length,1)
})
test('Unicode length and explicit nonblank policy are reflected in exported schema',async()=>{
 const c=frontend(conf({mode:'standalone'}))
 const schema=c.manifest().operations.find(o=>o.name==='board.preview').input.properties.text
 assert.equal(schema.pattern,'\\S')
 assert.equal(schema.maxLength,120)
 const req=text=>c.invoke({operation:'board.preview',input:{text}})
 assert.equal((await req('😀'.repeat(61))).state,'completed')
 assert.equal((await req('😀'.repeat(120))).state,'completed')
 assert.equal((await req('😀'.repeat(121))).state,'invalid')
 assert.equal((await req('\u00a0  ')).state,'invalid')
 assert.equal((await req('\ud800')).state,'invalid')
})
test('canonical vectors preserve arrays; sort numeric-looking object keys as strings',async()=>{
 const {canonicalJson}=await import('./canonical.mjs')
 assert.equal(canonicalJson({'2':'b','10':'a',items:[{b:1,a:2},'😀']}),'{"10":"a","2":"b","items":[{"a":2,"b":1},"😀"]}')
 assert.notEqual(canonicalJson({items:[1,2]}),canonicalJson({items:[2,1]}))
 assert.throws(()=>canonicalJson(Infinity))
 assert.throws(()=>canonicalJson('\ud800'))
})
