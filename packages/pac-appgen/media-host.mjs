import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {createReadStream,readFileSync,realpathSync,statSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {shape,validValue} from './query-runtime.mjs';
import {openPlaybackState} from './media-storage.mjs';
import {createMediaEncoder} from './media-ffmpeg.mjs';
const itemId=x=>validValue({type:'id'},x);
const sid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const constant=(a,b)=>typeof a==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const error=(code)=>({ok:false,code});
const response=(status,body)=>[status,body];
const forbidden=()=>response(403,error('MEDIA_DENIED'));
const pathRx=/^\/playback\/([a-z][a-z0-9_]{0,31})\/(resume|open|progress|stop)$/;
const fileRx=/^\/playback\/file\/([a-f0-9]{32})$/;
const RANGE=/^bytes=(\d*)-(\d*)$/;
const int=x=>Number.isSafeInteger(x)&&x>=0;

export function bindPlayback(plan,query,authenticate,config) {
  const root=realpathSync(config.assetRoot);
  if(!statSync(root).isDirectory()||!statSync(config.cacheDirectory).isDirectory())throw Error('Media host requires bound asset/cache directories');
  const assets=new Map(), specs=new Map(plan.profiles.map(p=>[p.id,p])),active=new Map(), probes=new Map();
  if(typeof config.assets!=='string'||config.assets.length>32768)throw Error('Invalid playback assets');
  const manifest=JSON.parse(config.assets);
  if(!manifest||Array.isArray(manifest)||Object.keys(manifest).length<1||Object.keys(manifest).length>24)throw Error('Invalid playback manifest');
  for(const [name,value] of Object.entries(manifest)){
    if(!itemId(name)||!shape(value,['file','sha256'])||!/^[a-z][a-z0-9_.-]{0,63}\.(webm|mkv)$/.test(value.file)||
      !/^[a-f0-9]{64}$/.test(value.sha256))throw Error('Invalid playback asset');
    const path=realpathSync(join(root,value.file));
    if(dirname(path)!==root||path!==join(root,value.file)||statSync(path).size>8388608||
       sha(readFileSync(path))!==value.sha256)throw Error('Playback asset pin mismatch');
    assets.set(name,{path,sha256:value.sha256});
  }
  const encoder=createMediaEncoder(config),store=openPlaybackState(config.state,plan);
  const actorKey=x=>JSON.stringify([x.tenant,x.id,x.role]);
  let closed=false;
  const exhaust=()=>response(503,error('MEDIA_UNAVAILABLE'));
  function allowed(spec,actor,id) {
    if(!spec.roles.includes(actor.role))return null;
    const {query:select,id:alias,asset:assetAlias}=spec.catalog;
    const result=query.run(actor,select,{limit:1,filters:[{field:alias,op:'eq',value:id}]});
    const row=result?.ok&&result.items.find(r=>r[alias]===id), asset=row&&assets.get(row[assetAlias]);
    if(!asset)return null;
    return {asset,scope:sha(JSON.stringify([spec.id,actorKey(actor),id,asset.sha256]))};
  }
  function admitted(id,actor,spec) {
    const s=active.get(id);
    if(!s||s.expires<=Date.now()||s.spec.id!==spec?.id||actorKey(actor)!==s.actor||
       allowed(s.spec,actor,s.item)?.scope!==s.scope||!store.active(s.scope,id))return null;
    return s;
  }
  function cleanup(){
    if(closed)return;
    for(const [id,s] of active)if(s.expires<=Date.now()){store.stop(s.scope,id);active.delete(id);}
  }
  const timer=setInterval(cleanup,5000);timer.unref?.();
  async function dispatch(spec,actor,headers,instruction,body,res) {
    if(instruction==='open'||instruction==='resume'){
      if(!shape(body,instruction==='open'?['id','accept']:['id'])||!itemId(body.id))
        return response(400,error('MEDIA_INPUT'));
      const bind=allowed(spec,actor,body.id);
      if(!bind)return forbidden();
      const {asset,scope}=bind;
      if(instruction==='resume')return response(200,{ok:true,positionMs:store.resume(scope)});
      if(spec.delivery.portable!==body.accept)return response(400,error('MEDIA_UNSUPPORTED_CLIENT'));
      cleanup();
      if(active.size>=32)return exhaust();
      const cacheKey=asset.sha256+':'+spec.delivery.maxBytes;
      if(!probes.has(cacheKey))probes.set(cacheKey,encoder.probe(asset.path,spec.delivery.maxBytes));
      const source=await probes.get(cacheKey);
      if(source.durationMs>spec.delivery.maxDurationMs)return exhaust();
      const rendition=await encoder.prepare(asset,spec.delivery,source);
      if(closed||res.destroyed||!authenticate(headers)||allowed(spec,actor,body.id)?.scope!==scope)return forbidden();
      const session=randomBytes(16).toString('hex'),cookie=randomBytes(24).toString('hex'), path='/playback/file/'+session;
      const resumeMs=store.open(scope,session);
      if(resumeMs===null)return exhaust();
      const expires=Date.now()+90_000;
      // The opaque cookie is required in addition to the returned session ID. The
      // stream grant is path-scoped and not the viewer's bearer key or a URL token.
      active.set(session,{cookie,spec,item:body.id,actor:actorKey(actor),headers,scope,expires,rendition});
      res.setHeader('Set-Cookie','pac_media='+cookie+'; Path='+path+'; Max-Age=90; SameSite=Strict; HttpOnly');
      return response(200,{ok:true,session,path,resumeMs,delivery:{mode:rendition.mode,source,output:rendition.output,
        transcoderStarted:rendition.transcoderStarted,encodeJob:rendition.job}});
    }
    const keys=instruction==='stop'?['session']:['session','sequence','positionMs'];
    if(!shape(body,keys)||!sid(body.session))return response(400,error('MEDIA_INPUT'));
    const s=active.get(body.session);
    if(!s||s.expires<=Date.now()||s.spec.id!==spec.id||actorKey(actor)!==s.actor||
       allowed(spec,actor,s.item)?.scope!==s.scope)return forbidden();
    if(instruction==='stop'){
      store.stop(s.scope,body.session);active.delete(body.session);
      res.setHeader('Set-Cookie','pac_media=; Path=/playback/file/'+body.session+'; Max-Age=0; SameSite=Strict; HttpOnly');
      return response(200,{ok:true,closed:true});
    }
    if(!int(body.positionMs)||body.positionMs>s.rendition.output.durationMs||!int(body.sequence)||body.sequence<1)
      return response(400,error('MEDIA_INPUT'));
    const result=store.progress(s.scope,body.session,body.sequence,body.positionMs);
    return result?response(200,{ok:true,...result}):response(409,error('MEDIA_STALE_CHECKPOINT'));
  }
  function stream(req,res,id){
    const s=active.get(id),cookie=req.headers.cookie?.match(/(?:^|; )pac_media=([0-9a-f]{48})(?:;|$)/)?.[1];
    if(!s||!constant(cookie,s.cookie))return false;
    const actor=authenticate(s.headers);
    if(!actor||!admitted(id,actor,s.spec))return false;
    const {output,path}=s.rendition, size=output.bytes,range=req.headers.range;
    let start=0,end=size-1,status=200;
    const common={'Content-Type':'video/webm','Accept-Ranges':'bytes','Cache-Control':'private, no-store',
      'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
    if(range!==undefined){
      const m=RANGE.exec(range);
      if(m&&(m[1]||m[2])){
        if(!m[1])start=Math.max(0,size-Number(m[2]));
        else {start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
      }
      if(!m||!(m[1]||m[2])||!int(start)||!int(end)||start>=size||start>end){
        res.writeHead(416,{...common,'Content-Range':'bytes */'+size}).end();return true;
      }
      status=206;
      common['Content-Range']='bytes '+start+'-'+end+'/'+size;
    }
    res.writeHead(status,{...common,'Content-Length':end-start+1});
    if(req.method==='HEAD'){res.end();return true;}
    const data=createReadStream(path,{start,end});
    data.on('error',()=>res.destroy());
    res.once('close',()=>data.destroy());
    data.pipe(res);
    return true;
  }
  const send=(res,status,body)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(body));
  return Object.freeze({
    async respond(req,res){
      try{
        const file=fileRx.exec(req.url??'');
        if(file&&['GET','HEAD'].includes(req.method)){
          if(!stream(req,res,file[1]))return send(res,...forbidden());
          return;
        }
        const route=pathRx.exec(req.url??''),spec=route&&specs.get(route[1]);
        if(!spec||req.method!=='POST')return send(res,404,error('MEDIA_NOT_FOUND'));
        const headers=new Headers(req.headers),actor=authenticate(headers);
        if(!actor)return send(res,401,error('AUTH_REQUIRED'));
        if(!spec.roles.includes(actor.role))return send(res,...forbidden());
        if(req.headers['content-type']!=='application/json')return send(res,415,error('JSON_REQUIRED'));
        let bytes=0;const chunks=[];
        for await(const chunk of req){bytes+=chunk.length;if(bytes>2048)return send(res,413,error('MEDIA_INPUT'));chunks.push(chunk);}
        let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{return send(res,400,error('MEDIA_INPUT'));}
        const [status,reply]=await dispatch(spec,actor,headers,route[2],body,res);
        if(!res.destroyed)send(res,status,reply);
      }catch{
        if(!res.destroyed&&!res.headersSent)send(res,...exhaust());
        else if(!res.destroyed)res.end();
      }
    },
    close(){if(closed)return;closed=true;clearInterval(timer);encoder.close();active.clear();store.close();}
  });
}
