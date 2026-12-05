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
  const labels=profile.labels,trackLabels=profile.trackLabels, video=useRef(null),button=useRef(null), generation=useRef(0),sequence=useRef(0), effect=useRef(null);
  const attached=useRef(null),pendingResume=useRef(null),resumeTimer=useRef(null);
  const [session,setSession]=useState(null),[resume,setResume]=useState(0),[message,setMessage]=useState(''),[problem,setProblem]=useState('');
  const [busy,setBusy]=useState(false),[offset,setOffset]=useState(0),[revealed,setRevealed]=useState(false);
  const [tracks,setTracks]=useState(null),[choice,setChoice]=useState(null),[tracksReady,setTracksReady]=useState(!trackLabels);
  function releasePendingResume(){clearTimeout(resumeTimer.current);resumeTimer.current=null;pendingResume.current=null;}
  function closeSession(returnFocus=false){
    generation.current++;effect.current?.abort();effect.current=null;releasePendingResume();
    const current=attached.current;attached.current=null;
    if(current)void send(profile,'stop',token,{session:current},undefined,true).catch(()=>{});
    setSession(null);setBusy(false);setRevealed(false);
    if(returnFocus)requestAnimationFrame(()=>button.current?.focus());
  }
  useEffect(()=>{
    const controller=new AbortController();
    send(profile,'resume',token,{id},controller.signal).then(data=>{
      if(!controller.signal.aborted&&Number.isSafeInteger(data.positionMs)){
        setResume(data.positionMs);setTracks(data.tracks??null);setChoice(data.tracks?.selected??null);setTracksReady(true);
      }
    }).catch(()=>{if(!controller.signal.aborted)setProblem(labels.error);});
    return ()=>{
      controller.abort();effect.current?.abort();releasePendingResume();
      const current=attached.current;attached.current=null;
      if(current)void send(profile,'stop',token,{session:current},undefined,true).catch(()=>{});
    };
  },[id,token]);
  async function start(resuming){
    if(busy||!tracksReady)return;
    closeSession();
    const g=generation.current, controller=new AbortController();effect.current=controller;
    setBusy(true);setProblem('');setMessage(labels.loading);
    try{
      const element=document.createElement('video');
      if(!element.canPlayType('video/webm; codecs="vp8, opus"'))throw Error('Unusable codec');
      const next=await send(profile,'open',token,{id,accept:profile.accept,...(tracks&&choice?choice:{})},controller.signal);
      if(controller.signal.aborted||generation.current!==g)return;
      if(!/^[a-f0-9]{32}$/.test(next.session)||next.path!=='/playback/file/'+next.session||!['direct','transcode'].includes(next.delivery?.mode))
        throw Error('Invalid media authority');
      if(next.caption&&(!/^[a-z][a-z0-9_]{0,31}$/.test(next.caption.id)||
        next.caption.path!==next.path+'/captions/'+next.caption.id))throw Error('Invalid caption authority');
      attached.current=next.session;sequence.current=0;
      setOffset(resuming?next.resumeMs:0);
      setRevealed(!resuming||next.resumeMs===0);setSession({...next,resuming});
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
  function playbackError(){
    releasePendingResume();video.current?.pause();setBusy(false);setProblem(labels.error);setMessage('');
  }
  function ready(element){
    if(!session.resuming||session.resumeMs<=0){
      element.focus();element.play().catch(playbackError);return;
    }
    const target=Math.min(session.resumeMs/1000,Math.max(0,element.duration-0.15));
    pendingResume.current={element,target,generation:generation.current,watching:false};
    resumeTimer.current=setTimeout(()=>{
      if(pendingResume.current?.element===element)playbackError();
    },6500);
    // Keep the video hidden and paused while the decoder seeks. Chromium may
    // present an initial frame at t=0 even though currentTime was set correctly.
    if(Math.abs(element.currentTime-target)<=0.001)finishSeek(element);
    else element.currentTime=target;
  }
  function finishSeek(element){
    const p=pendingResume.current;
    if(!p||p.element!==element||p.watching||element.seeking||
       Math.abs(element.currentTime-p.target)>0.15)return;
    if(typeof element.requestVideoFrameCallback!=='function'){playbackError();return;}
    p.watching=true;
    const present=(_now,frame)=>{
      if(pendingResume.current!==p||generation.current!==p.generation)return;
      if(Math.abs(frame.mediaTime-p.target)>0.25){
        element.requestVideoFrameCallback(present);return;
      }
      releasePendingResume();setRevealed(true);
      setBusy(false);setMessage(session.delivery.mode==='direct'?labels.direct:labels.transcode);
      requestAnimationFrame(()=>{if(video.current===element&&generation.current===p.generation)element.focus();});
    };
    element.requestVideoFrameCallback(present);
    element.play().catch(()=>{if(pendingResume.current===p)playbackError();});
  }
  return <section className="command media-panel" aria-labelledby="media-heading">
    <h3 id="media-heading">{labels.heading}</h3>
    {!session&&<><p className="helper">{resume?labels.ready+' '+time(resume):labels.initial}</p>
      {tracks&&choice&&trackLabels&&<div className="media-track-controls">
        <label>{trackLabels.audio}<select aria-label={trackLabels.audio} value={choice.audioTrackId} disabled={busy}
          onChange={e=>setChoice({...choice,audioTrackId:e.target.value})}>
          {tracks.audio.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label>{trackLabels.captions}<select aria-label={trackLabels.captions} value={choice.captionTrackId??''} disabled={busy}
          onChange={e=>setChoice({...choice,captionTrackId:e.target.value||null})}>
          <option value="">{trackLabels.off}</option>
          {tracks.captions.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      </div>}
      <div className="media-controls">
        <button ref={button} type="button" className="primary" disabled={busy||!tracksReady} onClick={()=>void start(resume>0)}>
          {resume?labels.resume:labels.play}</button>
        {resume>0&&<button type="button" className="secondary" disabled={busy||!tracksReady} onClick={()=>void start(false)}>{labels.restart}</button>}
      </div></>}
    {session&&<>
      <div className="media-show">
        <video aria-label={labels.heading} key={session.session} ref={video} src={session.path} controls muted playsInline
          preload="auto" tabIndex={revealed?0:-1} aria-hidden={!revealed} style={{visibility:revealed?'visible':'hidden'}} onLoadedMetadata={e=>ready(e.currentTarget)}
          onPlaying={()=>{if(!pendingResume.current){setBusy(false);setMessage(session.delivery.mode==='direct'?labels.direct:labels.transcode);}}}
          onTimeUpdate={e=>setOffset(Math.round(e.currentTarget.currentTime*1000))}
          onSeeked={e=>{setOffset(Math.round(e.currentTarget.currentTime*1000));finishSeek(e.currentTarget);}}
          onEnded={()=>setMessage(labels.ready+' '+time(resume))}
          onError={playbackError}>
          {session.caption&&<track kind="captions" src={session.caption.path}
            srcLang={session.caption.language} label={session.caption.label} default
            onLoad={e=>{e.currentTarget.track.mode='showing';}}/>}
        </video>
      </div>
      <label className="media-seek">{labels.seeking} <input aria-label={labels.seeking} type="range" disabled={!revealed}
        min="0" max={Math.max(0,session.delivery.output.durationMs-160)} step="100"
        value={Math.min(offset,session.delivery.output.durationMs-160)}
        onChange={e=>{const next=Number(e.target.value);if(video.current){video.current.currentTime=next/1000;setOffset(next);}}}/></label>
      <div className="media-controls">
        <button type="button" className="primary" disabled={busy||!revealed} onClick={()=>void checkpoint()}>{labels.save}</button>
        <button type="button" className="secondary" onClick={()=>{closeSession(true);setMessage('');}}>{labels.stop}</button>
      </div>
    </>}
    {message&&<p className="helper" role="status">{message}</p>}
    {problem&&<p className="banner error" role="alert">{problem}</p>}
  </section>;
}
