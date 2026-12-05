import {createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {createQueryFetchHandler,createCommandFetchHandler} from './query-http.mjs';
import {createSQLiteQueryEngine} from './query-sqlite.mjs';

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

export async function bindQueryHost(plan,appRoles,path,source,commandPlan,config={}) {
  const principals=boundPrincipals(source,appRoles);
  const engine=createSQLiteQueryEngine(plan,path);
  function authenticateHeaders(headers){
    const supplied=/^Bearer ([a-f0-9]{48})$/.exec(headers.get('authorization')??'')?.[1];
    if(!supplied) return null;
    const proof=Buffer.from(supplied,'hex');
    if(config.revocations){
      try{
        const digests=JSON.parse(readFileSync(config.revocations,'utf8'));
        if(!Array.isArray(digests)||digests.length>64||!digests.every(d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d))||
          digests.includes(createHash('sha256').update(proof).digest('hex')))return null;
      }catch{return null;} // fixture host fails closed on unreadable revocation registry
    }
    return principals.find(entry=>timingSafeEqual(entry.proof,proof))?.actor??null;
  };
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
  let subscriptions;
  if(config.subscriptionPlan){
    try{
      const {bindSubscriptions}=await import('./subscription-host.mjs');
      subscriptions=bindSubscriptions(config.subscriptionPlan,path,engine,authenticateHeaders,config);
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
