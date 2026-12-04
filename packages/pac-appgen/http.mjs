import {createServer} from 'node:http'
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {sqliteApp} from './sqlite-host.mjs'
import {appInterface} from './agent-interface.mjs'
import {createApp} from './runtime.mjs'
const plan=JSON.parse(readFileSync(new URL('./app.generated.json',import.meta.url),'utf8'))
const dbPath=process.env.PAC_APP_DB
const app=dbPath?sqliteApp(plan,dbPath,createHash('sha256').update(JSON.stringify(plan)).digest('hex')):createApp(plan)
const productFile=new URL('./product.generated.json',import.meta.url)
const surface=existsSync(productFile)?JSON.parse(readFileSync(productFile,'utf8')):null
const agent=surface?appInterface(plan,surface.product,surface.agent,surface.provenance):null
async function requestJSON(req){
 let n=0;const chunks=[]
 for await(const part of req){n+=part.length;if(n>4096)return {tooLarge:true};chunks.push(part)}
 return {body:JSON.parse(Buffer.concat(chunks).toString('utf8'))}
}
const roles=Object.keys(plan.roles)
const fixed=process.env.PAC_APP_TOKENS
if(dbPath&&!fixed)throw Error('Persistent fixture requires explicit stable fixture credentials')
const tokens=fixed?JSON.parse(fixed):Object.fromEntries(roles.map(role=>[role,randomBytes(24).toString('hex')]))
if(!tokens||Object.keys(tokens).length!==roles.length||roles.some(role=>!Object.hasOwn(tokens,role)||!/^[a-f0-9]{48}$/.test(tokens[role]))||new Set(Object.values(tokens)).size!==roles.length)throw Error('Invalid independent fixture credentials')
const server=createServer(async(req,res)=>{
 const json=(code,v)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v))
 const host='127.0.0.1:'+server.address().port
 if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host))return json(403,{ok:false,code:'ORIGIN_DENIED'})
 if(surface&&req.method==='GET'&&['/','/storefront.js','/storefront.css'].includes(req.url)){
  const paths={'/':['index.html','text/html'],'/storefront.js':['storefront.js','text/javascript'],'/storefront.css':['storefront.css','text/css']}
  const [name,type]=paths[req.url],html=readFileSync(new URL('./'+name,import.meta.url),'utf8')
  return res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'"}).end(name==='index.html'?html.replace('<html lang="en">','<html lang="en" data-connected="true">'):html)
 }
 const token=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization??'')?.[1]
 const role=token?roles.find(r=>timingSafeEqual(Buffer.from(token),Buffer.from(tokens[r]))):undefined
 if(!role)return json(401,{ok:false,code:'AUTH_REQUIRED'})
 if(req.method==='GET'&&req.url==='/api/state')return json(200,app.read())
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
   const r=app.checkout({role,id:role},surface.product,p.body)
   return json(r.ok?200:r.status,r)
  }catch{return json(500,{ok:false,code:'CHECKOUT_UNAVAILABLE'})}
 }
 const action=/^\/api\/actions\/([a-z][a-z0-9_]{0,31})$/.exec(req.url)?.[1]
 if(req.method!=='POST'||!action)return json(404,{ok:false,code:'NOT_FOUND'})
 if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
 try{
  const p=await requestJSON(req);if(p.tooLarge)return json(413,{ok:false,code:'TOO_LARGE'})
  const r=app.dispatch({role,id:role},action,p.body)
  return json(r.ok?200:r.status,r)
 }catch{return json(400,{ok:false,code:'INVALID_REQUEST'})}
})
server.once('close',()=>app.close?.())
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port,...(!fixed?{tokens}:{}),synthetic:true})))
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close())
