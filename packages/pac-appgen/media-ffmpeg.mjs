import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {mkdtemp,stat} from 'node:fs/promises';
import {promisify} from 'node:util';
const run=promisify(execFile);
const localEnv={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'};

export function createMediaEncoder({ffmpeg,ffprobe,cacheDirectory}) {
  const active=new AbortController(),cache=new Map();
  let jobs=0,running=0;
  for(const app of [ffmpeg,ffprobe])if(!/^\/[A-Za-z0-9_/.-]+$/.test(app))throw Error('Media adapter requires admitted absolute executable paths');
  async function probe(path,maxBytes,trackProfile=false) {
    const st=await stat(path);
    if(!st.isFile()||st.size<=0||st.size>maxBytes)throw Error('Media bytes outside contract bounds');
    const args=['-v','error','-protocol_whitelist','file','-show_entries','format=format_name,duration:stream=codec_type,codec_name,width,height','-of','json',path];
    const result=JSON.parse((await run(ffprobe,args,{encoding:'utf8',signal:active.signal,timeout:2500,maxBuffer:16384,env:localEnv})).stdout);
    const v=result?.streams?.filter(s=>s.codec_type==='video'),a=result?.streams?.filter(s=>s.codec_type==='audio');
    const durationMs=Math.round(Number(result?.format?.duration)*1000);
    if(!Number.isSafeInteger(durationMs)||durationMs<1000||v?.length!==1||!a?.length||a.length>(trackProfile?4:1)||result.streams.length!==1+a.length||
      v[0].width<1||v[0].width>960||v[0].height<1||v[0].height>540||!Number.isInteger(v[0].width)||!Number.isInteger(v[0].height))
      throw Error('Media tracks outside contract bounds');
    return {video:v[0].codec_name,audio:a[0].codec_name,width:v[0].width,height:v[0].height,format:result.format.format_name,
      durationMs,bytes:st.size,...(trackProfile?{audioCodecs:a.map(x=>x.codec_name)}:{})};
  }
  function portable(data,path){
    return data.video==='vp8'&&data.audio==='opus'&&data.format==='matroska,webm'&&path.endsWith('.webm');
  }
  async function prepare(asset,delivery,source,audio){
    if(!audio&&portable(source,asset.path))return {mode:'direct',path:asset.path,output:source,transcoderStarted:false,job:null};
    if(delivery.fallback!=='webm_vp8_opus'||source.format!=='matroska,webm'||
      !(audio?(['ffv1','vp8'].includes(source.video)&&source.audioCodecs?.[audio.index]===audio.codec):
        source.video==='ffv1'&&source.audio==='pcm_s16le'))
      throw Error('No admitted media delivery format');
    const cacheKey=asset.sha256+':'+delivery.fallback+':'+delivery.maxBytes+':'+(audio?.index??'base');
    if(cache.has(cacheKey)){
      const prepared=await cache.get(cacheKey);
      return {...prepared,transcoderStarted:false};
    }
    if(jobs>=16||running>=1)throw Error('CPU transcode budget unavailable');
    running++; jobs++;
    const n=jobs, work=(async()=>{
      const folder=await mkdtemp(join(cacheDirectory,'media-')), output=join(folder,'rendition.webm');
      const args=['-hide_banner','-loglevel','error','-nostdin','-threads','1','-filter_threads','1','-protocol_whitelist','file',
        '-i',asset.path,'-map','0:v:0','-map','0:a:'+(audio?.index??0),'-c:v','libvpx','-deadline','realtime','-cpu-used','5','-threads','1',
        '-b:v','380k','-pix_fmt','yuv420p','-c:a','libopus','-b:a','48k','-fs',String(delivery.maxBytes),'-f','webm','-n',output];
      await run(ffmpeg,args,{signal:active.signal,timeout:8000,maxBuffer:4096,env:localEnv});
      const verified=await probe(output,delivery.maxBytes);
      if(!portable(verified,output)||Math.abs(verified.durationMs-source.durationMs)>250)
        throw Error('Transcode did not satisfy rendition contract');
      return {mode:'transcode',path:output,output:verified,transcoderStarted:true,job:n};
    })();
    cache.set(cacheKey,work);
    try{return await work;}catch(e){cache.delete(cacheKey);throw e;}finally{running--;}
  }
  return {probe,prepare,close:()=>active.abort()};
}
