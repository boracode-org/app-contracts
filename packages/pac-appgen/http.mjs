import {createServer} from 'node:http'
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {sqliteApp} from './sqlite-host.mjs'
import {operationsHost} from './operations-host.mjs'
import {appInterface} from './agent-interface.mjs'
import {createApp} from './runtime.mjs'
const plan=JSON.parse(readFileSync(new URL('./app.generated.json',import.meta.url),'utf8'))
const artifactManifest=new URL('./artifact-manifest.json',import.meta.url)
const compiledManifest=existsSync(artifactManifest)?JSON.parse(readFileSync(artifactManifest,'utf8')):{}
const {queryProfile:queryManifest,commandProfile:commandManifest,viewProfile:viewManifest,additionalViews=[],subscriptionProfile,mediaProfile}=compiledManifest
const viewContent=new Map(),recordViews=new Map()
if(viewManifest){
 if(viewManifest.schema!=='pac.view-plan/v1'||!queryManifest||(!commandManifest&&!mediaProfile)||
  viewManifest.queryPlanSha256!==queryManifest.sha256||viewManifest.commandPlanSha256!==(commandManifest?.sha256??null)||
  (viewManifest.mediaPlanSha256!=null&&viewManifest.mediaPlanSha256!==mediaProfile?.sha256)||
  ![viewManifest.sha256,viewManifest.themeSha256].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))throw Error('Invalid generated view binding')
 const staticFiles=[
  ['/', 'index.html','text/html'], ['/pac-view.js','pac-view.js','text/javascript'],
  ['/pac-view.css','pac-view.css','text/css'], ['/pac.view-theme.css','pac.view-theme.css','text/css',viewManifest.themeSha256],
  ['/pac.view.json','pac.view.json','application/json',viewManifest.sha256]
 ]
 for(const {id,...extra} of additionalViews){
  if(!/^[a-z][a-z0-9_]{0,31}$/.test(id)||extra.schema!==viewManifest.schema||
    extra.queryPlanSha256!==queryManifest.sha256||extra.commandPlanSha256!==(commandManifest?.sha256??null)||
    (extra.mediaPlanSha256!=null&&extra.mediaPlanSha256!==mediaProfile?.sha256)||
    ![extra.sha256,extra.themeSha256].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))throw Error('Invalid generated secondary view binding')
  staticFiles.push(['/views/'+id,id+'.html','text/html'],['/views/'+id+'/pac.view-theme.css',id+'.pac.view-theme.css','text/css',extra.themeSha256],
   ['/views/'+id+'/pac.view.json',id+'.pac.view.json','application/json',extra.sha256])
 }
 for(const [url,name,type,hash] of staticFiles){
  const data=readFileSync(new URL('./'+name,import.meta.url))
  if(hash!==undefined&&createHash('sha256').update(data).digest('hex')!==hash)throw Error('Generated view artifact integrity mismatch')
  viewContent.set(url,{type,data})
  if(type==='application/json'&&JSON.parse(data).collection?.detailLink){
   const parent=url.slice(0,-'/pac.view.json'.length)
   recordViews.set(parent+'/record/',parent||'/')
  }
 }
}
const {PAC_QUERY_DB:queryDb,PAC_QUERY_PRINCIPALS:queryPrincipals,PAC_ENABLE_ENTITY_COMMANDS:enableCommands,PAC_SUBSCRIPTION_PROFILE:subscriptionMode}=process.env
if(commandManifest&&(!queryManifest||commandManifest.readPlanSha256!==queryManifest.sha256))
 throw Error('Entity command manifest requires the exact merged read plan')
if(enableCommands!==undefined&&(enableCommands!=='synthetic'||!commandManifest||!queryDb||!queryPrincipals))
 throw Error('Entity commands require explicit synthetic enablement and a bound host')
if((queryDb||queryPrincipals)&&(!queryManifest||!queryDb||!queryPrincipals))
 throw Error('Query host requires a compiled plan, database, and explicit principals')
const {PAC_MEDIA_STATE:mediaState,PAC_MEDIA_ASSET_ROOT:mediaRoot,PAC_MEDIA_ASSETS:mediaAssets,
 PAC_MEDIA_CACHE:mediaCache,PAC_MEDIA_FFMPEG:ffmpeg='/usr/bin/ffmpeg',PAC_MEDIA_FFPROBE:ffprobe='/usr/bin/ffprobe'}=process.env
const enableMedia=!!(mediaRoot||mediaState||mediaAssets||mediaCache)
if(enableMedia&&(!mediaProfile||!queryDb||!mediaRoot||!mediaState||!mediaAssets||!mediaCache))
 throw Error('Media host requires a compiled capability and explicitly bound local resources')
const collectionWorkers=process.env.PAC_COLLECTION_WORKERS
if(collectionWorkers!==undefined&&(!queryDb||!enableCommands||subscriptionMode!=='dapr'))
 throw Error('Collection worker requires a synthetic entity host and explicit Dapr adapter')
const identitySource=process.env.PAC_LOOPBACK_OIDC
let browserIdentity
if(identitySource!==undefined){
 if(!queryDb||!queryManifest||!viewManifest||compiledManifest.browserIdentity!=='loopback_oidc_v1')throw Error('Browser identity requires a bound query and view host')
 const {bindBrowserIdentity}=await import('./browser-identity.mjs')
 browserIdentity=bindBrowserIdentity(identitySource,plan.roles,path=>{
  if(viewContent.get(path)?.type==='text/html')return true
  const slash=path.lastIndexOf('/')
  return recordViews.has(path.slice(0,slash+1))&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(path.slice(slash+1))
 })
}
let queryHost
if(queryManifest){
 const {loadQueryPlan,bindQueryHost}=await import('./query-host.mjs')
 const queryPlan=loadQueryPlan(new URL('./query-plan.json',import.meta.url),queryManifest)
 const commandPlan=commandManifest?loadQueryPlan(new URL('./command-plan.json',import.meta.url),commandManifest,true):null
 if(commandPlan&&commandPlan.readPlanSha256!==queryManifest.sha256)throw Error('Entity command/read-plan integrity mismatch')
 let subscriptionPlan
 if(subscriptionProfile){
  if(subscriptionProfile.schema!=='pac.subscription-plan/v1'||subscriptionProfile.queryPlanSha256!==queryManifest.sha256)
   throw Error('Invalid subscription manifest')
  const bytes=readFileSync(new URL('./subscription-plan.json',import.meta.url))
  if(createHash('sha256').update(bytes).digest('hex')!==subscriptionProfile.sha256)throw Error('Subscription plan integrity mismatch')
  subscriptionPlan=JSON.parse(bytes)
 }
 let mediaPlan
 if(mediaProfile){
  if(mediaProfile.schema!=='pac.media-plan/v1'||mediaProfile.queryPlanSha256!==queryManifest.sha256)
   throw Error('Invalid media manifest')
  const bytes=readFileSync(new URL('./media-plan.json',import.meta.url))
  if(createHash('sha256').update(bytes).digest('hex')!==mediaProfile.sha256)throw Error('Media plan integrity mismatch')
  mediaPlan=JSON.parse(bytes)
 }
 if(subscriptionMode&&(!subscriptionPlan||!queryDb||!['local','dapr'].includes(subscriptionMode)))throw Error('Invalid subscription host profile')
 if(subscriptionMode==='dapr'&&!process.env.PAC_DAPR_BROKER)throw Error('Missing Dapr broker address')
 if(queryDb)queryHost=await bindQueryHost(queryPlan,plan.roles,queryDb,queryPrincipals,enableCommands?commandPlan:null,{
  browserIdentity,collectionWorkers,subscriptionPlan:subscriptionMode?subscriptionPlan:undefined,cursorKey:process.env.PAC_CURSOR_KEY,revocations:process.env.PAC_QUERY_REVOCATIONS,
  ...(enableMedia?{mediaPlan,media:{state:mediaState,assetRoot:mediaRoot,assets:mediaAssets,cacheDirectory:mediaCache,ffmpeg,ffprobe}}:{}),
  ...(subscriptionMode==='dapr'?{broker:process.env.PAC_DAPR_BROKER,brokerToken:process.env.PAC_DAPR_BROKER_TOKEN}:{})
 })
}
const dbPath=process.env.PAC_APP_DB
const app=dbPath?sqliteApp(plan,dbPath,createHash('sha256').update(JSON.stringify(plan)).digest('hex')):createApp(plan)
const productFile=new URL('./product.generated.json',import.meta.url)
const surface=existsSync(productFile)?JSON.parse(readFileSync(productFile,'utf8')):null
const retailDb=process.env.PAC_RETAIL_DB
const fixtureName=process.env.PAC_RETAIL_FIXTURE
const fixture=fixtureName?surface?.fixtures?.[fixtureName]:undefined
if(fixtureName&&(!retailDb||!fixture||fixture.classification!=='synthetic_only'))throw Error('Unknown or disallowed retail fixture')
const retail=retailDb?operationsHost(plan,surface,retailDb,fixture):null
const agent=surface?appInterface(plan,surface.product,surface.agent,surface.provenance):null
async function requestJSON(req){
 let n=0;const chunks=[]
 for await(const part of req){n+=part.length;if(n>4096)return {tooLarge:true};chunks.push(part)}
 return {body:JSON.parse(Buffer.concat(chunks).toString('utf8'))}
}
const roles=Object.keys(plan.roles)
const principalSpec=process.env.PAC_RETAIL_PRINCIPALS
if(retail&&(!principalSpec||dbPath))throw Error('Retail host needs explicit principals and its own database')
const principals=retail?JSON.parse(principalSpec):null
if(retail&&(!Array.isArray(principals)||principals.length<1||principals.length>64||
 principals.some(a=>!a||typeof a.id!=='string'||!/^[a-zA-Z0-9_-]{3,48}$/.test(a.id)||!Object.hasOwn(plan.roles,a.role)||typeof a.token!=='string'||!/^[a-f0-9]{48}$/.test(a.token))||
 new Set(principals.map(a=>a.id)).size!==principals.length||new Set(principals.map(a=>a.token)).size!==principals.length))throw Error('Invalid retail principals')
if(fixture&&fixture.principals.some(f=>!principals.some(a=>a.id===f.id&&a.role===f.role)))throw Error('Fixture principal binding missing')
const fixed=process.env.PAC_APP_TOKENS
if(dbPath&&!fixed)throw Error('Persistent fixture requires explicit stable fixture credentials')
const tokens=fixed?JSON.parse(fixed):Object.fromEntries(roles.map(role=>[role,randomBytes(24).toString('hex')]))
if(!tokens||Object.keys(tokens).length!==roles.length||roles.some(role=>!Object.hasOwn(tokens,role)||!/^[a-f0-9]{48}$/.test(tokens[role]))||new Set(Object.values(tokens)).size!==roles.length)throw Error('Invalid independent fixture credentials')
const server=createServer(async(req,res)=>{
 const json=(code,v)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v))
 const host='127.0.0.1:'+server.address().port
 if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host))return json(403,{ok:false,code:'ORIGIN_DENIED'})
 if(browserIdentity&&req.method==='POST'&&!req.headers.authorization&&req.headers.origin!=='http://'+host)
  return json(403,{ok:false,code:'ORIGIN_DENIED'})
 if(browserIdentity&&req.url?.startsWith('/auth/'))return browserIdentity.served(req,res,host)
 const record=req.url?.match(/^(\/(?:views\/[a-z][a-z0-9_]{0,31}\/)?record\/)[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/)
 const staticView=viewContent.get(req.url)??viewContent.get(recordViews.get(record?.[1]))
 if(req.method==='GET'&&staticView){
  const {type,data}=staticView
  return res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}).end(data)
 }
 if(mediaProfile&&req.url?.startsWith('/playback/')){
  if(!queryHost||!enableMedia)return json(503,{ok:false,code:'MEDIA_UNAVAILABLE'})
  return queryHost.respond(req,res,host)
 }
 if(commandManifest&&req.url?.startsWith('/commands/')){
  if(!queryHost||!enableCommands)return json(503,{ok:false,code:'COMMAND_UNAVAILABLE'})
  return queryHost.respond(req,res,host)
 }
 if(subscriptionProfile&&req.url?.startsWith('/subscriptions/')){
  if(!queryHost||!subscriptionMode)return json(503,{ok:false,code:'SUBSCRIPTION_UNAVAILABLE'})
  return queryHost.respond(req,res,host)
 }
 if(queryManifest&&req.url?.startsWith('/queries/')){
  if(!queryHost)return json(503,{ok:false,code:'QUERY_STORE_UNAVAILABLE'})
  return queryHost.respond(req,res,host)
 }
 if(surface&&req.method==='GET'&&(['/','/storefront.js','/storefront.css'].includes(req.url)||retail&&['/operations','/operations.js'].includes(req.url))){
  const paths={'/':['index.html','text/html'],'/storefront.js':['storefront.js','text/javascript'],'/storefront.css':['storefront.css','text/css'],'/operations':['operations.html','text/html'],'/operations.js':['operations.js','text/javascript']}
  const [name,type]=paths[req.url],html=readFileSync(new URL('./'+name,import.meta.url),'utf8')
  return res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'"}).end(name==='index.html'?html.replace('<html lang="en">',retail?'<html lang="en" data-connected="true" data-retail="true">':'<html lang="en" data-connected="true">'):html)
 }
 const token=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization??'')?.[1]
 const actor=token?(retail?principals.find(a=>timingSafeEqual(Buffer.from(token),Buffer.from(a.token))):(()=>{const role=roles.find(r=>timingSafeEqual(Buffer.from(token),Buffer.from(tokens[r])));return role?{role,id:role}:null})()):null
 const role=actor?.role
 if(!role)return json(401,{ok:false,code:'AUTH_REQUIRED'})
 if(req.method==='GET'&&req.url==='/api/state'){
  const r=retail?retail.state(actor):app.read();return json(r.status??200,r)
 }
 if(retail&&req.method==='GET'&&req.url==='/api/orders'){const r=retail.listed(actor);return json(r.status??200,r)}
 const order=req.url?.match(/^\/api\/orders\/([a-f0-9-]{36})\/actions\/([a-z][a-z0-9_]{0,31})$/)
 if(retail&&req.method==='POST'&&order){
  if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
  try{const p=await requestJSON(req);if(p.tooLarge)return json(413,{ok:false,code:'TOO_LARGE'})
   const r=retail.orderAction(actor,order[1],order[2],p.body);return json(r.ok?200:r.status,r)
  }catch{return json(400,{ok:false,code:'INVALID_ORDER_COMMAND'})}
 }
 if(agent&&req.method==='GET'&&req.url==='/api/capabilities')return json(200,agent.describe(role))
 if(agent&&req.method==='POST'&&req.url==='/api/proposals'){
  if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
  try{const p=await requestJSON(req);if(p.tooLarge)return json(413,{ok:false,code:'TOO_LARGE'})
   const r=agent.propose(role,p.body);return json(r.status,r.body)
  }catch{return json(400,{ok:false,code:'INVALID_CHANGE'})}
 }
 if(surface&&req.method==='POST'&&req.url==='/api/checkout'){
  if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
  try{
   const p=await requestJSON(req);if(p.tooLarge)return json(413,{ok:false,code:'TOO_LARGE'})
   const r=retail?retail.checkout(actor,p.body):app.checkout(actor,surface.product,p.body)
   return json(r.ok?200:r.status,r)
  }catch{return json(500,{ok:false,code:'CHECKOUT_UNAVAILABLE'})}
 }
 const action=/^\/api\/actions\/([a-z][a-z0-9_]{0,31})$/.exec(req.url)?.[1]
 if(req.method!=='POST'||!action)return json(404,{ok:false,code:'NOT_FOUND'})
 if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
 try{
  const p=await requestJSON(req);if(p.tooLarge)return json(413,{ok:false,code:'TOO_LARGE'})
  const r=retail?retail.cart(actor,action,p.body):app.dispatch(actor,action,p.body)
  return json(r.ok?200:r.status,r)
 }catch{return json(400,{ok:false,code:'INVALID_REQUEST'})}
})
server.once('close',()=>{app.close?.();retail?.close();queryHost?.close()})
const fixturePort=process.env.PAC_QUERY_LISTEN_PORT
if(fixturePort&&(!queryHost||!/^[1-9][0-9]{3,4}$/.test(fixturePort)||Number(fixturePort)>65535))throw Error('Invalid bound fixture port')
server.listen(Number(fixturePort??0),'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port,...(!fixed&&!retail&&!browserIdentity?{tokens}:{}),synthetic:true})))
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{queryHost?.stopSubscriptions();queryHost?.stopMedia();server.close()})
