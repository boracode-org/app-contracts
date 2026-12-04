import {createServer} from 'node:http'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createStore,caseIDs} from './store.mjs'
function fixtureToken(s){return typeof s==='string'&&/^[a-f0-9]{48}$/.test(s)}
export async function startConnected({path,intakeToken,schedulerToken,alternateSchedulerToken,port=0,daprAssets,storeFactory=createStore}){
 if(!fixtureToken(intakeToken)||!fixtureToken(schedulerToken)||intakeToken===schedulerToken)throw Error('Supply two independent fixture tokens')
 if(alternateSchedulerToken!==undefined&&(!fixtureToken(alternateSchedulerToken)||[intakeToken,schedulerToken].includes(alternateSchedulerToken)))throw Error('Alternate scheduler must have an independent token')
 const store=await storeFactory(path)
 const actors=[
  {id:'fixture-intake',token:intakeToken,role:'intake',cases:['case_a','case_b']},
  {id:'fixture-scheduler',token:schedulerToken,role:'scheduler',cases:['case_a','case_b']},
 ]
 if(alternateSchedulerToken)actors.push({id:'fixture-scheduler-b',token:alternateSchedulerToken,role:'scheduler',cases:['case_a','case_b']})
 const files=new Map([['/',['index.html','text/html']],['/client.mjs',['client.mjs','text/javascript']],['/outbox.mjs',['outbox.mjs','text/javascript']],['/dapr-outbox.mjs',['dapr-outbox.mjs','text/javascript']]])
 const workerFiles=new Map([
  ['worker.mjs','text/javascript'],['sqlite-host.mjs','text/javascript'],['wasm_exec.js','text/javascript'],
  ['fixed.wasm','application/wasm'],['sql/dist/wa-sqlite-async.wasm','application/wasm'],
  ...['sql/dist/wa-sqlite-async.mjs','sql/src/sqlite-api.js','sql/src/sqlite-constants.js','sql/src/VFS.js','sql/src/examples/IDBBatchAtomicVFS.js','sql/src/examples/WebLocks.js','sql/src/examples/IDBContext.js','sql/src/examples/tag.js'].map(x=>[x,'text/javascript'])
 ])
 const server=createServer(async(req,res)=>{
  const json=(status,v)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v))
  try{
   const host='127.0.0.1:'+server.address().port,origin='http://'+host
   if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin)return json(403,{ok:false,code:'ORIGIN_DENIED'})
   const u=new URL(req.url,origin)
   const asset=u.pathname.slice('/dapr-browser/'.length)
   if(req.method==='GET'&&daprAssets&&u.pathname.startsWith('/dapr-browser/')&&workerFiles.has(asset)){
    const data=readFileSync(resolve(daprAssets,asset))
    return res.writeHead(200,{'Content-Type':workerFiles.get(asset),'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).end(data)
   }
   if(req.method==='GET'&&files.has(u.pathname)){
    const [name,type]=files.get(u.pathname)
    const source=readFileSync(new URL('./'+name,import.meta.url),'utf8')
    const html=name==='index.html'&&daprAssets?source.replace('<html lang="en">','<html lang="en" data-outbox="dapr">'):source
    return res.writeHead(200,{'Content-Type':type,'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",'Cache-Control':'no-store'}).end(html)
   }
   const bearer=(req.headers.authorization??'').match(/^Bearer ([a-f0-9]{48})$/)?.[1]
   const actor=bearer?actors.find(x=>timingSafeEqual(Buffer.from(x.token),Buffer.from(bearer))):null
   if(!actor)return json(401,{ok:false,code:'AUTH_REQUIRED'})
   if(req.method==='GET'&&u.pathname==='/api/state'){
    const id=u.searchParams.get('case')
    if(!caseIDs.includes(id)||!actor.cases.includes(id))return json(404,{ok:false,code:'CASE_NOT_FOUND'})
    return json(200,{ok:true,role:actor.role,actorRef:actor.id,...await store.snapshot(id)})
   }
   if(req.method==='GET'&&u.pathname==='/api/availability')return json(200,{ok:true,slots:await store.availability()})
   if(req.method==='GET'&&u.pathname==='/api/changes'&&store.changes){
    const id=u.searchParams.get('case'),after=u.searchParams.get('after')??'0'
    if(!caseIDs.includes(id)||!actor.cases.includes(id))return json(404,{ok:false,code:'CASE_NOT_FOUND'})
    if(!/^\d{1,10}$/.test(after)||Number(after)>2147483647)return json(400,{ok:false,code:'BAD_CURSOR'})
    const changes=await store.changes(id,Number(after))
    return json(200,{ok:true,caseId:id,after:Number(after),next:changes.at(-1)?.revision??Number(after),changes})
   }
   if(req.method==='POST'&&u.pathname==='/api/commands'){
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
    let n=0;const chunks=[]
    for await(const chunk of req){n+=chunk.length;if(n>4096)return json(413,{ok:false,code:'COMMAND_TOO_LARGE'});chunks.push(chunk)}
    let request;try{request=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return json(400,{ok:false,code:'BAD_JSON'})}
    const r=await store.transact(actor,request)
    return json(r.status,r.body)
   }
   return json(404,{ok:false,code:'NOT_FOUND'})
  }catch{return json(500,{ok:false,code:'RUNTIME_ERROR'})}
 })
 server.once('close',()=>{void store.close()})
 return new Promise((yes,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',()=>yes({server,url:'http://127.0.0.1:'+server.address().port}))})
}
if(process.argv[1]&&import.meta.url===new URL('file:'+process.argv[1]).href){
 const path=process.argv[2]
 if(!path)throw Error('Usage: node serve.mjs NEW_OR_EXISTING_FIXTURE.sqlite [port]')
 if(!process.env.PAC_FIXTURE_INTAKE||!process.env.PAC_FIXTURE_SCHEDULER){
  const intakeToken=randomBytes(24).toString('hex'),schedulerToken=randomBytes(24).toString('hex')
  const r=await startConnected({path,intakeToken,schedulerToken,port:Number(process.argv[3]??0),daprAssets:process.env.PAC_DAPR_BROWSER_ASSETS})
  console.log(JSON.stringify({url:r.url,intakeToken,schedulerToken,scope:'synthetic loopback fixture only'}))
 }else {
  const r=await startConnected({path,intakeToken:process.env.PAC_FIXTURE_INTAKE,schedulerToken:process.env.PAC_FIXTURE_SCHEDULER,port:Number(process.argv[3]??0),daprAssets:process.env.PAC_DAPR_BROWSER_ASSETS})
  console.log(JSON.stringify({url:r.url}))
 }
}
