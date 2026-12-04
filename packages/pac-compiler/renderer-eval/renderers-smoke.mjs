import {app,BrowserWindow} from 'electron'
import {createServer} from 'node:http'
import {readdirSync,statSync,createReadStream,writeFileSync} from 'node:fs'
import {join,extname} from 'node:path'
const dir=process.env.PAC_RENDERERS_DIST,out=process.env.PAC_RENDERERS_RECEIPT
async function start(){
 const paths=new Map()
 for(const p of readdirSync(dir,{recursive:true})){const v=join(dir,p);if(statSync(v).isFile())paths.set('/'+p,v)}
 const server=createServer((req,res)=>{
  const p=paths.get(req.url==='/'?'/index.html':req.url)
  if(!p){res.writeHead(404).end();return}
  const type=({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(p)]??'application/octet-stream'
  res.writeHead(200,{'Content-Type':type});createReadStream(p).pipe(res)
 })
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
 const base='http://127.0.0.1:'+server.address().port
 await app.whenReady()
 const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 w.webContents.session.webRequest.onBeforeRequest((d,done)=>done({cancel:!d.url.startsWith(base+'/')}))
 w.webContents.on('console-message',(_event,d)=>console.error(d.message??d))
 await w.loadURL(base)
 for(let n=0;n<75;n++){
  const got=await w.webContents.executeJavaScript('window.pacQuiz?.()')
  if(got){writeFileSync(out,JSON.stringify(got,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(got));app.exit(0);return}
  await new Promise(r=>setTimeout(r,80))
 }
 console.log(await w.webContents.executeJavaScript('document.body.innerHTML.slice(0,1200)'));app.exit(1)
}
void start().catch(e=>{console.error(e);app.exit(1)})
