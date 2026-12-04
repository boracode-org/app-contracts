import {app,BrowserWindow} from 'electron'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname,resolve,sep} from 'node:path'
import assert from 'node:assert/strict'
const root=resolve(process.env.PAC_DESIGN_DIST)
const server=createServer(async(req,res)=>{
 try{
  const file=resolve(root,'.'+new URL(req.url,'http://localhost').pathname)
  if(!file.startsWith(root+sep))return res.writeHead(404).end()
  const type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[extname(file)]
  if(!type)return res.writeHead(404).end()
  const bytes=await readFile(file)
  res.writeHead(200,{'content-type':type}).end(bytes)
 }catch{res.writeHead(404).end()}
})
async function run(){
 await app.whenReady()
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
 const origin='http://127.0.0.1:'+server.address().port
 const window=new BrowserWindow({show:true,useContentSize:true,width:375,height:760,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 const wc=window.webContents
 wc.on("console-message",(_event,detail)=>console.error(detail.message))
 wc.on("did-fail-load",(_event,code,desc,url)=>console.error({code,desc,url}))
 wc.setWindowOpenHandler(()=>({action:'deny'}))
 wc.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
 wc.session.webRequest.onBeforeRequest((info,cb)=>cb({cancel:!info.url.startsWith(origin+'/')}))
 const js=x=>wc.executeJavaScript(x)
 await window.loadURL(origin+'/page.html')
 wc.debugger.attach("1.3")
 await wc.debugger.sendCommand("Emulation.setDeviceMetricsOverride",{width:375,height:760,deviceScaleFactor:1,mobile:false})
 for(let i=0;i<50&&!(await js("!!document.querySelector('[data-design-preview]')"));i++)await new Promise(r=>setTimeout(r,50))
 const colors=()=>js("Array.from(document.querySelectorAll('[data-design-preview],[data-design-preview] button'), e=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).color])")
 assert.deepEqual(await colors(),[['rgb(246, 244, 236)','rgb(24, 39, 33)'],['rgb(23, 61, 53)','rgb(255, 255, 255)']])
 await js("document.querySelector('#pac-theme').focus()")
 wc.focus()
 wc.sendInputEvent({type:'keyDown',keyCode:'Tab'})
 wc.sendInputEvent({type:'keyUp',keyCode:'Tab'})
 await new Promise(r=>setTimeout(r,120))
 assert.equal(await js("document.activeElement.textContent"),'Preview action')
 assert.equal(await js("getComputedStyle(document.activeElement).outlineWidth"),'3px')
 wc.sendInputEvent({type:'keyDown',keyCode:'Space'})
 wc.sendInputEvent({type:'keyUp',keyCode:'Space'})
 await new Promise(r=>setTimeout(r,120))
 assert.equal(await js("document.querySelector('[data-design-preview] [aria-live]').textContent"),'Preview activations: 1')
 await js("const s=document.querySelector('#pac-theme');s.value='night';s.dispatchEvent(new Event('change',{bubbles:true}))")
 assert.deepEqual(await colors(),[['rgb(28, 35, 55)','rgb(240, 242, 255)'],['rgb(174, 189, 255)','rgb(19, 26, 49)']])
 assert.equal(await js("document.querySelector('[data-design-preview] [aria-live]').textContent"),'Preview activations: 1')
 assert.equal(await js("innerWidth"),375)
 assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true)
 console.log(JSON.stringify({browser:process.versions.chrome,viewport:375,twoThemes:true,tabFocus:true,spaceActivation:true,counterSurvivesTheme:true,noHorizontalOverflow:true}))
}
void run().then(()=>app.exit(0),e=>{console.error(e);app.exit(1)})
