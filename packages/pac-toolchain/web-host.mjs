import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {admit,execute} from './entry.mjs';
import {diagnostic,exact,fail,has,id,loadBoundedJSON,parseJSON} from './common.mjs';

const key='references/pac-studio/workspace.example.json';
const responseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
const staticRoutes=new Map([['/',['workbench.html','text/html; charset=utf-8']],['/workbench.js',['workbench.js','text/javascript; charset=utf-8']],
  ['/workbench.css',['workbench.css','text/css; charset=utf-8']]]);
const diagnosticCodes=new Set(['PAC_IMPORT_HASH_MISMATCH','PAC_SOURCE_JSON_INVALID','PAC_CONTRACT_INVALID','PAC_RELEASE_POLICY','PAC_SCENARIOS_INVALID',
 'PAC_ARTIFACTS_UNVERIFIED','PAC_GENERATED_TEST_FAILED','PAC_BUILD_FAILED','PAC_SOURCE_CHANGED','COMPILER_PIN_MISMATCH','COMPILER_SOURCE_DRIFT',
 'STUDIO_ROLE_DENIED','STUDIO_GUARD_DENIED','DRAFT_NOT_ADMITTED','PROJECT_NOT_ADMITTED','REQUEST_INVALID','REQUEST_TOO_LARGE','STUDIO_BUSY']);
function safeError(e){
 const x=diagnostic(e);
 return diagnosticCodes.has(x.code)&&!/(?:^|\s)(?:[A-Za-z]:)?\/(?:home|tmp|Users|workspace|var)\//.test(x.message)
   ?x:{code:'STUDIO_FAILED',stage:'workbench',message:'The local compiler could not complete this request.'};
}
async function body(req,cap){
 if(req.headers['content-type']!=='application/json')throw fail('REQUEST_INVALID','Expected JSON request.');
 const chunks=[];let n=0;
 for await(const part of req){n+=part.length;if(n>cap)throw fail('REQUEST_TOO_LARGE','The draft exceeds this workbench request budget.');chunks.push(part);}
 try{return parseJSON(Buffer.concat(chunks));}
 catch{throw fail('REQUEST_INVALID','Malformed JSON request.');}
}
export async function serve(root,ops){
 const plan=parseJSON(await readFile(join(root,'workbench-plan.json')));
 const repo=process.env.PAC_STUDIO_REPO?await realpath(process.env.PAC_STUDIO_REPO):null;
 if(!repo||!process.env.PAC_STUDIO_WORK)throw fail('WORKSPACE_REQUIRED','Set the local checkout and private work directory.');
 const keyPath=process.env.PAC_STUDIO_REGISTRY??key;
 const registry=await loadBoundedJSON(repo,keyPath,65536);
 if(registry.schema!=='pac.studio-workspace/v1'||!registry.projects||!Object.keys(registry.projects).every(id)||
    Object.keys(registry.projects).length>16)throw fail('WORKSPACE_REQUIRED','The local registry is invalid.');
 const projects=Object.keys(registry.projects).sort(), token=randomBytes(24).toString('hex');
 const role=process.env.PAC_STUDIO_PRINCIPAL??'local_developer';
 const actions=new Set(Object.values(plan.actions).map(x=>x.id));
 let origin, busy=false, jobs=0;
 const auth=h=>typeof h==='string'&&/^Bearer [a-f0-9]{48}$/.test(h)&&timingSafeEqual(Buffer.from(h.slice(7)),Buffer.from(token));
 const send=(res,status,data,type='application/json; charset=utf-8')=>res.writeHead(status,{...responseHeaders,'Content-Type':type})
   .end(type.startsWith('application/json')?JSON.stringify(data):data);
 const deny=(res,status,code,message)=>send(res,status,{ok:false,diagnostics:[{code,stage:'workbench',message}]});
 const server=createServer(async(req,res)=>{
  try{
   if(req.headers.host!==origin?.slice(7))return deny(res,403,'ORIGIN_DENIED','Only the local Studio origin may be used.');
   const file=staticRoutes.get(req.url);
   if(req.method==='GET'&&file)return send(res,200,await readFile(join(root,file[0])),file[1]);
   if(!auth(req.headers.authorization))return deny(res,403,'LOCAL_CAPABILITY_REQUIRED','Open the local access link printed by Studio.');
   if(req.method==='GET'&&req.url==='/api/config')return send(res,200,{ok:true,plan,projects});
   if(req.method!=='POST'||req.headers.origin!==origin)return deny(res,403,'ORIGIN_DENIED','Only the local Studio origin may be used.');
   if(!['/api/source','/api/run'].includes(req.url))return deny(res,404,'REQUEST_INVALID','Unknown workbench operation.');
   const x=await body(req,plan.input.maxBytes*6+4096);
   if(!id(x?.project)||!has(registry.projects,x.project))return deny(res,403,'PROJECT_NOT_ADMITTED','This project is not admitted.');
   if(req.url==='/api/source'){
    if(!exact(x,['project']))return deny(res,400,'REQUEST_INVALID','Source input is an admitted project ID only.');
    if(!ops.operations[ops.pipeline[0]]?.roles.includes(role))return deny(res,403,'STUDIO_ROLE_DENIED','This local role cannot read source.');
    const p=await admit(repo,keyPath,x.project);
    return send(res,200,{ok:true,source:new TextDecoder('utf-8',{fatal:true}).decode(p.source.data)});
   }
   const draft=has(x,'draft');
   if(!exact(x,draft?['action','project','draft']:['action','project'])||!actions.has(x.action))
     return deny(res,400,'REQUEST_INVALID','Use a declared action and project; proof and path inputs are not accepted.');
   if(draft&&(!plan.input.editing.includes(x.project)||typeof x.draft!=='string'||!x.draft.isWellFormed()||Buffer.byteLength(x.draft)>plan.input.maxBytes))
     return deny(res,403,'DRAFT_NOT_ADMITTED','This draft is not admitted.');
   if(busy||jobs>=24)return deny(res,429,'STUDIO_BUSY','A workbench operation is already active or the run budget was reached.');
   busy=true;jobs++;
   try{
    const r=await execute(root,ops,{action:x.action,project:x.project},{draft:x.draft});
    if(r.artifact)delete r.artifact.location;
    return send(res,200,r);
   }finally{busy=false;}
  }catch(e){if(!res.headersSent&&!res.destroyed)send(res,400,{ok:false,diagnostics:[safeError(e)]});else if(!res.destroyed)res.end();}
 });
 server.requestTimeout=30000;server.headersTimeout=10000;server.maxHeadersCount=32;
 await new Promise((ready,reject)=>server.listen(0,'127.0.0.1',ready).once('error',reject));
 origin='http://127.0.0.1:'+server.address().port;
 console.log(JSON.stringify({ok:true,local:true,url:origin+'/#'+token}));
}
