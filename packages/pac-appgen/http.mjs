import {createServer} from 'node:http'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createApp} from './runtime.mjs'
const plan=JSON.parse(readFileSync(new URL('./app.generated.json',import.meta.url),'utf8'))
const app=createApp(plan)
const roles=Object.keys(plan.roles)
const tokens=Object.fromEntries(roles.map(role=>[role,randomBytes(24).toString('hex')]))
const server=createServer(async(req,res)=>{
 const json=(code,v)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v))
 const host='127.0.0.1:'+server.address().port
 if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host))return json(403,{ok:false,code:'ORIGIN_DENIED'})
 const token=/^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization??'')?.[1]
 const role=token?roles.find(r=>timingSafeEqual(Buffer.from(token),Buffer.from(tokens[r]))):undefined
 if(!role)return json(401,{ok:false,code:'AUTH_REQUIRED'})
 if(req.method==='GET'&&req.url==='/api/state')return json(200,app.read())
 const action=/^\/api\/actions\/([a-z][a-z0-9_]{0,31})$/.exec(req.url)?.[1]
 if(req.method!=='POST'||!action)return json(404,{ok:false,code:'NOT_FOUND'})
 if(req.headers['content-type']!=='application/json')return json(415,{ok:false,code:'JSON_REQUIRED'})
 let n=0;const chunks=[]
 try{
  for await(const part of req){n+=part.length;if(n>4096)return json(413,{ok:false,code:'TOO_LARGE'});chunks.push(part)}
  const r=app.dispatch({role,id:role},action,JSON.parse(Buffer.concat(chunks).toString('utf8')))
  return json(r.ok?200:r.status,r)
 }catch{return json(400,{ok:false,code:'INVALID_REQUEST'})}
})
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:server.address().port,tokens,synthetic:true})))
