import {app,BrowserWindow,protocol,session} from 'electron';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const dir = fileURLToPath(new URL('./',import.meta.url));
const assets = new Map([
 ['/','text/html'],
 ['/smoke.js','text/javascript'],
 ['/worker.js','text/javascript'],
 ['/wasm_exec.js','text/javascript'],
 ['/profile.wasm','application/wasm'],
]);
const bytes = new Map([...assets].map(([key])=>[key,readFileSync(dir+(key==='/'?'index.html':key.slice(1)))]));
const requested=new Set(), blocked=[];
protocol.registerSchemesAsPrivileged([{scheme:'pac',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
async function run() {
 await app.whenReady();
 const origin='pac://browser-test';
 const partition='persist:pac-dapr-browser-isolated-test';
 const requested=new Set();
 session.fromPartition(partition).protocol.handle('pac',(request)=>{
  const url=new URL(request.url);
  const key=url.pathname;
  requested.add(key);
  if(url.host!=='browser-test'||!assets.has(key))return new Response('not found',{status:404});
  return new Response(bytes.get(key),{headers:{
   'Content-Type':assets.get(key),
   'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self'",
   'X-Content-Type-Options':'nosniff',
  }});
 });
 const opts={show:false,webPreferences:{partition,sandbox:true,contextIsolation:true,nodeIntegration:false}};
 const page=new BrowserWindow(opts);
 page.webContents.session.webRequest.onBeforeRequest((d,cb)=>{
  const deny=!d.url.startsWith(origin+'/');
  if(deny)blocked.push(d.url);
  cb({cancel:deny});
 });
 const receipts=[];
 for(const phase of ['write','reload']){
  await page.loadURL(origin+'/?'+phase);
  let result;
  for(let i=0;i<200&&!result;i++){
   result=await page.webContents.executeJavaScript('window.result');
   if(!result)await new Promise(resolve=>setTimeout(resolve,50));
  }
  if(!result||result.error)throw Error(JSON.stringify({phase,result}));
  receipts.push(result);
 }
 const unexpected=[...requested].filter(k=>!assets.has(k)&&k!=='/favicon.ico');
 if(unexpected.length||blocked.length)throw Error(JSON.stringify({blocked,unexpected}));
 const receipt={
  browser:process.versions.chrome, sandbox:!app.commandLine.hasSwitch('no-sandbox'),
  nextDocumentUsesNewWorker:true, transport:'Electron static protocol; no TCP/HTTP server', sameOriginAssets:[...requested].sort(),
  nonOriginAttempts:blocked.length, unexpectedHttpRequests:unexpected, phases:receipts,
 };
 if(process.env.PAC_DAPR_RECEIPT)writeFileSync(process.env.PAC_DAPR_RECEIPT,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(receipt,null,2));
 app.exit(0);
}
void run().catch(err=>{console.error(err);app.exit(1);});
