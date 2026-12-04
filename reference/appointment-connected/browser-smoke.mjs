import {app,BrowserWindow} from 'electron'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const path=process.env.PAC_CONNECTED_DB, receipt=process.env.PAC_CONNECTED_RECEIPT,node=process.env.PAC_NODE
if(!path||!receipt||!node)throw Error('Set fixture database, output and node executable')
const intake=randomBytes(24).toString('hex'),scheduler=randomBytes(24).toString('hex')
const child=spawn(node,[new URL('./serve.mjs',import.meta.url).pathname,path],{env:{...process.env,PAC_FIXTURE_INTAKE:intake,PAC_FIXTURE_SCHEDULER:scheduler},stdio:['ignore','pipe','pipe']})
let raw=''
async function run(){
 const base=await new Promise((resolve,reject)=>{
  child.once('exit',()=>reject(Error('Fixture server exited')))
  child.stdout.on('data',x=>{raw+=x;if(raw.includes('\n'))resolve(JSON.parse(raw.split('\n')[0]).url)})
 })
 await app.whenReady()
 const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
 const wc=win.webContents
 wc.setWindowOpenHandler(()=>({action:'deny'}))
 wc.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
 wc.session.webRequest.onBeforeRequest((info,cb)=>cb({cancel:!info.url.startsWith(base+'/')}))
 const js=code=>wc.executeJavaScript(code)
 async function until(id,part){
  const code='document.getElementById('+JSON.stringify(id)+')?.textContent.includes('+JSON.stringify(part)+')'
  for(let i=0;i<100;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,40))}
  throw Error('Fixture wait failed: '+id+' '+part)
 }
 const set=(id,value)=>js('document.getElementById('+JSON.stringify(id)+').value='+JSON.stringify(value))
 const click=id=>js('document.getElementById('+JSON.stringify(id)+').click()')
 await win.loadURL(base+'/')
 wc.debugger.attach('1.3')
 await wc.debugger.sendCommand('Network.enable')
 await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:375,height:760,deviceScaleFactor:1,mobile:false})
 await set('auth',intake);await click('read');await until('status','Connected.')
 await until('current','draft · r0')
 await click('send');await until('current','awaiting_consent · r1')
 await set('operation','grant');await click('send');await until('current','ready · r2')
 await set('auth',scheduler);await click('read');await until('current','scheduler · case_a · ready · r2')
 await set('operation','schedule')
 await wc.debugger.sendCommand('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
 await click('send');await until('status','No acknowledgement');await until('queued','1 pending')
 await until('current','ready · r2')
 await wc.debugger.sendCommand('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1})
 await win.loadURL(base+'/');await until('queued','1 pending');await until('current','ready · r2')
 await set('auth',scheduler);await click('retry');await until('status','Replayed 1 actions');await until('current','scheduled · r3')
 await until('queued','0 pending')
 await click('retry');await until('status','Replayed 0 actions');await until('current','scheduled · r3')
 assert.equal(await js('innerWidth===375 && document.documentElement.scrollWidth<=375'),true)
 const data={chromium:process.versions.chrome,persistedQueueAcrossReload:true,actualBrowserOfflineEmulated:true,serverConfirmedOnlyAfterReplay:true,replayAfterDrainHadNoSecondEffect:true,viewport:375,noOverflow:true}
 await writeFile(receipt,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify(data))
}
function end(code){child.kill();app.exit(code)}
void run().then(()=>end(0),e=>{console.error(e);end(1)})
