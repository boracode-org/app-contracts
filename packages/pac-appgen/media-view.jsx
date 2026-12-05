import React,{useEffect,useRef,useState} from 'react';
const time=ms=>{const seconds=Math.floor(ms/1000);return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
async function send(profile,action,key,body,signal,keepalive=false){
  if(!/^\/playback\/[a-z][a-z0-9_]{0,31}$/.test(profile.route))throw Error('Invalid media binding');
  const response=await fetch(profile.route+'/'+action,{method:'POST',cache:'no-store',credentials:'same-origin',
    keepalive,signal,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('Media request denied');
  return response.json();
}
export function MediaView({profile,token,id}){
  const labels=profile.labels, video=useRef(null),button=useRef(null), generation=useRef(0),sequence=useRef(0), effect=useRef(null);
  const attached=useRef(null);
  const [session,setSession]=useState(null),[resume,setResume]=useState(0),[message,setMessage]=useState(''),[problem,setProblem]=useState('');
  const [busy,setBusy]=useState(false),[offset,setOffset]=useState(0);
  function closeSession(returnFocus=false){
    generation.current++;effect.current?.abort();effect.current=null;
    const current=attached.current;attached.current=null;
    if(current)void send(profile,'stop',token,{session:current},undefined,true).catch(()=>{});
    setSession(null);setBusy(false);
    if(returnFocus)requestAnimationFrame(()=>button.current?.focus());
  }
  useEffect(()=>{
    const controller=new AbortController();
    send(profile,'resume',token,{id},controller.signal).then(data=>{
      if(!controller.signal.aborted&&Number.isSafeInteger(data.positionMs))setResume(data.positionMs);
    }).catch(()=>{if(!controller.signal.aborted)setProblem(labels.error);});
    return ()=>{
      controller.abort();effect.current?.abort();
      const current=attached.current;attached.current=null;
      if(current)void send(profile,'stop',token,{session:current},undefined,true).catch(()=>{});
    };
  },[id,token]);
  async function start(resuming){
    if(busy)return;
    closeSession();
    const g=generation.current, controller=new AbortController();effect.current=controller;
    setBusy(true);setProblem('');setMessage(labels.loading);
    try{
      const element=document.createElement('video');
      if(!element.canPlayType('video/webm; codecs="vp8, opus"'))throw Error('Unusable codec');
      const next=await send(profile,'open',token,{id,accept:profile.accept},controller.signal);
      if(controller.signal.aborted||generation.current!==g)return;
      if(!/^[a-f0-9]{32}$/.test(next.session)||next.path!=='/playback/file/'+next.session||!['direct','transcode'].includes(next.delivery?.mode))
        throw Error('Invalid media authority');
      attached.current=next.session;sequence.current=0;
      setOffset(resuming?next.resumeMs:0);
      setSession({...next,resuming});
    }catch{
      if(!controller.signal.aborted&&generation.current===g){setBusy(false);setProblem(labels.error);setMessage('');}
    }
  }
  async function checkpoint(){
    const current=attached.current,element=video.current,g=generation.current;
    if(!current||!element||element.readyState<2)return;
    const positionMs=Math.min(session.delivery.output.durationMs,Math.max(0,Math.round(element.currentTime*1000)));
    try{
      const r=await send(profile,'progress',token,{session:current,sequence:++sequence.current,positionMs});
      if(generation.current!==g)return;
      if(r.sequence!==sequence.current)return;
      setResume(r.positionMs);setMessage(labels.saved+' '+time(r.positionMs));setProblem('');
    }catch{if(generation.current===g)setProblem(labels.error);}
  }
  function ready(element){
    if(session.resuming&&session.resumeMs>0)element.currentTime=Math.min(session.resumeMs/1000,Math.max(0,element.duration-0.15));
    element.focus();
    element.play().catch(()=>{setBusy(false);setProblem(labels.error);});
  }
  return <section className="command media-panel" aria-labelledby="media-heading">
    <h3 id="media-heading">{labels.heading}</h3>
    {!session&&<><p className="helper">{resume?labels.ready+' '+time(resume):labels.initial}</p>
      <div className="media-controls">
        <button ref={button} type="button" className="primary" disabled={busy} onClick={()=>void start(resume>0)}>
          {resume?labels.resume:labels.play}</button>
        {resume>0&&<button type="button" className="secondary" disabled={busy} onClick={()=>void start(false)}>{labels.restart}</button>}
      </div></>}
    {session&&<>
      <div className="media-show">
        <video aria-label={labels.heading} key={session.session} ref={video} src={session.path} controls muted playsInline
          preload="auto" tabIndex="0" onLoadedMetadata={e=>ready(e.currentTarget)}
          onPlaying={()=>{setBusy(false);setMessage(session.delivery.mode==='direct'?labels.direct:labels.transcode);}}
          onTimeUpdate={e=>setOffset(Math.round(e.currentTarget.currentTime*1000))}
          onSeeked={e=>setOffset(Math.round(e.currentTarget.currentTime*1000))}
          onEnded={()=>setMessage(labels.ready+' '+time(resume))}
          onError={()=>{setBusy(false);setProblem(labels.error);setMessage('');}}/>
      </div>
      <label className="media-seek">{labels.seeking} <input aria-label={labels.seeking} type="range"
        min="0" max={Math.max(0,session.delivery.output.durationMs-160)} step="100"
        value={Math.min(offset,session.delivery.output.durationMs-160)}
        onChange={e=>{const next=Number(e.target.value);if(video.current){video.current.currentTime=next/1000;setOffset(next);}}}/></label>
      <div className="media-controls">
        <button type="button" className="primary" disabled={busy} onClick={()=>void checkpoint()}>{labels.save}</button>
        <button type="button" className="secondary" onClick={()=>{closeSession(true);setMessage('');}}>{labels.stop}</button>
      </div>
    </>}
    {message&&<p className="helper" role="status">{message}</p>}
    {problem&&<p className="banner error" role="alert">{problem}</p>}
  </section>;
}
