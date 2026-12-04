import assert from 'node:assert/strict'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyOrderEffects} from './policy.mjs'
import {validateOperations} from './product-contract.mjs'
const out=resolve(process.argv[2]??'dist/shop'), plan=JSON.parse(await readFile(join(out,'app.generated.json'),'utf8'))
const product=JSON.parse(await readFile(join(out,'product.generated.json'),'utf8'))
const mutation=structuredClone(product.operations)
mutation.actions.accept_return.scope='owner'
assert.throws(()=>validateOperations(plan,product.product,mutation),/invalid order boundary/)
const policy=JSON.parse(await readFile(new URL('../../examples/commerce-checkout/release-policy.json',import.meta.url),'utf8'))
const roleMutation=structuredClone(product.operations)
roleMutation.actions.accept_return.role='stock_operator'
assert(validateOperations(plan,product.product,roleMutation).plan,'mutation is structurally valid')
assert.equal(verifyOrderEffects(roleMutation,policy.orderEffects)[0].code,'ORDER_EFFECT_POLICY_MISMATCH')
const working=await mkdtemp(join(tmpdir(),'pac-retail-proof-'))
const fixture='last_unit_race'
const fixtures=JSON.parse(await readFile(join(out,'fixtures.generated.json'),'utf8'))
assert.equal(fixtures[fixture].classification,'synthetic_only')
const people=fixtures[fixture].principals
const [a,b,stock,staff,returns]=['customer_a','customer_b','stock_staff','order_staff','returns_staff'].map(id=>people.find(x=>x.id===id))
for(const p of people)p.token=randomBytes(24).toString('hex')
const processes=[]
async function boot(){
 const p=spawn(process.execPath,[join(out,'server.mjs')],{stdio:['ignore','pipe','pipe'],env:{...process.env,PAC_RETAIL_DB:join(working,'operations.sqlite'),PAC_RETAIL_PRINCIPALS:JSON.stringify(people),PAC_RETAIL_FIXTURE:fixture}})
 processes.push(p)
 let s='',e=''
 p.stderr.on('data',v=>e+=v)
 const r=await new Promise((yes,no)=>{
  const t=setTimeout(()=>no(Error('Startup timed out: '+e)),6000)
  p.once('exit',()=>{clearTimeout(t);no(Error(e))})
  p.stdout.on('data',v=>{s+=v;if(s.includes('\n')){clearTimeout(t);yes(JSON.parse(s.split('\n')[0]))}})
 })
 assert.equal(r.tokens,undefined)
 return {url:'http://127.0.0.1:'+r.port,p}
}
const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM,PAC_STAFF_SCREENSHOT}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM)throw Error('Chromium runner required')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const call=async(server,actor,path,body)=>{
 const r=await fetch(server.url+path,{headers:{Authorization:'Bearer '+actor.token,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 return {status:r.status,body:await r.json()}
}
const action=(s,who,name,key,revision)=>call(s,who,'/api/actions/'+name,{key,revision,input:{}})
const buy=(s,who,key,revision)=>call(s,who,'/api/checkout',{key,revision,choice:'approve'})
const orderAction=(s,who,id,name,key,revision)=>call(s,who,'/api/orders/'+id+'/actions/'+name,{key,revision})
let browser
try{
 const [west,east]=await Promise.all([boot(),boot()])
 assert.equal((await call(west,a,'/api/state')).body.fields.stock,1)
 assert.equal((await call(west,a,'/api/state')).body.fields.quantity,0)
 assert.equal((await call(east,b,'/api/state')).body.fields.quantity,0)
 assert.deepEqual((await call(west,a,'/api/orders')).body.orders,[])
 const [cartA,cartB]=await Promise.all([
  action(west,a,'add','contest_cart_a',0),
  action(east,b,'add','contest_cart_b',(await call(east,b,'/api/state')).body.revision)
 ])
 assert.equal(cartA.status,200);assert.equal(cartB.status,200)
 const [resultA,resultB]=await Promise.all([buy(west,a,'contest_buy_a',cartA.body.revision),buy(east,b,'contest_buy_b',cartB.body.revision)])
 const winner=resultA.body.order?a:b, loser=winner===a?b:a, winnerResult=winner===a?resultA:resultB, loserResult=winner===a?resultB:resultA
 const winnerCart=winner===a?cartA:cartB,winnerKey=winner===a?'contest_buy_a':'contest_buy_b'
 const id=winnerResult.body.order.id
 assert.equal(loserResult.body.state,'stock_short')
 assert.equal((await call(east,winner,'/api/state')).body.fields.stock,0)
 assert.deepEqual(await buy(east,winner,winnerKey,winnerCart.body.revision),winnerResult)
 const invisible=(await call(east,loser,'/api/orders')).body.orders
 assert(!invisible.some(o=>o.id===id))
 assert.equal((await orderAction(east,loser,id,'request_return','cross_owner_01',0)).status,404)
 assert.equal((await orderAction(east,winner,id,'fulfill','wrong_role_01',0)).status,403)
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8000})
 const ctx=await browser.newContext({viewport:{width:390,height:844}})
 const blocked=[]
 await ctx.route('**/*',r=>r.request().url().startsWith(west.url+'/')||r.request().url().startsWith(east.url+'/')?r.continue():(blocked.push(r.request().url()),r.abort()))
 const page=await ctx.newPage()
 await page.goto(west.url+'/operations')
 const authenticate=async role=>{await page.getByLabel('Staff credential').fill(role.token);await page.getByRole('button',{name:'Open order desk',exact:true}).click();await page.getByRole('heading',{name:'Shared inventory',exact:true}).waitFor({timeout:6500})}
 await authenticate(stock)
 if(PAC_STAFF_SCREENSHOT)await page.screenshot({path:PAC_STAFF_SCREENSHOT,fullPage:true,mask:[page.getByLabel('Staff credential')],maskColor:'#ded7c7'})
 await page.getByRole('button',{name:'Pack order',exact:true}).first().click()
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Pack order recorded.'))
 await authenticate(staff);await page.getByRole('button',{name:'Mark fulfilled',exact:true}).first().click()
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('Mark fulfilled recorded.'))
 const own=(await call(east,winner,'/api/orders')).body.orders.find(o=>o.id===id)
 assert.equal(own.status,'completed')
 await page.goto(west.url)
 const credential=page.getByLabel('Shopper credential')
 await credential.fill('bad-credential');await page.getByRole('button',{name:'Sign in',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('not accepted'))
 assert.equal(await credential.evaluate(el=>document.activeElement===el),true)
 await credential.fill(winner.token);await page.getByRole('button',{name:'Sign in',exact:true}).click()
 await page.getByRole('button',{name:'Orders',exact:true}).click()
 await page.getByRole('button',{name:'View order',exact:true}).first().click()
 await page.getByRole('button',{name:'Request a return',exact:true}).click()
 await page.getByRole('heading',{name:'return requested',exact:true}).waitFor()
 const parked=(await call(east,winner,'/api/orders')).body.orders.find(o=>o.id===id)
 assert.equal(parked.status,'return_requested')
 const first=await orderAction(east,returns,id,'accept_return','return_accept_0001',parked.revision)
 assert.equal(first.body.order.status,'returned')
 assert.deepEqual(await orderAction(west,returns,id,'accept_return','return_accept_0001',parked.revision),first)
 assert.equal((await orderAction(west,returns,id,'accept_return','return_accept_0002',first.body.order.revision)).status,409)
 assert.equal((await call(east,winner,'/api/state')).body.fields.stock,1)
 assert.equal((await call(west,loser,'/api/state')).body.fields.stock,1)
 const exited=once(west.p,'exit');west.p.kill('SIGTERM');await exited;const restarted=await boot()
 assert.deepEqual((await call(restarted,winner,'/api/orders')).body.orders.find(o=>o.id===id),first.body.order)
 assert.equal((await call(restarted,loser,'/api/state')).body.fields.stock,1)
 assert.deepEqual(blocked,[])
 console.log(JSON.stringify({mode:'synthetic_payment_only',chromium:browser.version(),separateProcesses:true,distinctCustomerAccounts:true,independentDurableBags:true,sharedInventory:true,concurrentLastUnitOnlyOneOrder:true,losingAccountIsolated:true,crossAccountReturnDenied:true,wrongStaffRoleDenied:true,staffPackAndFulfillInBrowser:true,buyerReturnInBrowser:true,returnRestockedExactlyOnce:true,retryReceiptStable:true,orderAndStockSurvivedRestart:true,forbiddenContractMutationRejected:true,generatedFixtureConsumed:true,independentOrderPolicyRejectedRoleMutation:true,credentialErrorFocusVerified:true,nonOriginBrowserRequests:0}))
}finally{await browser?.close();for(const p of processes)if(p.exitCode===null&&p.signalCode===null)p.kill('SIGTERM')}
