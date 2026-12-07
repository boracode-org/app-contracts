import {createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {createQueryFetchHandler,createCommandFetchHandler} from './query-http.mjs';
import {createSQLiteQueryEngine} from './query-sqlite.mjs';
import {shape} from './query-runtime.mjs';

const own=(o,k)=>Object.hasOwn(o,k);
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
const validToken=value=>typeof value==='string'&&/^[a-f0-9]{48}$/.test(value);
function boundPrincipals(source,appRoles) {
  if (typeof source!=='string'||source.length>32768) throw Error('Invalid query principals');
  let values;
  try { values=JSON.parse(source); } catch { throw Error('Invalid query principals'); }
  if (!Array.isArray(values)||values.length<1||values.length>64) throw Error('Invalid query principals');
  const principals=[];
  const ids=new Set(), tokens=new Set();
  for (const entry of values) {
    if (!entry||typeof entry!=='object'||Array.isArray(entry)||
        Object.keys(entry).sort().join(',')!=='id,role,tenant,token'||
        !validId(entry.id)||!validId(entry.tenant)||!validId(entry.role)||
        !own(appRoles,entry.role)||!validToken(entry.token)) throw Error('Invalid query principals');
    const key=[entry.tenant,entry.id,entry.role].join('\0');
    if (ids.has(key)||tokens.has(entry.token)) throw Error('Invalid query principals');
    ids.add(key);tokens.add(entry.token);
    principals.push({actor:{id:entry.id,tenant:entry.tenant,role:entry.role},proof:Buffer.from(entry.token,'hex')});
  }
  return principals;
}

export function loadQueryPlan(url,manifest,write=false) {
  const expected=write?'pac.command-plan/v1':'pac.query-plan/v1', kind=write?'command':'query';
  if (manifest.schema!==expected||typeof manifest.sha256!=='string'||
      !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw Error('Invalid '+kind+' artifact binding');
  const bytes=readFileSync(url);
  if(createHash('sha256').update(bytes).digest('hex')!==manifest.sha256)
    throw Error('Generated '+kind+'-plan integrity mismatch');
  const plan=JSON.parse(bytes);
  if(plan.schema!==manifest.schema) throw Error('Generated '+kind+'-plan schema mismatch');
  return plan;
}

function bindCollectionDispatch(source,config,commandPlan,principals,commands,isActive) {
  if(source===undefined)return undefined;
  const fail=()=>{throw Error('Invalid Dapr collection worker binding');};
  if(!config.broker||!config.subscriptionPlan||!commands||typeof source!=='string'||source.length>8192)fail();
  const bindings=JSON.parse(source);
  if(!Array.isArray(bindings)||bindings.length<1||bindings.length>4)fail();
  const seen=new Set(), work=bindings.map(binding=>{
    if(!shape(binding,['command','tenant','workers'])||!validId(binding.command)||!validId(binding.tenant))fail();
    const plan=commandPlan.commands.find(c=>c.name===binding.command)?.collection?.lifecycle;
    const key=binding.command+'\0'+binding.tenant;
    if(plan?.dispatch?.driver!=='dapr_signal'||seen.has(key))fail();
    seen.add(key);
    const steps={expire:plan.expire,reserve:plan.accept,...(plan.payment?{payment:plan.payment.yes}:{})};
    if(!shape(binding.workers,Object.keys(steps)))fail();
    const actors=Object.entries(steps).map(([name,step])=>{
      const id=binding.workers[name];
      if(!validId(id))fail();
      const matches=principals.filter(p=>p.actor.tenant===binding.tenant&&p.actor.id===id&&step.roles.includes(p.actor.role));
      if(matches.length!==1)fail();
      return {principal:matches[0],decision:step.name};
    });
    return {command:binding.command,batch:plan.dispatch.batch,actors};
  });
  let rotate=0;
  return () => {
    let writes=0,remaining=16;
    for(let i=0;i<work.length&&remaining;i++){
      const {command,batch,actors}=work[(rotate+i)%work.length];
      for(const {principal,decision} of actors){
        if(!remaining||!isActive(principal.proof))continue;
        const actor=principal.actor,due=commands.pending(actor,command,{limit:Math.min(batch,remaining)});
        if(!due.ok)continue;
        for(const {id} of due.items){
          remaining--;
          if(commands.resolve(actor,command,{id,decision}).ok)writes++;
        }
      }
    }
    rotate=(rotate+1)%work.length;
    return writes>0;
  };
}

export async function bindQueryHost(plan,appRoles,path,source,commandPlan,config={}) {
  const principals=boundPrincipals(source,appRoles);
  const engine=createSQLiteQueryEngine(plan,path);
  function isActive(proof){
    if(config.revocations){
      try{
        const digests=JSON.parse(readFileSync(config.revocations,'utf8'));
        if(!Array.isArray(digests)||digests.length>64||!digests.every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d))||
          digests.includes(createHash('sha256').update(proof).digest('hex')))return false;
      }catch{return false;} // fixture host fails closed on unreadable revocation registry
    }
    return true;
  }
  function authenticateHeaders(headers){
    if(!headers.has('authorization'))return config.browserIdentity?.authenticate(headers)??null;
    const supplied=/^Bearer ([a-f0-9]{48})$/.exec(headers.get('authorization')??'')?.[1];
    if(!supplied)return null;
    const proof=Buffer.from(supplied,'hex');
    return isActive(proof)?principals.find(entry=>timingSafeEqual(entry.proof,proof))?.actor??null:null;
  }
  const authenticate=request=>authenticateHeaders(request.headers);
  const serve=createQueryFetchHandler(engine,authenticate);
  let commands,write;
  if(commandPlan) {
    try {
      const {createSQLiteCommandEngine}=await import('./command-sqlite.mjs');
      commands=createSQLiteCommandEngine(plan,commandPlan,path);
      write=createCommandFetchHandler(commands,authenticate);
    } catch(error) { engine.close();throw error; }
  }
  let dispatchDue;
  try{dispatchDue=bindCollectionDispatch(config.collectionWorkers,config,commandPlan,principals,commands,isActive);}
  catch(error){commands?.close();engine.close();throw error;}
  let subscriptions;
  if(config.subscriptionPlan){
    try{
      const {bindSubscriptions}=await import('./subscription-host.mjs');
      subscriptions=bindSubscriptions(config.subscriptionPlan,path,engine,authenticateHeaders,{...config,dispatchDue});
    }catch(error){commands?.close();engine.close();throw error;}
  }
  let media;
  if(config.mediaPlan){
    try{
      const {bindPlayback}=await import('./media-host.mjs');
      media=bindPlayback(config.mediaPlan,engine,authenticateHeaders,config.media);
    }catch(error){subscriptions?.close();commands?.close();engine.close();throw error;}
  }
  async function respond(req,res,host) {
    const isWrite=req.url?.startsWith('/commands/');
    try {
      if(req.url?.startsWith('/playback/'))return await media.respond(req,res);
      if(req.url?.startsWith('/subscriptions/'))return await subscriptions.respond(req,res);
      const init={method:req.method,headers:req.headers};
      if(!['GET','HEAD'].includes(req.method)) {
        init.body=Readable.toWeb(req);
        init.duplex='half';
      }
      const result=await (isWrite ? write : serve)(new Request('http://'+host+req.url,init));
      res.writeHead(result.status,Object.fromEntries(result.headers));
      res.end(await result.text());
      if(isWrite&&result.ok)subscriptions?.committed();
    } catch {
      if(res.headersSent) { res.end();return; }
      res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'private, no-store'});
      res.end(JSON.stringify({ok:false,code:isWrite?'COMMAND_UNAVAILABLE':'QUERY_STORE_UNAVAILABLE'}));
    }
  }
  return {respond,stopSubscriptions:()=>subscriptions?.close(),stopMedia:()=>media?.close(),close:()=>{media?.close();subscriptions?.close();commands?.close();engine.close();}};
}
