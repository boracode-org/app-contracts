import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {compileApp} from './compile.mjs'
import {verifyProfile} from './policy.mjs'
import {createApp} from './runtime.mjs'
const out=resolve(process.argv[2]??'dist/shop')
const plan=JSON.parse(await readFile(resolve(out,'app.generated.json'),'utf8'))
const allow=JSON.parse(await readFile(new URL('../../examples/commerce-checkout/release-policy.json',import.meta.url),'utf8'))
assert(verifyProfile(plan,allow).ok)
const escalation=structuredClone(plan)
escalation.actions.approve.roles.push('shopper')
assert(compileApp(escalation).plan)
assert(verifyProfile(escalation,allow).errors.some(e=>e.code==='EFFECT_AUTHORITY_MISMATCH'&&e.action==='approve'))
const clone=structuredClone(plan)
clone.fields.stock.initial=0
const changed=createApp(compileApp(clone).plan)
const command=(key,revision)=>({key,revision,input:{}})
const shopper={id:'buyer',role:'shopper'},stock={id:'stock',role:'stock_operator'}
assert(changed.dispatch(shopper,'add',command('mutate_add',0)).ok)
assert(changed.dispatch(shopper,'checkout',command('mutate_checkout',1)).ok)
assert.equal(changed.dispatch(stock,'reserve',command('mutate_reserve',2)).code,'STOCK_SHORT')
const unsafe=structuredClone(plan)
unsafe.actions.approve.set.stock=0
assert.throws(()=>compileApp(unsafe),/cross-service state write/)
const child=spawn(process.execPath,[resolve(out,'server.mjs')],{stdio:['ignore','pipe','pipe']})
let started='',logs=''
child.stderr.on('data',x=>logs+=x)
let browser,files
try{
 const r=await new Promise((ok,no)=>{
  const deadline=setTimeout(()=>no(Error('generated server startup timed out')),5000)
  child.once('exit',()=>{clearTimeout(deadline);no(Error(logs.slice(0,1200)))})
  child.stdout.on('data',x=>{started+=x;if(started.includes('\n')){clearTimeout(deadline);ok(JSON.parse(started.split('\n')[0]))}})
 })
 const base='http://127.0.0.1:'+r.port
 const send=async (id,role,args)=>{
  const res=await fetch(base+'/api/actions/'+id,{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+r.tokens[role]}:{})},body:JSON.stringify(args)})
  return {status:res.status,body:await res.json()}
 }
 assert.equal((await send('add',null,command('api_unknown',0))).status,401)
 assert.equal((await send('approve','shopper',command('api_escalate',0))).body.code,'ROLE_DENIED')
 assert.equal((await send('checkout','shopper',command('api_empty',0))).body.code,'EMPTY_BASKET')
 const path=[['add','shopper'],['checkout','shopper'],['reserve','stock_operator'],['decline','payment_operator'],['release','stock_operator']]
 for(const [i,[action,role]] of path.entries()){
  const args=command('commerce_'+i,i)
  const first=await send(action,role,args);assert.equal(first.status,200,JSON.stringify(first))
  assert.deepEqual(await send(action,role,args),first)
 }
 const committed=await (await fetch(base+'/api/state',{headers:{Authorization:'Bearer '+r.tokens.shopper}})).json()
 assert.equal(committed.state,'cancelled');assert.equal(committed.fields.stock,3);assert.equal(committed.events.length,path.length)
 const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM,PAC_SHOP_SCREENSHOT}=process.env
 if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM)throw Error('Browser evidence requires the configured Chromium runner')
 const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
 files=createServer(async(req,res)=>{
  const [path,type]=({'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/app.css':['app.css','text/css']})[req.url]??[]
  if(!path)return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':type}).end(await readFile(resolve(out,path)))
 })
 await new Promise(yes=>files.listen(0,'127.0.0.1',yes))
 const site='http://127.0.0.1:'+files.address().port
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8000})
 const page=await browser.newPage({viewport:{width:375,height:760}})
 await page.route('**/*',r=>r.request().url().startsWith(site+'/')?r.continue():r.abort())
 await page.goto(site)
 const press=label=>page.getByRole('button',{name:label,exact:true}).click({timeout:6000})
 const select=role=>page.selectOption('#role',role)
 await press('Add one travel bag');await press('Check out')
 await select('stock_operator');await press('Reserve stock')
 await select('payment_operator');await press('Simulate payment approval')
 await select('stock_operator');await press('Pack reserved stock')
 await select('order_operator');await press('Confirm fulfillment')
 assert.match(await page.locator('.pill').textContent(),/completed · r6/)
 assert.equal(await page.locator('#timeline li').count(),6)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 if(PAC_SHOP_SCREENSHOT)await page.screenshot({path:PAC_SHOP_SCREENSHOT,fullPage:true})
 console.log(JSON.stringify({browser:browser.version(),viewport:375,generatedUiCheckoutFulfilled:true,generatedHttpDeclineAndCompensation:true,duplicateCommandsStable:true,deniedUnauthenticated:true,deniedWrongRole:true,independentMutatedStockRejected:true,crossServiceWriteRejectedAtCompile:true,independentRoleEscalationRejected:true,operations:Object.keys(plan.actions).length,services:Object.keys(plan.services).length,noLivePayment:true}))
}finally{await browser?.close();files?.close();child.kill('SIGTERM')}
