import {app,BrowserWindow} from 'electron'
import assert from 'node:assert/strict'
import {createReadStream,statSync} from 'node:fs'
import {readFile,writeFile} from 'node:fs/promises'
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
 if(process.env.PAC_GPU_ENTRY==='appointment'){
  const js=code=>wc.executeJavaScript(code)
  const until=async code=>{
   for(let i=0;i<100;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,60))}
   throw Error('Appointment UI check expired: '+await js('document.querySelector("#action-result")?.textContent'))
  }
  const click=t=>js('[...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(t)+').click()')
  const value=(id,v)=>js('{const e=document.getElementById('+JSON.stringify(id)+');e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("change",{bubbles:true}))}')
  const state=s=>until('document.getElementById("appointment-state")?.textContent==='+JSON.stringify(s))
  const status=s=>until('document.getElementById("action-result")?.textContent.includes('+JSON.stringify(s)+')')
  await win.loadURL(origin+'/appointment.html')
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:375,height:760,deviceScaleFactor:1,mobile:false})
  await until('document.getElementById("fixture-check")?.textContent.includes("22 independent checkpoints passed")')
  await state('Draft')
  await click('Confirm appointment');await status('This role cannot')
  await click('Start intake');await state('Waiting for consent')
  await value('demo-role','scheduler');await click('Confirm appointment');await status('not allowed at this stage')
  await value('demo-role','intake');await click('Grant consent');await state('Ready to schedule')
  await value('demo-role','scheduler');await click('Confirm appointment');await state('Scheduled')
  await until('document.getElementById("booked-visit")?.textContent.includes("Morning")')
  await click('Reschedule');await state('Ready to schedule')
  await until('document.getElementById("booked-visit")?.textContent.includes("No visit scheduled")')
  await value('demo-slot','afternoon');await click('Confirm appointment');await state('Scheduled')
  await until('document.getElementById("booked-visit")?.textContent.includes("Afternoon")')
  await click('Mark complete');await state('Completed')
  await click('Reschedule');await status('not allowed at this stage')
  await click('Test consent bypass')
  await until('document.getElementById("mutant-result")?.textContent.includes("Structural lint passed. Intent check blocked export.")')
  const browser=await js('[...document.querySelectorAll("pre")].map(x=>x.textContent).find(x=>x.includes("pac.intent.receipt/v2"))')
  assert.equal(browser,await readFile(process.env.PAC_INTENT_CLI_RECEIPT,'utf8'))
  assert.equal(await js('innerWidth===375 && document.documentElement.scrollWidth<=375'),true)
  const receipt={chromium:process.versions.chrome,viewportPx:375,noOverflow:true,contactOrCalendarAccess:false,unauthorizedRoleDenied:true,beforeConsentDenied:true,rescheduleThenConfirm:true,terminalReopenDenied:true,structuralMutantBlockedByIntent:true,identicalCliReceipt:true}
  await writeFile(PAC_GPU_RECEIPT,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(receipt))
  return
 }
 if(process.env.PAC_GPU_ENTRY==='intent-ui'){
  const js=code=>wc.executeJavaScript(code)
  const until=async code=>{
   for(let i=0;i<100;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,80))}
   throw Error('Intent UI timeout: '+await js('document.querySelector("[role=status]")?.textContent'))
  }
  const click=text=>js('[...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(text)+').click()')
  await win.loadURL(origin+'/page.html')
  await until('!!document.getElementById("spec")')
  await click('Load review example checks')
  await click('Lint and compile')
  await until('document.querySelector("[role=status]")?.textContent.includes("Supplied intent checks passed")')
  assert.equal(await js('[...document.querySelector("#artifacts").options].some(x=>x.value==="intent-receipt.json")'),true)
  let identicalCliReceipt=false
  if(process.env.PAC_INTENT_CLI_RECEIPT){
   await js('const s=document.getElementById("artifacts");s.value="intent-receipt.json";s.dispatchEvent(new Event("change",{bubbles:true}))')
   await until('document.querySelector("section:has(#artifacts) pre").textContent.includes("pac.intent.receipt/v2")')
   const actual=await js('document.querySelector("section:has(#artifacts) pre").textContent')
   const expected=await readFile(process.env.PAC_INTENT_CLI_RECEIPT,'utf8')
   assert.equal(actual,expected)
   identicalCliReceipt=true
  }
  await js(`const node=document.getElementById('spec'),x=JSON.parse(node.value)
   const a=x.edges.find(y=>y[1]==='approve'), b=x.edges.find(y=>y[1]==='decline')
   ;[a[2],b[2]]=[b[2],a[2]]
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(node,JSON.stringify(x))
   node.dispatchEvent(new Event('input',{bubbles:true}))`)
  await click('Lint and compile')
  await until('document.querySelector("[role=alert]")?.textContent.includes("INTENT_MISMATCH")')
  assert.equal(await js('!!document.querySelector("#artifacts")'),false)
  const receipt={chromium:process.versions.chrome,independentReceiptVisible:true,validMutantBlocked:true,artifactSelectorWithheld:true,identicalCliReceipt}
  await writeFile(PAC_GPU_RECEIPT,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(receipt))
  return
 }
 if(process.env.PAC_GPU_ENTRY==='review-ui'){
  const js=code=>wc.executeJavaScript(code)
  const waitFor=async code=>{
   for(let i=0;i<220;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,140))}
   throw Error('Review UI wait expired: '+await js('document.querySelector("[role=status]")?.textContent'))
  }
  await win.loadURL(origin+'/page.html')
  await waitFor('!!document.getElementById("pac-model-choice")')
  await js('const s=document.getElementById("pac-model-choice");s.value="qwen";s.dispatchEvent(new Event("change",{bubbles:true}))')
  wc.debugger.attach('1.3')
  const {root}=await wc.debugger.sendCommand('DOM.getDocument')
  const {nodeId}=await wc.debugger.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector:'#model'})
  await wc.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[PAC_GPU_MODEL]})
  const button=text=>'[...document.querySelectorAll("button")].find(b=>b.textContent==='+JSON.stringify(text)+').click()'
  const before=await js('document.getElementById("spec").value')
  await js(button('Propose one transition'))
  await waitFor('!!document.getElementById("reviewed-edge")')
  assert.equal(await js('document.getElementById("spec").value'),before)
  assert.match(await js('document.getElementById("reviewed-edge").textContent'),/From: draft.*Event: archive.*To: declined/)
  await js(button('Accept into source'))
  const after=await js('document.getElementById("spec").value')
  assert.deepEqual(JSON.parse(after).edges,[...JSON.parse(before).edges,['draft','archive','declined']])
  await js(button('Lint and compile'))
  await waitFor('document.querySelector("[role=status]").textContent.startsWith("Compiled 6 artifacts")')
  const receipt={chromium:process.versions.chrome,model:'Qwen3.5-0.8B Q4_K_M',backend:'CPU WASM',proposalDidNotMutate:true,acceptAddedExactlyOne:true,compiledSixArtifacts:true}
  await writeFile(PAC_GPU_RECEIPT,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(receipt))
  return
 }
 const hard=process.env.PAC_GPU_ENTRY==='review-hard'
 const reviewed=hard||process.env.PAC_GPU_ENTRY==='review'
 await win.loadURL(origin+(reviewed?(hard?'/review-bench.html?suite=hard':'/review-bench.html'):'/gpu-bench.html?backend='+PAC_GPU_MODE))
 let result
 for(let i=0;i<(hard?720:reviewed?520:240);i++){
  const raw=await wc.executeJavaScript("document.body.dataset.done==='yes' && document.querySelector('#result').textContent")
  if(raw){result=JSON.parse(raw);break}
  await new Promise(r=>setTimeout(r,250))
 }
 result??={complete:false,error:'Browser benchmark exceeded its time budget'}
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
