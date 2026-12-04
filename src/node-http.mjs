import http from 'node:http';
import {Readable} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {createSystem,bindSystem,bundles} from './system.mjs';
export function createServer(system=createSystem()){
 return http.createServer({requestTimeout:5000,headersTimeout:5000},async (req,res)=>{
   try {
     if(!/^\/(?!\/)/.test(req.url)) {res.writeHead(400).end();return}
     const body=!['GET','HEAD'].includes(req.method);
     const request=new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,...(body?{body:Readable.toWeb(req),duplex:'half'}:{})});
     const response=await system.fetch(request);
     res.writeHead(response.status,Object.fromEntries(response.headers));
     res.end(Buffer.from(await response.arrayBuffer()));
   }catch{if(!res.headersSent)res.writeHead(500);res.end()}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)createServer(process.argv[2]?bindSystem(bundles[process.argv[2]]):createSystem()).listen(4317,'127.0.0.1',()=>console.error('Synthetic demo listening at http://127.0.0.1:4317'));
