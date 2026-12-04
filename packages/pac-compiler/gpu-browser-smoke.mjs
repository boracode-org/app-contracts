import {app,BrowserWindow} from 'electron'
import assert from 'node:assert/strict'
import {createReadStream,statSync} from 'node:fs'
import {writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {resolve,extname,sep} from 'node:path'
const {PAC_GPU_DIST,PAC_GPU_MODEL,PAC_GPU_RECEIPT,PAC_GPU_MODE}=process.env
if(!PAC_GPU_DIST||!PAC_GPU_MODEL||!PAC_GPU_RECEIPT||!['cpu','webgpu','auto'].includes(PAC_GPU_MODE))throw Error('Missing GPU bench settings')
const root=resolve(PAC_GPU_DIST)
const server=createServer((req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname
  const file=path==='/model.gguf'?PAC_GPU_MODEL:resolve(root,'.'+path)
  if(path!=='/model.gguf'&&!file.startsWith(root+sep))return res.writeHead(404).end()
  const type=({'.wasm':'application/wasm','.js':'text/javascript','.css':'text/css','.html':'text/html'})[extname(file)]??'application/octet-stream'
  res.writeHead(200,{'Content-Type':type,'Content-Length':statSync(file).size,'Cache-Control':'no-store'})
  createReadStream(file).pipe(res)
 }catch{res.writeHead(404).end()}
})
async function run(){
 await app.whenReady()
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
 const origin='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 const wc=win.webContents
 wc.setWindowOpenHandler(()=>({action:'deny'}))
 wc.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
 wc.session.webRequest.onBeforeRequest((info,cb)=>cb({cancel:!info.url.startsWith(origin+'/')&&!info.url.startsWith('blob:'+origin+'/')}))
 await win.loadURL(origin+'/gpu-bench.html?backend='+PAC_GPU_MODE)
 let result
 for(let i=0;i<240;i++){
  const raw=await wc.executeJavaScript("document.body.dataset.done==='yes' && document.querySelector('#result').textContent")
  if(raw){result=JSON.parse(raw);break}
  await new Promise(r=>setTimeout(r,250))
 }
 result??={complete:false,error:'Browser benchmark exceeded 60 seconds'}
 if(process.env.PAC_GPU_UI==='1'){
  await wc.loadURL(origin+'/page.html')
  const js=code=>wc.executeJavaScript(code)
  async function until(code){
   for(let i=0;i<240;i++){
    const value=await js(code)
    if(value)return value
    await new Promise(r=>setTimeout(r,100))
   }
   throw Error('UI wait expired: '+await js('document.querySelector("[role=status]")?.textContent'))
  }
  await until('!!document.getElementById("browser-backend")')
  wc.debugger.attach('1.3')
  const {root}=await wc.debugger.sendCommand('DOM.getDocument')
  const {nodeId}=await wc.debugger.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector:'#model'})
  await wc.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[PAC_GPU_MODEL]})
  await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="Check local speed").click()')
  await until('document.querySelector("[role=status]").textContent.includes("speed check finished")')
  assert.match(await js('document.getElementById("active-inference-backend").textContent'),/^CPU WASM/)
  assert.match(await js('document.body.innerText'),/First text in \d+ ms/)
  await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="Draft A2UI and OpenUI").click()')
  await until('document.querySelector("[role=status]").textContent.includes("Projected one approved view")')
  const projection=await js('JSON.parse([...document.querySelectorAll("details pre")][0].textContent)')
  assert.equal(projection.a2ui[1].updateComponents.components.find(x=>x.id==='action').action.event.name,'approve_draft')
  assert.match(projection.openui,/"approve_draft"/)
  await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="Unload model").click()')
  await until('!document.getElementById("browser-backend").disabled')
  await js('const s=document.getElementById("browser-backend");s.value="webgpu";s.dispatchEvent(new Event("change",{bubbles:true}))')
  await js('[...document.querySelectorAll("button")].find(b=>b.textContent==="Check local speed").click()')
  await until('document.querySelector("[role=status]").textContent.includes("Speed check unavailable")')
  result.ui={localFile:true,speedReceipt:true,cpuFallbackLabeled:true,requireGpuRefusesUnavailable:true,modelCopyPinnedActionInBothFormats:true}
 }
 const data={chromium:process.versions.chrome,...result}
 await writeFile(PAC_GPU_RECEIPT,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify(data))
}
void run().then(()=>app.exit(0),e=>{console.error(e);app.exit(1)})
