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
const captionRx=/^\/playback\/file\/([a-f0-9]{32})\/captions\/([a-z][a-z0-9_]{0,31})$/;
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
    if(!itemId(name)||!shape(value,['file','sha256'])||!/^[a-z][a-z0-9_.-]{0,63}\.(webm|mkv|vtt)$/.test(value.file)||
      !/^[a-f0-9]{64}$/.test(value.sha256))throw Error('Invalid playback asset');
    const path=realpathSync(join(root,value.file));
    const isVtt=value.file.endsWith('.vtt'), st=statSync(path);
    if(dirname(path)!==root||path!==join(root,value.file)||!st.isFile()||st.size>(isVtt?65536:8388608)||
       sha(readFileSync(path))!==value.sha256)throw Error('Playback asset pin mismatch');
    assets.set(name,{path,sha256:value.sha256,isVtt});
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
    if(!asset||asset.isVtt)return null;
    return {asset,assetId:row[assetAlias],scope:sha(JSON.stringify([spec.id,actorKey(actor),id,asset.sha256]))};
  }
  const trackMeta=x=>({id:x.id,language:x.language,label:x.label});
  function availableTracks(spec,actor,bind){
    const tracks=Object.hasOwn(spec.tracks?.assets??{},bind.assetId)?spec.tracks.assets[bind.assetId]:null;
    if(!tracks)return null;
    const audio=tracks.audio.filter(x=>x.roles.includes(actor.role));
    const captions=tracks.captions.filter(x=>x.roles.includes(actor.role));
    const saved=store.tracks(bind.scope);
    return {audio,captions,selected:{
      audioTrackId:audio.some(x=>x.id===saved?.audioTrackId)?saved.audioTrackId:tracks.defaultAudio,
      captionTrackId:captions.some(x=>x.id===saved?.captionTrackId)?saved.captionTrackId:null}};
  }
  function captionBytes(caption,maxDurationMs){
    if(!caption)return null;
    const source=assets.get(caption.asset);
    if(!source?.isVtt||realpathSync(source.path)!==source.path)throw Error('Caption asset unavailable');
    const st=statSync(source.path);
    if(!st.isFile()||st.size>65536)throw Error('Caption outside profile bounds');
    const bytes=readFileSync(source.path);
    if(bytes.length>65536||sha(bytes)!==source.sha256)throw Error('Caption pin changed');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replaceAll('\r\n','\n').trimEnd();
    const [header,...cues]=raw.split('\n\n');
    if(header!=='WEBVTT'||!cues.length||cues.length>128)throw Error('Invalid caption payload');
    const point=t=>{const [hour,minute,sec]=t.split(':').map(Number);return ((hour*60+minute)*60+sec)*1000;};
    let last=0;
    for(const cue of cues){
      const [time,...body]=cue.split('\n');
      const m=/^([0-9]{2}:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}) --> ([0-9]{2}:[0-5][0-9]:[0-5][0-9]\.[0-9]{3})$/.exec(time);
      if(!m||point(m[1])<last||point(m[1])>=point(m[2])||point(m[2])>maxDurationMs||
         !body.length||body.length>4||body.some(line=>!line||line.length>256||/[<>\p{Cc}]/u.test(line)))
        throw Error('Unsupported timed text');
      last=point(m[1]);
    }
    return {id:caption.id,bytes};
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
      if(!shape(body,instruction==='open'?['id','accept']:['id'],instruction==='open'?['audioTrackId','captionTrackId']:[])||!itemId(body.id))
        return response(400,error('MEDIA_INPUT'));
      const bind=allowed(spec,actor,body.id);
      if(!bind)return forbidden();
      const {asset,scope}=bind;
      const tracks=availableTracks(spec,actor,bind);
      if(instruction==='resume')return response(200,{ok:true,positionMs:store.resume(scope),
        ...(tracks?{tracks:{audio:tracks.audio.map(trackMeta),captions:tracks.captions.map(trackMeta),selected:tracks.selected}}:{})});
      if(spec.delivery.portable!==body.accept)return response(400,error('MEDIA_UNSUPPORTED_CLIENT'));
      if(!tracks&&(Object.hasOwn(body,'audioTrackId')||Object.hasOwn(body,'captionTrackId')))return forbidden();
      let selection,audio,caption;
      if(tracks){
        const audioTrackId=Object.hasOwn(body,'audioTrackId')?body.audioTrackId:tracks.selected.audioTrackId;
        const captionTrackId=Object.hasOwn(body,'captionTrackId')?body.captionTrackId:tracks.selected.captionTrackId;
        audio=tracks.audio.find(x=>x.id===audioTrackId);
        caption=tracks.captions.find(x=>x.id===captionTrackId);
        if(!audio||captionTrackId!==null&&!caption)return forbidden();
        selection={audioTrackId,captionTrackId};
      }
      cleanup();
      if(active.size>=32)return exhaust();
      const cacheKey=asset.sha256+':'+spec.delivery.maxBytes+':'+Boolean(tracks);
      if(!probes.has(cacheKey))probes.set(cacheKey,encoder.probe(asset.path,spec.delivery.maxBytes,Boolean(tracks)));
      const rawSource=await probes.get(cacheKey);
      if(rawSource.durationMs>spec.delivery.maxDurationMs)return exhaust();
      const captions=captionBytes(caption,rawSource.durationMs);
      const rendition=await encoder.prepare(asset,spec.delivery,rawSource,audio);
      const {audioCodecs,...source}=rawSource;
      if(closed||res.destroyed||!authenticate(headers)||allowed(spec,actor,body.id)?.scope!==scope)return forbidden();
      const session=randomBytes(16).toString('hex'),cookie=randomBytes(24).toString('hex'), path='/playback/file/'+session;
      const resumeMs=store.open(scope,session,selection);
      if(resumeMs===null)return exhaust();
      const expires=Date.now()+90_000;
      // The opaque cookie is required in addition to the returned session ID. The
      // stream grant is path-scoped and not the viewer's bearer key or a URL token.
      active.set(session,{cookie,spec,item:body.id,actor:actorKey(actor),headers,scope,expires,rendition,captions});
      res.setHeader('Set-Cookie','pac_media='+cookie+'; Path='+path+'; Max-Age=90; SameSite=Strict; HttpOnly');
      return response(200,{ok:true,session,path,resumeMs,...(selection?{selection}:{}),
        ...(captions?{caption:{...trackMeta(caption),path:path+'/captions/'+caption.id}}:{}),delivery:{mode:rendition.mode,source,output:rendition.output,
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
  function sendCaption(req,res,id,track){
    const session=admittedCookie(req,id);
    if(!session?.captions||track!==session.captions.id)return false;
    const bytes=session.captions.bytes;
    res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','Content-Length':bytes.length,
      'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:bytes);return true;
  }
  function admittedCookie(req,id){
    const s=active.get(id),cookie=req.headers.cookie?.match(/(?:^|; )pac_media=([0-9a-f]{48})(?:;|$)/)?.[1];
    if(!s||!constant(cookie,s.cookie))return null;
    const actor=authenticate(s.headers);
    return actor?admitted(id,actor,s.spec):null;
  }
  function stream(req,res,id){
    const s=admittedCookie(req,id);
    if(!s)return false;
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
        const caption=captionRx.exec(req.url??'');
        if(caption&&['GET','HEAD'].includes(req.method)){
          if(!sendCaption(req,res,caption[1],caption[2]))return send(res,...forbidden());
          return;
        }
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
