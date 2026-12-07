import {orderInventoryModel} from './order-formal.mjs'
import {formalArtifacts} from './formal.mjs'
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {verifyProfile,verifyOrderEffects} from './policy.mjs'
import {compose} from './compose.mjs'
import {validateProduct,validateOperations,validateFixtures} from './product-contract.mjs'
import {compileApp} from './compile.mjs'
import {composeQueryProfiles, mergeQueryOpenAPI} from './query-composition.mjs'
import {composeCommandProfiles, mergeCommandOpenAPI} from './command-compile.mjs'
import {compileSubscriptions,mergeSubscriptionOpenAPI} from './subscription-compile.mjs'
import {compileMedia,mergeMediaOpenAPI} from './media-compile.mjs'
import {compileView} from './view-compile.mjs'
const here=fileURLToPath(new URL('./',import.meta.url))
const [source='examples/commerce-checkout/product.pac.json',scenario='examples/commerce-checkout/scenarios.json',output='dist/shop']=process.argv.slice(2)
const composition=await compose(source)
const input=composition.app
const vectors=JSON.parse(await readFile(scenario,'utf8'))
const {plan,artifacts}=compileApp(input)
const query=composeQueryProfiles(composition.queryProfiles,plan)
const surface=composition.product?validateProduct(plan,composition.product,composition.agent):null
const ops=surface&&composition.operations?validateOperations(plan,surface.product,composition.operations):null
if(ops)surface.operations=ops.plan
if(surface&&composition.fixtures)surface.fixtures=validateFixtures(plan,surface.product,composition.fixtures)
const policy=JSON.parse(await readFile(join(dirname(source),'release-policy.json'),'utf8'))
const security=verifyProfile(plan,policy)
const command=composeCommandProfiles(composition.commandProfiles,query,plan,policy)
const orderEffects=verifyOrderEffects(ops?.plan,policy.orderEffects)
if(!security.ok||orderEffects.length)throw Error(JSON.stringify({security,orderEffects}))
const subscriptions=compileSubscriptions(composition.subscriptionProfiles,query)
if(subscriptions){
 artifacts['subscription-plan.json']=subscriptions.bytes
 composition.provenance.subscriptionProfiles=subscriptions.profiles
}
const media=compileMedia(composition.mediaProfiles,query)
if(media){
 artifacts['media-plan.json']=media.bytes
 composition.provenance.mediaProfiles=media.profiles
}
const allView=[]
for(const leaf of composition.viewProfiles??[]){
 const design=composition.designs.find(d=>d.path===leaf.source.design)
 if(!design)throw Error('Invalid product view: unresolved DESIGN.md pin')
 allView.push(await compileView([leaf],[design],query,command,surface,subscriptions,media))
}
if(new Set(allView.map(x=>x.plan.id)).size!==allView.length||allView.length>8||
   new Set(allView.map(x=>x.provenance.design.path)).size!==(composition.designs?.length??0))
 throw Error('Duplicate view IDs, view limit, or unused DESIGN.md import')
const [view,...additionalViews]=allView
const browserIdentity=policy.browserIdentity
if(browserIdentity!==undefined&&(browserIdentity!=='loopback_oidc_v1'||!view||!query))
 throw Error('Invalid synthetic browser identity binding')
for(const source of allView){
 const link=source.plan.review?.receiptLink
 if(!link)continue
 const target=additionalViews.find(v=>v.plan.id===link.view)
 const name=target?.plan.collection.route.split('/').at(-1)
 const binding=query.plan.queries.find(q=>q.name===name)
 if(!target||target.plan.action||target.plan.review||target.plan.media||binding?.entity!==link.entity||
   !link.roles.every(r=>binding.roles.includes(r)))throw Error('Order receipt link must target a scoped read-only projection')
}
const out=resolve(output)
if(surface){
 const api=JSON.parse(artifacts['openapi.json'])
 api.paths['/api/capabilities']={get:{description:'Return the app capability graph, filtered to the current authority.',security:[{fixtureToken:[]}],responses:{200:{description:'Capability graph'}}}}
 api.paths['/api/checkout']={post:{description:'Execute the contract-defined simulated checkout as one host transaction; same key replays the result.','x-pac-roles':[surface.product.customerRole],security:[{fixtureToken:[]}],requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['key','revision','choice'],additionalProperties:false,properties:{key:{type:'string',minLength:8,maxLength:60},revision:{type:'integer',minimum:0},choice:{enum:['approve','decline']}}}}}},responses:{200:{description:'Committed receipt or exact replay'},403:{description:'Denied role'},409:{description:'Conflict'}}}}
 api.paths['/api/proposals']={post:{description:'Draft a copy change. This never applies or deploys the change.','x-pac-roles':[surface.agent.proposalRole],security:[{fixtureToken:[]}],requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['base','field','value'],additionalProperties:false,properties:{base:{type:'string'},field:{enum:surface.agent.editable},value:{type:'string',maxLength:160}}}}}},responses:{202:{description:'Pending review draft'},403:{description:'Denied authority'}}}}
 if(ops){
  api.paths['/api/orders']={get:{description:'Read only your own orders, or the authorized staff queue.',security:[{fixtureToken:[]}],responses:{200:{description:'Scoped order list'},403:{description:'Role denied'}}}}
  api.paths['/api/orders/{id}/actions/{action}']={post:{description:'Advance an order using the independent order lifecycle contract.',security:[{fixtureToken:[]}],parameters:[{name:'id',in:'path',required:true,schema:{type:'string',format:'uuid'}},{name:'action',in:'path',required:true,schema:{enum:Object.keys(ops.plan.actions)}}],responses:{200:{description:'Committed transition or exact replay'},403:{description:'Role denied'},404:{description:'Not visible'},409:{description:'Conflict'}}}}
 }
 artifacts['openapi.json']=JSON.stringify(api,null,2)+'\n'
}

if(query){
 artifacts['openapi.json']=mergeQueryOpenAPI(artifacts['openapi.json'],query.artifacts['query-openapi.json'])
 Object.assign(artifacts,query.artifacts)
 composition.provenance.queryProfiles=query.profiles
}
if(command){
 artifacts['openapi.json']=mergeCommandOpenAPI(artifacts['openapi.json'],command,query.plan)
 Object.assign(artifacts,command.artifacts)
 composition.provenance.commandProfiles=command.profiles
}
if(subscriptions)artifacts['openapi.json']=mergeSubscriptionOpenAPI(artifacts['openapi.json'],subscriptions)
if(media)artifacts['openapi.json']=mergeMediaOpenAPI(artifacts['openapi.json'],media)
if(view){Object.assign(artifacts,view.files);composition.provenance.viewProfile=view.provenance}
await mkdir(out,{recursive:true})
if(media)for(const name of ['media-host.mjs','media-storage.mjs','media-ffmpeg.mjs'])
 await copyFile(join(here,name),join(out,name))
if(subscriptions)for(const name of ['subscription-host.mjs','subscription-sqlite.mjs'])
 await copyFile(join(here,name),join(out,name))
if(command)await copyFile(join(here,'command-sqlite.mjs'),join(out,'command-sqlite.mjs'))
if(query){
 for(const name of ['query-runtime.mjs','query-http.mjs'])await copyFile(join(here,'../pac-compiler',name),join(out,name))
 for(const name of ['query-sqlite.mjs','query-host.mjs',...(browserIdentity?['browser-identity.mjs']:[])])await copyFile(join(here,name),join(out,name))
}
await writeFile(join(out,'policy-receipt.json'),JSON.stringify({...security,orderEffects,...(command?{commandEffects:Object.fromEntries(command.plan.commands.map(c=>[c.name,c.authority]))}:{})},null,2)+'\n')
for(const [name,value] of Object.entries({...artifacts,...formalArtifacts(plan)}))await writeFile(join(out,name),value)
await writeFile(join(out,'app.generated.json'),JSON.stringify(plan,null,2)+'\n')
await copyFile(join(here,'runtime.mjs'),join(out,'runtime.mjs'))
await copyFile(join(here,'http.mjs'),join(out,'server.mjs'))
await copyFile(join(here,'sqlite-host.mjs'),join(out,'sqlite-host.mjs'))
await copyFile(join(here,'operations-host.mjs'),join(out,'operations-host.mjs'))
if(ops){
 for(const [name,data] of Object.entries(orderInventoryModel(ops.plan)))await writeFile(join(out,name),data)
 await writeFile(join(out,'OrderModel.tla'),ops.artifacts['PacModel.tla'].replace('MODULE PacModel','MODULE OrderModel'))
 await writeFile(join(out,'OrderModel.cfg'),ops.artifacts['PacModel.cfg'])
 await build({entryPoints:[join(here,'operations.jsx')],outfile:join(out,'operations.js'),bundle:true,minify:true,define:{__PAC_BRAND__:JSON.stringify(surface.product.brand),'process.env.NODE_ENV':'"production"'}})
 await writeFile(join(out,'operations.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Store operations</title><link rel="stylesheet" href="./storefront.css"><div id="root"></div><script type="module" src="./operations.js"></script></html>')
}

await copyFile(join(here,'agent-interface.mjs'),join(out,'agent-interface.mjs'))
await writeFile(join(out,'composition.json'),JSON.stringify(composition.provenance,null,2)+'\n')
if(surface){
 if(surface.fixtures)await writeFile(join(out,'fixtures.generated.json'),JSON.stringify(surface.fixtures,null,2)+'\n')
 await writeFile(join(out,'product.generated.json'),JSON.stringify({...surface,provenance:composition.provenance},null,2)+'\n')
 await build({entryPoints:[join(here,'product-mcp.mjs')],outfile:join(out,'product-mcp.mjs'),bundle:true,platform:'node',format:'esm',packages:'external'})
}
await copyFile(join(here,'theme.css'),join(out,'app.css'))
const esc=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
await writeFile(join(out,surface||view?'debug.html':'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(plan.title)+'</title><link rel="stylesheet" href="./app.css"><div id="root"></div><script type="module" src="./app.js"></script></html>\n')
await build({entryPoints:[join(here,'browser.jsx')],outfile:join(out,'app.js'),bundle:true,minify:true,define:{__PAC_PLAN__:JSON.stringify(plan),'process.env.NODE_ENV':'"production"'}})
if(view){
 for(const target of allView){
  const primary=target===view, path=primary?'':'/views/'+target.plan.id, prefix=primary?'':target.plan.id+'.';
  await writeFile(join(out,primary?'index.html':prefix+'html'),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(target.plan.labels.title)+'</title><link rel="stylesheet" href="/pac-view.css"><link rel="stylesheet" href="'+path+'/pac.view-theme.css"></head><body><div id="root" data-view="'+path+'"></div><script type="module" src="/pac-view.js"></script></body></html>')
  if(!primary)for(const [file,data] of Object.entries(target.files))await writeFile(join(out,prefix+file),data);
 }
 await copyFile(join(here,'product-view.css'),join(out,'pac-view.css'))
 await build({entryPoints:[join(here,'product-view.jsx')],outfile:join(out,'pac-view.js'),bundle:true,minify:true,
  define:{'process.env.NODE_ENV':'"production"'}})
}
if(surface){
 await copyFile(join(here,'storefront.css'),join(out,'storefront.css'))
 await writeFile(join(out,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(surface.product.brand)+'</title><link rel="stylesheet" href="./storefront.css"><div id="root"></div><script type="module" src="./storefront.js"></script></html>\n')
 await build({entryPoints:[join(here,'storefront.jsx')],outfile:join(out,'storefront.js'),bundle:true,minify:true,define:{__PAC_PLAN__:JSON.stringify(plan),__PAC_PRODUCT__:JSON.stringify(surface.product),__PAC_OPERATIONS__:JSON.stringify(ops?.plan??null),__PAC_ROOT__:JSON.stringify(composition.provenance.rootSha256),'process.env.NODE_ENV':'"production"'}})
}
const roleChecks=Object.entries(plan.actions).map(([id,a])=>[id,Object.keys(plan.roles).find(r=>!a.roles.includes(r))]).filter(x=>x[1])
await writeFile(join(out,'app.test.mjs'),`import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApp} from './runtime.mjs';
const plan=JSON.parse(readFileSync(new URL('./app.generated.json',import.meta.url),'utf8'));
for(const v of ${JSON.stringify(vectors)})test(v.name,()=>{
 const app=createApp(plan);
 for(const [i,[role,action,input={}] ] of v.steps.entries()){
  const args={key:'fixture_'+i,revision:app.read().revision,input};
  const actor={id:role,role};const first=app.dispatch(actor,action,args);
  assert.equal(first.ok,true,JSON.stringify(first));assert.deepEqual(app.dispatch(actor,action,args),first);
 }
 const state=app.read();assert.equal(state.state,v.state);assert.equal(state.revision,v.steps.length);
 for(const [k,want] of Object.entries(v.fields))assert.equal(state.fields[k],want);
});
for(const [id,role] of ${JSON.stringify(roleChecks)})test('role denied: '+role+' / '+id,()=>{
 const app=createApp(plan);const before=app.read();
 assert.equal(app.dispatch({id:role,role},id,{key:'fixture_000',revision:0,input:{}}).code,'ROLE_DENIED');
 assert.deepEqual(app.read(),before);
});\n`)
await writeFile(join(out,'artifact-manifest.json'),JSON.stringify({app:plan.machine.id,sourceSchema:input.schema,services:Object.keys(plan.services),actions:Object.keys(plan.actions),composition:composition.provenance,productSurface:!!surface,...(browserIdentity?{browserIdentity}:{}),...(query?{queryProfile:query.manifest}:{}),...(command?{commandProfile:command.manifest}:{}),...(view?{viewProfile:view.manifest}:{}),...(additionalViews.length?{additionalViews:additionalViews.map(v=>({id:v.plan.id,...v.manifest}))}:{}),...(subscriptions?{subscriptionProfile:subscriptions.manifest}:{}),...(media?{mediaProfile:media.manifest}:{}),outputs:['app.js','app.generated.json','server.mjs','app.test.mjs','machine.test.mjs','openapi.json','mcp-tools.json','events.json','PacModel.tla','PacAppModel.tla','policy-receipt.json',...(query?Object.keys(query.artifacts).concat(['query-runtime.mjs','query-http.mjs','query-sqlite.mjs','query-host.mjs',...(browserIdentity?['browser-identity.mjs']:[])]):[]),...(command?Object.keys(command.artifacts).concat(['command-sqlite.mjs']):[]),...(media?['media-plan.json','media-host.mjs','media-storage.mjs','media-ffmpeg.mjs']:[]),...(subscriptions?['subscription-plan.json','subscription-host.mjs','subscription-sqlite.mjs']:[]),...additionalViews.flatMap(v=>[v.plan.id+'.html',...Object.keys(v.files).map(f=>v.plan.id+'.'+f)]),...(view?Object.keys(view.files).concat(['index.html','pac-view.js','pac-view.css']):[])]},null,2)+'\n')
