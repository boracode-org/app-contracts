import {startConnected} from './serve.mjs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
const {PAC_PLAYWRIGHT_MODULE, PAC_CHROMIUM, PAC_DAPR_BROWSER_ASSETS, PAC_CONNECTED_DB}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM||!PAC_DAPR_BROWSER_ASSETS||!PAC_CONNECTED_DB)throw Error('Set browser runner, executable, staged runtime assets and fresh fixture database path')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const intake=randomBytes(24).toString('hex'),scheduler=randomBytes(24).toString('hex')
const {server,url}=await startConnected({path:PAC_CONNECTED_DB,intakeToken:intake,schedulerToken:scheduler,daprAssets:PAC_DAPR_BROWSER_ASSETS})
let b
try{
 b=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8500})
 const ctx=await b.newContext({viewport:{width:375,height:760},serviceWorkers:'block'})
 const fetched=new Set(),blocked=[]
 await ctx.route('**/*',r=>{const u=r.request().url();if(u.startsWith(url+'/')){fetched.add(u.replace(url,''));return r.continue()}blocked.push(u);return r.abort()})
 const page=await ctx.newPage()
 page.on('pageerror',e=>console.error(e.message))
 page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
 await page.goto(url)
 const wait=(id,message)=>page.waitForFunction(([id,message])=>document.getElementById(id)?.textContent.includes(message),[id,message],{timeout:15000})
 const auth=t=>page.fill('#auth',t)
 const act=id=>page.click('#'+id,{timeout:3500})
 await wait('queued','0 pending actions')
 assert.equal(await page.locator('html').getAttribute('data-outbox'),'dapr')
 await auth(intake);await act('read');await wait('current','draft · r0')
 await act('send');await wait('current','awaiting_consent · r1')
 await page.selectOption('#operation','grant');await act('send');await wait('current','ready · r2')
 await auth(scheduler);await act('read');await wait('current','scheduler · case_a · ready · r2')
 await page.selectOption('#operation','schedule')
 await ctx.setOffline(true)
 await act('send');await wait('status','No acknowledgement');await wait('queued','1 pending')
 await wait('current','ready · r2')
 assert.equal(await page.evaluate(()=>localStorage.getItem('pac.connected.appointment.v1')),null)
 await ctx.setOffline(false)
 await page.reload();await wait('queued','1 pending');await wait('current','ready · r2')
 await auth(intake);await act('retry');await wait('status','OUTBOX_ACTOR_MISMATCH');await wait('queued','1 pending')
 await auth(scheduler);await act('retry');await wait('status','Replayed 1 actions');await wait('current','scheduled · r3');await wait('queued','0 pending')
 await act('retry');await wait('status','Replayed 0 actions');await wait('current','scheduled · r3')
 assert.equal(await page.evaluate(()=>localStorage.getItem('pac.connected.appointment.v1')),null)
 assert(fetched.has('/dapr-browser/fixed.wasm'))
 assert(fetched.has('/dapr-browser/sql/dist/wa-sqlite-async.wasm'))
 assert.deepEqual(blocked,[])
 console.log(JSON.stringify({chromium:b.version(),synthetic:true,daprWasm:true,waSqliteWasm:true,localStorageFallback:false,actualBrowserOffline:true,freshDocumentPending:true,wrongRoleRetained:true,exactlyOneServerConfirmation:true,secondReplayNoEffect:true,nonOriginRequests:0}))
}finally{await b?.close();server.close()}
