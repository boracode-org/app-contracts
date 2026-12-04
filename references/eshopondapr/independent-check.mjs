import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {compose} from '../../packages/pac-appgen/compose.mjs'
import {compileApp} from '../../packages/pac-appgen/compile.mjs'
const here=fileURLToPath(new URL('.',import.meta.url))
const out=resolve(process.argv[2]??'order-proof')
const load=async(path)=>JSON.parse(await readFile(path,'utf8'))
const frozen=await load(join(out,'app.generated.json'))
const {createApp}=await import(pathToFileURL(join(out,'runtime.mjs')))
const principal=(role,id=role+'_synthetic')=>({role,id})
const submit={key:'receipt_submit',revision:0,input:{subtotal_minor:6200}}
function act(a,role,cmd,key='receipt_'+cmd){
 return a.dispatch(principal(role),cmd,{key,revision:a.read().revision,input:{}})
}
function pending(){
 const a=createApp(frozen)
 assert.equal(a.dispatch(principal('buyer'),'submit_order',submit).state,'submitted')
 return a
}
function validated(){
 const a=pending()
 assert.equal(act(a,'clock_service','expire_grace_period').state,'awaiting_stock_validation')
 assert.equal(act(a,'catalog_service','stock_confirmed').state,'validated')
 return a
}
test('I01 approved lifecycle, precise money and shipping role',()=>{
 const a=validated()
 assert.equal(act(a,'payment_service','payment_succeeded').state,'paid')
 assert.equal(act(a,'buyer','ship_order').code,'ROLE_DENIED')
 const s=act(a,'fulfillment_operator','ship_order')
 assert.equal(s.state,'shipped')
 assert.equal(s.fields.subtotal_minor,6200)
 assert.equal(s.events.length,5)
})
test('I02 shipping cannot occur before confirmed payment',()=>{
 for(const a of [pending(),validated()]){
  const before=a.read()
  assert.equal(act(a,'fulfillment_operator','ship_order').code,'ACTION_NOT_AVAILABLE')
  assert.deepEqual(a.read(),before)
 }
})
test('I03 rejected payment and late follow-up cannot ship or resurrect the order',()=>{
 const a=validated(),x=act(a,'payment_service','payment_failed')
 assert.equal(x.state,'cancelled')
 assert.equal(x.events.at(-1).type,'payment_rejected')
 assert.equal(act(a,'fulfillment_operator','ship_order').code,'ACTION_NOT_AVAILABLE')
 assert.equal(act(a,'payment_service','payment_succeeded').code,'ACTION_NOT_AVAILABLE')
 assert.equal(a.read().revision,x.revision)
})
test('I04 stock denial does not enter payment',()=>{
 const a=pending();assert(act(a,'clock_service','expire_grace_period').ok)
 const x=act(a,'catalog_service','stock_rejected')
 assert.equal(x.state,'cancelled');assert.equal(x.events.at(-1).type,'inventory_rejected')
 assert.equal(act(a,'payment_service','payment_succeeded').code,'ACTION_NOT_AVAILABLE')
})
test('I05 submitted cancellation seals state against late timer',()=>{
 const a=pending(),x=act(a,'buyer','buyer_cancel')
 assert.equal(x.state,'cancelled')
 assert.equal(act(a,'clock_service','expire_grace_period').code,'ACTION_NOT_AVAILABLE')
 assert.equal(a.read().revision,x.revision)
})
test('I06 exact replay stable, conflicting replay denied and no extra event',()=>{
 const a=createApp(frozen),p=principal('buyer')
 const x=a.dispatch(p,'submit_order',submit)
 assert.deepEqual(a.dispatch(p,'submit_order',submit),x)
 assert.equal(a.dispatch(p,'submit_order',{...submit,input:{subtotal_minor:2}}).code,'KEY_REUSE')
 assert.equal(a.read().events.length,1)
})
test('I07 client cannot approve payment or submit invalid amount',()=>{
 const a=validated(),b=createApp(frozen)
 assert.equal(act(a,'buyer','payment_succeeded').code,'ROLE_DENIED')
 assert.equal(b.dispatch(principal('buyer'),'submit_order',{...submit,input:{subtotal_minor:0}}).code,'BAD_INPUT')
 assert.equal(b.read().revision,0)
})
test('GAP 1 package and proposal schemas rejected, not silently passed',async()=>{
 for(const file of ['reference.pac.json','contracts/catalog.reference.json','contracts/experience.reference.json','contracts/integration.reference.json']){
  await assert.rejects(compose(join(here,file)),/invalid composite entry/)
 }
})
test('GAP 2 records/strings cannot enter integer/boolean compiler',async()=>{
 const {app}=await compose(join(here,'ordering.pac.json'))
 for(const type of ['string','object','array']){
  const bad=structuredClone(app)
  bad.fields.subtotal_minor.type=type
  assert.throws(()=>compileApp(bad),/invalid field type/)
 }
})
test('GAP 3 typed string IDs and timer descriptors cannot be accepted as current commands',async()=>{
 const {app}=await compose(join(here,'ordering.pac.json'))
 const bad=structuredClone(app)
 bad.actions.submit_order.input.request_id={type:'string'}
 assert.throws(()=>compileApp(bad),/invalid field type/)
 const timer=structuredClone(app)
 timer.actions.expire_grace_period.trigger={kind:'durable_timer',afterSeconds:10}
 assert.throws(()=>compileApp(timer),/invalid action expire_grace_period/)
})
test('GAP 4 role-only runner does not establish row ownership (single aggregate)',()=>{
 const a=pending()
 // This is a deliberately marked limitation of the isolated generated demonstration:
 // no owner field exists, so a separate synthetic buyer identity is not rejected.
 const other=principal('buyer','different_synthetic_buyer')
 const x=a.dispatch(other,'buyer_cancel',{key:'other_buyer_test',revision:1,input:{}})
 assert.equal(x.state,'cancelled')
})
test('verified artifact pins, evidence anchor ranges and original route inventory',async()=>{
 const manifest=await load(join(here,'reference.pac.json'))
 for(const f of manifest.imports){
  const bytes=await readFile(join(here,f.path))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256,f.path)
 }
 const journeys=await load(join(here,'journeys.json'))
 const root=process.env.PAC_ESHOP_SOURCE
 if(!root)throw Error('PAC_ESHOP_SOURCE is the extracted pinned source tree')
 for(const row of journeys.journeys)for(const anchor of row.evidence){
  const [base,range]=anchor.split('#')
  const [min,max]=range.split('-').map(x=>Number(x.slice(1)))
  const delim=base.indexOf(':')
  const path=delim<0?base:journeys.sourcePathRoots[base.slice(0,delim)]+base.slice(delim+1)
  const data=await readFile(join(root,path),'utf8')
  assert(min>=1&&min<=max&&max<=data.split('\n').length,anchor)
 }
 const expected=['/','/authentication/{action}','/basket','/checkout','/orders','/orders/{orderNumber:int}']
 const pages=['Authentication','Basket','Catalog','Checkout','OrderDetails','Orders']
 const routes=await Promise.all(pages.map(async page=>/\x40page "([^"]+)"/.exec(await readFile(join(root,journeys.sourcePathRoots.web,'Pages',page+'.razor'),'utf8'))?.[1]))
 assert.deepEqual(routes.sort(),expected)
})
test('future synthetic fixtures exercise facets, pagination, ties and test-only payment cases',async()=>{
 const f=await load(join(here,'fixtures.reference.json'))
 assert.equal(f.classification,'synthetic_only')
 const {products,brands,types}=f.catalog
 assert.equal(new Set(products.map(p=>p.id)).size,13)
 assert(products.every(x=>brands.some(b=>b.id===x.brandId)&&types.some(t=>t.id===x.typeId)))
 const sorted=products.slice().sort((a,b)=>a.name.localeCompare(b.name)||a.id-b.id)
 assert.deepEqual(sorted.slice(0,2).map(x=>x.id),[1,2])
 assert.equal(sorted.slice(0,12).length,f.expectations.page0)
 assert.equal(sorted.slice(12,24).length,f.expectations.page1)
 assert.deepEqual(sorted.filter(x=>x.brandId===1&&x.typeId===1).map(x=>x.id),f.expectations.filterBrand1Type1Ids)
 const last=products.find(x=>x.id===f.expectations.lastUnitProduct)
 assert.equal(last.availableStock,1)
 assert(f.baskets.every(x=>x.lines.some(y=>y.productId===last.id&&y.quantity===1)))
 const boundary=f.provider.cases.find(x=>x.id==='boundary')
 assert.equal(last.price.minorUnits,boundary.maxOrderTotalMinor)
 assert.equal(last.price.minorUnits<boundary.maxOrderTotalMinor,false)
})
