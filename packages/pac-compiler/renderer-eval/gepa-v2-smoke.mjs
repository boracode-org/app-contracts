import {app,BrowserWindow} from 'electron'
import {createServer} from 'node:http'
import {readdirSync,statSync,createReadStream,readFileSync,writeFileSync} from 'node:fs'
import {join,extname} from 'node:path'
const dir=process.env.PAC_RENDERERS_DIST,out=process.env.PAC_RENDERERS_RECEIPT
async function start(){
 const paths=new Map()
 for(const p of readdirSync(dir,{recursive:true})){const v=join(dir,p);if(statSync(v).isFile())paths.set('/'+p,v)}
 const server=createServer((req,res)=>{
  const p=paths.get(req.url==='/'?'/gepa-v2.html':req.url)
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
 let ready=false
 for(let i=0;i<50;i++){
  if(await w.webContents.executeJavaScript('typeof window.pacQuiz==="function"')){ready=true;break}
  await new Promise(r=>setTimeout(r,50))
 }
 if(!ready)throw Error('Renderer eval page unavailable')
 const cases=JSON.parse(readFileSync(process.env.PAC_RENDERERS_CASES,'utf8'))
 if(!Array.isArray(cases)||!cases.length||cases.length>12)throw Error('Fixture bounds')
 const readings=[]
 for(const item of cases){
  const got=await w.webContents.executeJavaScript('window.pacQuiz('+JSON.stringify(item)+')')
  const {expected,aDOM,oDOM}=got
  const both=expected&&aDOM?.label&&oDOM?.label&&aDOM.button===expected.button&&oDOM.button===expected.button&&aDOM.panel===expected.panel&&oDOM.panel===expected.panel
  readings.push({case:item.fixture.name,kind:item.kind??'oracle',...got,exactDOM:Boolean(both&&got.aReceipt&&got.oReceipt&&got.openUIParsed&&got.correctA2UIVariant&&got.actionDenied)})
 }
 const receipt={browser:process.versions.chrome,readings}
 writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify(receipt))
 app.exit(readings.every(r=>r.exactDOM)?0:1)
}
void start().catch(e=>{console.error(e);app.exit(1)})
