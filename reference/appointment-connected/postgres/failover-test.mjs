import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer,request} from 'node:http'
import {randomBytes} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import pg from 'pg'
const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM,PAC_DAPR_BROWSER_ASSETS}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM||!PAC_DAPR_BROWSER_ASSETS)throw Error('Supply the existing browser runtime and runner')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const token=()=>randomBytes(24).toString('hex')
const intake=token(),scheduler=token()
const children=[]
const blocked=[]
let browser,gateway,dba,active,armed=false,fault,receiptBytes
const make=async()=>{
 const p=spawn(process.execPath,[new URL('./server.mjs',import.meta.url).pathname],{
  env:{...process.env,PAC_FIXTURE_INTAKE:intake,PAC_FIXTURE_SCHEDULER:scheduler},stdio:['ignore','pipe','pipe']
 })
 children.push(p)
 let logs='',out=''
 p.stderr.on('data',v=>{logs+=v})
 return new Promise((yes,no)=>{
  const timer=setTimeout(()=>no(Error('Timed out starting API: '+logs.slice(-1200))),7000)
  p.once('exit',()=>{clearTimeout(timer);no(Error('API exited during start: '+logs.slice(-1200)))})
  p.stdout.on('data',c=>{out+=c;if(out.includes('\n')){clearTimeout(timer);try{yes({p,...JSON.parse(out.split('\n')[0])})}catch(e){no(e)}}})
 })
}
try {
 dba=new pg.Client({host:process.env.PAC_PG_HOST,port:Number(process.env.PAC_PG_PORT),database:'postgres',user:'pac',password:process.env.PAC_PG_PASSWORD})
 await dba.connect()
 assert.equal((await dba.query('SHOW fsync')).rows[0].fsync,'on')
 assert.equal((await dba.query('SHOW synchronous_commit')).rows[0].synchronous_commit,'on')
 const [first,second]=await Promise.all([make(),make()])
 assert.notEqual(first.pid,second.pid);active=first
 gateway=createServer((incoming,out)=>{
  const target=active
  const hostname='127.0.0.1:'+gateway.address().port
  if(incoming.headers.host!==hostname||(incoming.headers.origin&&incoming.headers.origin!=='http://'+hostname)||!incoming.url.startsWith('/')||incoming.url.startsWith('//'))return out.writeHead(403).end()
  const headers={...incoming.headers,host:new URL(target.url).host,...(incoming.headers.origin?{origin:target.url}:{})}
  const upstream=request(new URL(incoming.url,target.url),{method:incoming.method,headers},async original=>{
   if(armed&&target===first&&incoming.method==='POST'&&incoming.url==='/api/commands'&&original.statusCode===200){
    armed=false;active=second
    // 200 is emitted only after SQL COMMIT; suppress all response bytes.
    const chunks=[]
    for await(const chunk of original)chunks.push(chunk)
    receiptBytes=Buffer.concat(chunks).toString('utf8')
    const exit=once(first.p,'exit');first.p.kill('SIGKILL')
    const [code,signal]=await exit
    fault={backendExited:code===null&&signal==='SIGKILL',responseDropped:true}
    // One byte is not a usable receipt. This avoids transport-level automatic replay.
    out.writeHead(200,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(receiptBytes)})
    out.write('{',()=>setTimeout(()=>out.destroy(),20))
    return
   }
   out.writeHead(original.statusCode,original.headers);original.pipe(out)
  })
  upstream.on('error',()=>out.destroy())
  incoming.pipe(upstream)
 })
 await new Promise((yes,no)=>{gateway.once('error',no);gateway.listen(0,'127.0.0.1',yes)})
 const base='http://127.0.0.1:'+gateway.address().port
 const send=(url,path,auth,body)=>fetch(url+path,{headers:{Authorization:'Bearer '+auth,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 const read=(url,path,auth)=>send(url,path,auth).then(r=>r.json())
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:9000})
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:375,height:760}})
 const seen=new Set()
 await ctx.route('**/*',r=>{const u=r.request().url();if(u.startsWith(base+'/')){seen.add(u.slice(base.length));return r.continue()}blocked.push(u);return r.abort()})
 const page=await ctx.newPage()
 const proposals=[]
 page.on('request',r=>{if(r.url()===base+'/api/commands'&&r.method()==='POST')proposals.push(r.postDataJSON())})
 await page.goto(base)
 const wait=async(id,value)=>{
  try{await page.waitForFunction(([id,value])=>document.getElementById(id)?.textContent.includes(value),[id,value],{timeout:12000})}
  catch(e){throw Error(JSON.stringify({expect:id+': '+value,status:await page.locator('#status').textContent(),queued:await page.locator('#queued').textContent(),current:await page.locator('#current').textContent(),fault,active:active===first?'first':'second'}),{cause:e})}
 }
 const click=id=>page.click('#'+id,{timeout:7500})
 const auth=t=>page.fill('#auth',t)
 await wait('queued','0 pending actions')
 assert.equal(await page.locator('html').getAttribute('data-outbox'),'dapr')
 await auth(intake);await click('read');await wait('current','draft · r0')
 await click('send');await wait('current','awaiting_consent · r1')
 await page.selectOption('#operation','grant');await click('send');await wait('current','ready · r2')
 await auth(scheduler);await click('read');await wait('current','scheduler · case_a · ready · r2')
 await page.selectOption('#operation','schedule')
 armed=true
 await click('send');await wait('queued','1 pending actions');await wait('status','No acknowledgement')
 await wait('current','ready · r2')
 assert.deepEqual(fault,{backendExited:true,responseDropped:true})
 const submitted=proposals.at(-1)
 assert.equal(submitted.event,'schedule')
 assert.equal((await read(second.url,'/api/state?case=case_a',scheduler)).revision,3)
 const before=await read(second.url,'/api/changes?case=case_a&after=0',scheduler)
 assert.deepEqual(before.changes.map(x=>x.revision),[1,2,3])
 await page.reload();await wait('queued','1 pending actions')
 assert.equal(await page.evaluate(()=>localStorage.getItem('pac.connected.appointment.v1')),null)
 await auth(scheduler);await click('retry');await wait('status','Replayed 1 actions');await wait('queued','0 pending actions')
 await wait('current','scheduled · r3')
 assert.deepEqual(proposals.at(-1),submitted)
 assert.equal(await (await send(second.url,'/api/commands',scheduler,submitted)).text(),receiptBytes)
 await click('retry');await wait('status','Replayed 0 actions')
 const reread=await read(second.url,'/api/changes?case=case_a&after=2',scheduler)
 assert.deepEqual(reread.changes.map(x=>x.revision),[3]);assert.equal(reread.next,3)
 assert.deepEqual((await read(second.url,'/api/changes?case=case_a&after=3',scheduler)).changes,[])
 assert.equal((await send(second.url,'/api/changes?case=case_a&after=-1',scheduler)).status,400)
 assert.equal((await send(second.url,'/api/changes?case=case_a&after=0',token())).status,401)
 assert.equal((await dba.query("SELECT count(*)::int AS n FROM pac_receipts WHERE cmd_key=$1",[submitted.key])).rows[0].n,1)
 assert.equal((await dba.query("SELECT count(*)::int AS n FROM pac_reservations WHERE case_id='case_a'")).rows[0].n,1)
 assert.equal((await send(second.url,'/api/commands',scheduler,{...submitted,payload:{...submitted.payload,slot:'next_day'}})).status,409)
 assert(seen.has('/dapr-browser/fixed.wasm')&&seen.has('/dapr-browser/sql/dist/wa-sqlite-async.wasm'))
 assert.deepEqual(blocked,[])
 console.log(JSON.stringify({synthetic:true,chromium:browser.version(),postgres:(await dba.query('SHOW server_version')).rows[0].server_version,processes:2,gatewayOriginStable:true,backendKilledAfterCommit:true,browserReceivedNoAck:true,postgresFsync:true,synchronousCommit:true,daprWasm:true,waSqliteWasm:true,outboxSurvivedReload:true,retriedIdenticalCommand:true,byteIdenticalReceipt:true,oneReservation:true,oneReceipt:true,durableChangeCursorRevisions:[1,2,3],duplicateChangeEvents:0,changedKeyPayloadRejected:true,unauthorizedFeedReaderRejected:true,nonOriginBrowserRequests:0}))
}finally{
 await browser?.close()
 gateway?.close()
 await dba?.end()
 for(const p of children)if(p.exitCode===null&&p.signalCode===null)p.kill('SIGTERM')
}
