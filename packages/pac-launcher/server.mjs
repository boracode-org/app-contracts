import {createServer} from 'node:http'
import {sha256} from './catalog.mjs'
export const seed=[
 {id:'unit-converter',kind:'app',title:'Unit Converter',summary:'Convert kilometers to meters, even offline.',entry:'units.convert'},
 {id:'text-preview-agent',kind:'agent',title:'Text Preview Agent',summary:'Normalize a text preview locally with a deterministic skill.',entry:'text.preview'}
].map(x=>({schema:'pac.package/v1',version:'0.1.0',permissions:[],...x}))
export function publishedFiles(packets=seed){
 const files=new Map()
 const packages=packets.map(p=>{
  const path='pac/v1/packages/'+p.id+'/'+p.version+'.json', raw=Buffer.from(JSON.stringify(p,null,2)+'\n')
  files.set(path,raw)
  const {id,kind,version,title,summary}=p
  return {id,kind,version,title,summary,path,sha256:sha256(raw)}
 })
 files.set('pac/v1/index.json',Buffer.from(JSON.stringify({protocol:'pac.catalog/v1',name:'PAC Reference Catalog',packages},null,2)+'\n'))
 return files
}
export async function serve({port=4316,files=publishedFiles()}={}){
 const server=createServer({requestTimeout:5000,headersTimeout:3000},(req,res)=>{
  const key=(req.url??'').slice(1), body=req.method==='GET'?files.get(key):undefined
  if(!body){res.writeHead(404).end();return}
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body)
 })
 await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok)})
 return {url:'http://127.0.0.1:'+server.address().port+'/',close:()=>new Promise((ok,no)=>server.close(e=>e?no(e):ok()))}
}
