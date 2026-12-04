import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {readFile,mkdtemp,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createHash,randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {compose} from './compose.mjs'
import {compileApp} from './compile.mjs'
const out=resolve(process.argv[2]??'dist/shop'), input='examples/commerce-checkout/product.pac.json'
const c=await compose(input)
assert.equal(c.provenance.imports.filter(x=>x.path.endsWith('identity.json')).length,1,'transitive shared import deduplicated')
const work=await mkdtemp(join(tmpdir(),'pac-composition-'))
const file=join(work,'root.json')
const sample=JSON.parse(await readFile(input,'utf8'))
const hash=s=>createHash('sha256').update(s).digest('hex')
const pin=(path,sha256)=>({path,sha256})
const write=async (name,obj)=>{const body=JSON.stringify(obj);await writeFile(join(work,name),body,{flag:'wx'});return hash(body)}
const fragment={schema:'pac.fragment/v1',roles:{shopper:'Shopper'}}
const f=await write('one.json',fragment)
await writeFile(file,JSON.stringify({...sample,imports:[pin('one.json','0'.repeat(64))]}))
await assert.rejects(compose(file),/hash mismatch/)
const g=await write('two.json',fragment)
await writeFile(file,JSON.stringify({...sample,imports:[pin('one.json',f),pin('two.json',g)]}))
await assert.rejects(compose(file),/duplicate/)
await writeFile(file,JSON.stringify({...sample,imports:[pin('../root.json',g)]}))
await assert.rejects(compose(file),/invalid import/)
const y=await write('cycle-b.json',{schema:'pac.fragment/v1',imports:[pin('cycle-a.json',g)]})
const z=await write('cycle-a.json',{schema:'pac.fragment/v1',imports:[pin('cycle-b.json',y)]})
await writeFile(file,JSON.stringify({...sample,imports:[pin('cycle-a.json',z)]}))
await assert.rejects(compose(file),/import cycle/)
assert(compileApp(c.app).plan.actions.add_bottle)
const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM,PAC_PRODUCT_SCREENSHOT}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM)throw Error('Browser evidence requires configured Chromium')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const actors=Object.fromEntries(Object.keys(c.app.roles).map(role=>[role,randomBytes(24).toString('hex')]))
const createServerProcess=()=>spawn(process.execPath,[resolve(out,'server.mjs')],{stdio:['ignore','pipe','pipe'],env:{...process.env,PAC_APP_DB:join(work,'generated.sqlite'),PAC_APP_TOKENS:JSON.stringify(actors)}})
let child=createServerProcess()
const boot=proc=>new Promise((yes,no)=>{
 let s='';const timer=setTimeout(()=>no(Error('API startup timed out')),5000)
 proc.once('exit',()=>{clearTimeout(timer);no(Error('API failed startup'))})
 proc.stdout.on('data',d=>{s+=d;if(s.includes('\n')){clearTimeout(timer);yes(JSON.parse(s.split('\n')[0]))}})
})
const serve=createServer(async(req,res)=>{
 const [p,t]=({'/':['index.html','text/html'],'/debug.html':['debug.html','text/html'],'/app.js':['app.js','text/javascript'],'/app.css':['app.css','text/css'],'/storefront.js':['storefront.js','text/javascript'],'/storefront.css':['storefront.css','text/css']})[req.url]??[]
 if(!p)return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':t}).end(await readFile(resolve(out,p)))
})
let browser
try{
 let r=await boot(child);assert.equal(r.tokens,undefined,'persistent secrets must not be printed')
 const get=async(path,role,req)=>{const resp=await fetch('http://127.0.0.1:'+r.port+path,{headers:{Authorization:'Bearer '+actors[role],...(req?{'Content-Type':'application/json'}:{})},...(req?{method:'POST',body:JSON.stringify(req)}:{})})
  return {code:resp.status,body:await resp.json()}}
 const shopper=(await get('/api/capabilities','shopper')).body, owner=(await get('/api/capabilities','maintainer')).body
 const request={base:owner.graphVersion,field:'hero',value:'Explore somewhere new.'}
 assert(!shopper.mayPropose&&owner.mayPropose&&!shopper.authorizedActions.some(x=>x.id==='approve'))
 assert.equal((await get('/api/proposals','shopper',request)).code,403)
 assert.equal((await get('/api/proposals','maintainer',{...request,field:'roles'})).code,400)
 const p=await get('/api/proposals','maintainer',request)
 assert.equal(p.code,202);assert.equal(p.body.applied,false);assert.equal(p.body.status,'pending_review')
 assert.deepEqual(await get('/api/proposals','maintainer',request),p)
 assert.equal((await get('/api/capabilities','maintainer')).body.graphVersion,owner.graphVersion)
 for(const role of ['shopper','maintainer']){
  const client=new Client({name:'pac-tool-test',version:'0.1.0'})
  const transport=new StdioClientTransport({command:process.execPath,args:[new URL('./product-mcp.mjs',import.meta.url).pathname],env:{PAC_APP_URL:'http://127.0.0.1:'+r.port,PAC_APP_TOKEN:actors[role]}})
  await client.connect(transport)
  try{
   const names=(await client.listTools()).tools.map(t=>t.name)
   assert.deepEqual(names,role==='maintainer'?['describe_app','read_app_state','draft_change']:['describe_app','read_app_state'])
   const result=await client.callTool({name:'draft_change',arguments:request})
   if(role==='shopper')assert(result.isError)
   else assert.equal(JSON.parse(result.content[0].text).applied,false)
  }finally{await client.close()}
 }
 const args={key:'durable_add_001',revision:0,input:{}}
 const write=await get('/api/actions/add','shopper',args)
 assert.equal(write.code,200);assert.equal(write.body.revision,1)
 const exited=new Promise(ok=>child.once('exit',ok));child.kill('SIGTERM');await exited
 child=createServerProcess();r=await boot(child)
 assert.deepEqual(await get('/api/actions/add','shopper',args),write)
 assert.equal((await get('/api/state','shopper')).body.revision,1)
 await new Promise(yes=>serve.listen(0,'127.0.0.1',yes))
 const base='http://127.0.0.1:'+serve.address().port
 browser=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu'],timeout:8000})
 const context=await browser.newContext({viewport:{width:390,height:844}})
 await context.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
 const page=await context.newPage(), button=(name)=>page.getByRole('button',{name,exact:true})
 const title=expected=>page.getByRole('heading',{name:expected,exact:true}).waitFor({timeout:5000})
 await page.goto(base);await title('Pack light. Go far.')
 assert.equal(await page.getByRole('button',{name:'Simulate role'}).count(),0)
 if(PAC_PRODUCT_SCREENSHOT)await page.screenshot({path:PAC_PRODUCT_SCREENSHOT,fullPage:true,animations:'disabled'})
 const filtered=page.getByRole('textbox',{name:'Search products'})
 await filtered.fill('flask')
 assert.equal(await button('Add The Summit Flask to bag').count(),1)
 assert.equal(await button('Add The Wayfarer 28 to bag').count(),0)
 await button('The Summit Flask').click();await title('The Summit Flask')
 assert.equal(await page.evaluate(()=>document.activeElement.textContent),'The Summit Flask')
 await button('Add to bag').click()
 await page.waitForFunction(()=>document.querySelector('[role=status]').textContent.includes('added to your bag'))
 assert.equal(await page.locator('.count').evaluate(el=>getComputedStyle(el).animationDuration),'0.18s')
 await page.reload();await title('Pack light. Go far.')
 await button('Add The Wayfarer 28 to bag').click()
 await page.getByRole('button',{name:/^Bag/}).click();await title('Shopping bag')
 assert.equal(await page.locator('.total strong').textContent(),'$123.00')
 await button('Remove The Summit Flask').click()
 assert.equal(await page.locator('.total strong').textContent(),'$89.00')
 await button('Add The Wayfarer 28').click()
 assert.equal(await page.locator('.total strong').textContent(),'$178.00')
 await button('Continue to checkout').click();await title('Checkout')
 await button('Place demo order').click()
 await button('Placing order…').waitFor({timeout:1200})
 await title('Order confirmed')
 assert(await page.getByText('order fulfilled',{exact:true}).count())
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await page.reload();await title('Order confirmed')
 await button('Start a new demo bag').click();await title('Pack light. Go far.')
 await button('Orders').click();await title('Orders');assert(await page.getByText('completed · 2 items · $178.00',{exact:true}).count())
 await page.emulateMedia({reducedMotion:'reduce'})
 await button('Shop').click();await title('Pack light. Go far.')
 await button('Add The Wayfarer 28 to bag').click()
 assert(await button('Add The Wayfarer 28 to bag').isDisabled(),'new bag must not replenish stock already fulfilled')
 await page.getByRole('button',{name:/^Bag/}).click();await button('Remove The Wayfarer 28').click();await button('Shop').click()
 assert.equal(await page.locator('.route').evaluate(el=>getComputedStyle(el).animationName),'none')
 await button('Add The Ridge Pouch to bag').click()
 await page.getByRole('button',{name:/^Bag/}).click();await button('Continue to checkout').click()
 await page.getByLabel('Test payment').selectOption('decline')
 await button('Place demo order').click();await title('Payment declined')
 assert(await page.getByText('reservation released',{exact:true}).count())
 await page.goto(base+'/debug.html');await title('PAC Shop');assert(await page.locator('#role').count())
 console.log(JSON.stringify({chromium:browser.version(),viewport:390,products:c.product.products.length,importedContracts:c.provenance.imports.length,importDriftRejected:true,cycleRejected:true,collisionRejected:true,pathTraversalRejected:true,transitiveImportDeduplicated:true,searchAndDetails:true,multiSkuCart:true,cartSurvivesReload:true,checkoutBusyFeedback:true,approvalAndDecline:true,orderHistorySurvivesReset:true,fulfilledStockPersistsIntoNewBag:true,debugSeparate:true,reducedMotion:true,focusMovesToHeading:true,liveCartAnnouncement:true,capabilityRoleFiltered:true,proposalReviewerOnly:true,proposalDidNotApply:true,realMcpRoleFiltered:true,persistentHostSurvivesRestart:true}))
}finally{await browser?.close();serve.close();child.kill('SIGTERM')}
