import {startConnected} from './serve.mjs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
const {PAC_PLAYWRIGHT_MODULE, PAC_CHROMIUM, PAC_DAPR_BROWSER_ASSETS, PAC_CONNECTED_DB}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM||!PAC_DAPR_BROWSER_ASSETS||!PAC_CONNECTED_DB)throw Error('Set browser runner, executable, staged runtime assets and fresh fixture database path')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const token=()=>randomBytes(24).toString('hex')
const intake=token(),schedulerA=token(),schedulerB=token()
const {server,url}=await startConnected({path:PAC_CONNECTED_DB,intakeToken:intake,schedulerToken:schedulerA,alternateSchedulerToken:schedulerB,daprAssets:PAC_DAPR_BROWSER_ASSETS})
let browser
const blocked=[]
const realBytes=new Set()
const read=async (path,auth)=>(await fetch(url+path,{headers:{Authorization:'Bearer '+auth}})).json()
try{
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8500})
 const opened=await Promise.all(['case_a','case_b'].map(async id=>{
  const ctx=await browser.newContext({viewport:{width:375,height:760},serviceWorkers:'block'})
  const calls=[]
  await ctx.route('**/*',r=>{
   const req=r.request(),u=req.url()
   if(!u.startsWith(url+'/')){blocked.push(u);return r.abort()}
   if(u===url+'/api/commands'&&req.method()==='POST')calls.push(req.postDataJSON())
   if(u.includes('/dapr-browser/'))realBytes.add(u.slice(url.length))
   return r.continue()
  })
  const page=await ctx.newPage()
  const attempts=[]
  page.on('request',req=>{
   if(req.url()===url+'/api/commands'&&req.method()==='POST')attempts.push(req.postDataJSON())
  })
  await page.goto(url)
  const wait=(key,message)=>page.waitForFunction(([key,message])=>document.getElementById(key)?.textContent.includes(message),[key,message],{timeout:15000})
  const click=selector=>page.click('#'+selector,{timeout:7000})
  const auth=value=>page.fill('#auth',value)
  const connect=async value=>{await auth(value);await click('read');await wait('status','Connected.')}
  const operation=value=>page.selectOption('#operation',value)
  await wait('queued','0 pending actions')
  assert.equal(await page.locator('html').getAttribute('data-outbox'),'dapr')
  await page.selectOption('#case',id)
  await connect(intake);await wait('current',id+' · draft · r0')
  await click('send');await wait('current','awaiting_consent · r1')
  await operation('grant');await click('send');await wait('current','ready · r2')
  await connect(id==='case_a'?schedulerA:schedulerB);await wait('current','scheduler · '+id+' · ready · r2')
  await operation('schedule')
  return {ctx,page,calls,attempts,wait,click,auth,operation}
 }))
 const [a,b]=opened
 assert.deepEqual(a.calls.map(x=>x.caseId),['case_a','case_a'])
 assert.deepEqual(b.calls.map(x=>x.caseId),['case_b','case_b'])
 await a.ctx.setOffline(true)
 await a.click('send');await a.wait('status','No acknowledgement')
 await a.wait('pending-detail','schedule · Morning for case_a. Not confirmed.')
 const original=a.attempts.at(-1);assert.equal(original.event,'schedule')
 await b.wait('queued','0 pending actions')
 // Browser B can reach the authoritative server while browser A is offline.
 await b.click('send');await b.wait('current','case_b · scheduled · r3')
 await a.ctx.setOffline(false)
 await a.page.reload();await a.wait('queued','1 pending');await a.wait('current','case_a · ready · r2')
 assert.equal(await a.page.evaluate(()=>localStorage.getItem('pac.connected.appointment.v1')),null)
 const before=a.calls.length
 await a.auth(schedulerB);await a.click('retry');await a.wait('status','OUTBOX_PRINCIPAL_MISMATCH');await a.wait('queued','1 pending')
 assert.equal(a.calls.length,before,'a second scheduler must not dispatch someone else’s queued intent')
 await a.wait('pending-detail','another sign-in')
 await a.auth(schedulerA);await a.click('retry');await a.wait('status','SLOT_TAKEN')
 await a.wait('availability','Morning: taken');await a.wait('queued','1 pending');await a.wait('current','case_a · ready · r2')
 if(process.env.PAC_CONFLICT_SCREENSHOT)await a.page.screenshot({path:process.env.PAC_CONFLICT_SCREENSHOT,fullPage:true,mask:[a.page.locator('#auth')]})
 const conflicted=a.calls.at(-1)
 assert.equal(conflicted.payload.slot,'morning');assert.equal(conflicted.expectedRevision,2);assert.deepEqual(conflicted,original)
 const projecting=await read('/api/availability',schedulerA)
 assert(projecting.slots.some(x=>x.slot==='morning'&&x.available===false))
 assert(projecting.slots.every(x=>Object.keys(x).sort().join(',')==='available,slot'))
 assert.deepEqual(await read('/api/availability',token()),{ok:false,code:'AUTH_REQUIRED'})
 await b.operation('cancel');await b.click('send');await b.wait('current','case_b · cancelled · r4')
 assert.equal((await read('/api/state?case=case_a',schedulerA)).revision,2,'no automatic retry or local confirmation')
 await a.click('retry');await a.wait('status','Replayed 1 actions');await a.wait('current','case_a · scheduled · r3')
 await a.wait('queued','0 pending')
 assert.deepEqual(a.calls.at(-1),conflicted,'retry sends exact preserved bytes')
 await a.click('retry');await a.wait('status','Replayed 0 actions')
 assert.equal((await read('/api/state?case=case_a',schedulerA)).revision,3)
 assert(realBytes.has('/dapr-browser/fixed.wasm')&&realBytes.has('/dapr-browser/sql/dist/wa-sqlite-async.wasm'))
 assert.deepEqual(blocked,[])
 console.log(JSON.stringify({chromium:browser.version(),synthetic:true,contexts:2,serverAuthorities:1,daprWasm:true,waSqliteWasm:true,noLocalStorageFallback:true,secondClientDidNotSeeFirstOutbox:true,offlineCommandSurvivedReload:true,sameRoleWrongPrincipalDeniedBeforeDispatch:true,slotConflictRetainedOriginal:true,availabilityProjectionNoCaseDetails:true,authenticatedAvailability:true,afterReleaseNoAutoRetry:true,explicitRetryReusedExactCommand:true,secondReplayNoEffect:true,nonOriginRequests:0}))
}finally{await browser?.close();server.close()}
