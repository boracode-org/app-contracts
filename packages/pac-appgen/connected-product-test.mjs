import assert from 'node:assert/strict'
import {readFile,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {once} from 'node:events'
const out=resolve(process.argv[2]??'dist/shop')
const plan=JSON.parse(await readFile(join(out,'app.generated.json'),'utf8'))
const work=await mkdtemp(join(tmpdir(),'pac-storefront-connected-'))
const tokens=Object.fromEntries(Object.keys(plan.roles).map(role=>[role,randomBytes(24).toString('hex')]))
const children=[], blocked=[]
let browser
async function start(){
 const c=spawn(process.execPath,[join(out,'server.mjs')],{env:{...process.env,PAC_APP_DB:join(work,'shop.sqlite'),PAC_APP_TOKENS:JSON.stringify(tokens)},stdio:['ignore','pipe','pipe']})
 children.push(c)
 let log='',errors=''
 c.stderr.on('data',d=>errors+=d)
 const value=await new Promise((yes,no)=>{
  const timer=setTimeout(()=>no(Error('Server start timed out: '+errors)),6000)
  c.once('exit',()=>{clearTimeout(timer);no(Error(errors))})
  c.stdout.on('data',d=>{log+=d;if(log.includes('\n')){clearTimeout(timer);yes(JSON.parse(log.split('\n')[0]))}})
 })
 assert.equal(value.tokens,undefined)
 return {url:'http://127.0.0.1:'+value.port,c}
}
const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM)throw Error('Supply Chromium runner')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
try{
 const first=await start()
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8000})
 const context=await browser.newContext({viewport:{width:390,height:844}})
 const allowed=new Set([first.url])
 await context.route('**/*',r=>{if([...allowed].some(base=>r.request().url().startsWith(base+'/')))return r.continue();blocked.push(r.request().url());return r.abort()})
 const page=await context.newPage(), b=name=>page.getByRole('button',{name,exact:true})
 const heading=name=>page.getByRole('heading',{name,exact:true}).waitFor({timeout:5000})
 await page.goto(first.url)
 await heading('Sign in to the demo store')
 await page.getByLabel('Shopper credential').fill(tokens.shopper);await b('Sign in').click();await heading('Pack light. Go far.')
 await b('Add The Wayfarer 28 to bag').click()
 await page.getByRole('button',{name:/^Bag/}).click();await heading('Shopping bag')
 assert.equal(await page.locator('.total strong').textContent(),'$89.00')
 await b('Continue to checkout').click();await heading('Checkout')
 const attempts=[];let committedBytes
 await page.route('**/api/checkout',async r=>{
  attempts.push(r.request().postDataJSON())
  if(attempts.length===1){const done=await r.fetch();assert.equal(done.status(),200);committedBytes=await done.text();return r.abort()}
  return r.continue()
 })
 await b('Place demo order').click()
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('No confirmation received'))
 await b('Place demo order').click();await heading('Order confirmed')
 assert.deepEqual(attempts[0],attempts[1])
 assert.equal(JSON.parse(committedBytes).state,'completed')
 assert.deepEqual(JSON.parse(committedBytes).events.map(x=>x.type),['basket_updated','checkout_requested','stock_reserved','payment_approved','order_packed','order_fulfilled'])
 assert.equal(await page.evaluate(()=>Object.keys(localStorage).length),0,'connected checkout state and auth are not stored in browser localStorage')
 const exited=once(first.c,'exit');first.c.kill('SIGTERM');await exited
 const second=await start();allowed.add(second.url)
 await page.goto(second.url);await page.getByLabel('Shopper credential').fill(tokens.shopper);await b('Sign in').click();await heading('Order confirmed')
 assert(await page.getByText('order fulfilled',{exact:true}).count())
 const replay=async(role,payload)=>fetch(second.url+'/api/checkout',{method:'POST',headers:{Authorization:'Bearer '+tokens[role],'Content-Type':'application/json'},body:JSON.stringify(payload)})
 assert.equal(await (await replay('shopper',attempts[0])).text(),committedBytes)
 assert.equal((await replay('payment_operator',attempts[0])).status,403)
 assert.equal((await replay('shopper',{...attempts[0],choice:'decline'})).status,409)
 assert.deepEqual(blocked,[])
 console.log(JSON.stringify({chromium:browser.version(),synthetic:true,connectedCustomerUi:true,serverSideRoles:true,checkoutDidNotExposeServiceCredentials:true,ackLostAfterCommit:true,requestRetriedIdentically:true,byteIdenticalReceiptAfterRestart:true,confirmedOrderSurvivedServerRestart:true,oneReservationEvent:true,onePaymentEvent:true,oneFulfillmentEvent:true,differentRoleDenied:true,keyReuseMismatchDenied:true,noBrowserLocalStorage:true,nonOriginRequests:0}))
}finally{await browser?.close();for(const p of children)if(p.exitCode===null&&p.signalCode===null)p.kill('SIGTERM')}
