import {app,BrowserWindow} from 'electron'
import {createReadStream,readdirSync,statSync} from 'node:fs'
import {writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {relative,resolve,extname} from 'node:path'
const site=process.env.PAC_BENCH_DIST, model=process.env.PAC_BENCH_MODEL, receipt=process.env.PAC_BENCH_RECEIPT
if(!site||!model||!receipt)throw Error('Use disposable fixture paths')
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const unprivileged={sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:false}
async function until(fn,limit=100){for(let n=0;n<limit;n++){const x=await fn();if(x)return x;await delay(100)}throw Error('Chromium smoke timed out')}
async function smoke(){
 const files=new Map()
 for(const f of readdirSync(site,{recursive:true})) {
   const p=resolve(site,f);if(statSync(p).isFile())files.set('/'+relative(site,p),p)
 }
 files.set('/model.gguf',model)
 const server=createServer((req,res)=>{
  const p=files.get(req.url);if(!p){res.writeHead(404).end();return}
  const type=({'.wasm':'application/wasm','.js':'text/javascript','.css':'text/css','.html':'text/html'})[extname(p)]??'application/octet-stream'
  res.writeHead(200,{'Content-Type':type,'Content-Length':statSync(p).size,'Cache-Control':'no-store'})
  if(req.method==='HEAD')res.end();else createReadStream(p).pipe(res)
 })
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
 const base='http://127.0.0.1:'+server.address().port
 await app.whenReady()
 const win=new BrowserWindow({show:false,width:1050,height:850,webPreferences:unprivileged})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
 win.webContents.session.webRequest.onBeforeRequest((info,cb)=>{const u=info.url;cb({cancel:!u.startsWith(base+'/')&&!u.startsWith('blob:'+base+'/')&&!u.startsWith('data:')})})
 win.webContents.on('console-message',(_event,details)=>console.error(String(details.message??'').slice(0,1000)))
 try{
  await win.loadURL(base+'/page.html')
  await until(()=>win.webContents.executeJavaScript("Boolean(document.querySelector('h1'))"))
  await win.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(b=>b.textContent==='Lint and compile').click()")
  await until(()=>win.webContents.executeJavaScript("document.querySelector('[role=status]').textContent.includes('Compiled 6')"))
  await win.loadURL(base+'/bench.html')
  const result=await until(async()=>await win.webContents.executeJavaScript("document.body.dataset.done==='yes'&&document.getElementById('result').textContent"),1150)
  const parsed=JSON.parse(result);await writeFile(receipt,JSON.stringify({browser:process.versions.chrome,...parsed},null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify({complete:parsed.complete,loadMs:parsed.loadMs,error:parsed.error,results:parsed.results?.map(r=>({name:r.name,lintAndCompile:r.lintAndCompile,intentOracle:r.intentOracle,ms:r.ms,trace:r.trace}))}))
  app.exit(parsed.complete?0:1)
 }catch(e){try{console.error(await win.webContents.executeJavaScript("document.body.innerText.slice(0,500)"))}catch{}throw e}
}
void smoke().catch(e=>{console.error(e);app.exit(1)})
