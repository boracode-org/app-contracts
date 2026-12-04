import {createServer} from 'node:http'
// Private fixture only. Production requires the host's authentication and scope resolver.
export async function serveFixture({handler,token,session,loseAck=()=>false,down=()=>false}){
 const server=createServer({requestTimeout:4000,headersTimeout:2000},async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  if(req.url!=='/pac/v0/invoke'||req.method!=='POST'||req.headers.authorization!=='Bearer '+token||req.headers.origin){res.writeHead(403).end();return}
  if(req.headers['content-type']!=='application/json'){res.writeHead(415).end();return}
  try {
   let buf=''
   for await(const part of req){buf+=part;if(buf.length>8192){res.writeHead(413).end();return}}
   const r=JSON.parse(buf)
   const result=down()?{state:'unavailable',operation:r.operation,requestId:r.requestId}:await handler.invoke(r,session)
   if(loseAck(result)){res.destroy();return}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
  } catch {if(!res.headersSent)res.writeHead(400);res.end()}
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 return {endpoint:'http://127.0.0.1:'+server.address().port+'/pac/v0/invoke',close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))}
}
