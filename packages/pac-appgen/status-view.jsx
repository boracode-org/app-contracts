import {observeProjection} from './subscription-view.mjs';
import React,{useEffect,useRef,useState} from 'react';

const stateFor=(tracking,row)=>{
  const value=row[tracking.state];
  return Object.hasOwn(tracking.states,value)?tracking.states[value]:null;
};
const symbols={pending:'◔',positive:'✓',negative:'−',neutral:'·'};
export function TrackedState({tracking,row,detail=false}) {
  const state=stateFor(tracking,row);
  if(!state)return <p role="alert">{tracking.history.error}</p>;
  return <>
    <span className="tracked-pill" data-tone={state.tone}><span aria-hidden="true">{symbols[state.tone]}</span> {state.label}</span>
    {detail&&<p className="tracked-copy">{state.copy}</p>}
  </>;
}

// History only projects what the existing typed query returns for the current host
// credential. There is no browser-supplied owner, role, job ID or decision hook.
export function StatusHistory({followup,token,version,reload,lock,post,Field,revoke}) {
  const {tracking}=followup, h=tracking.history;
  const [offset,setOffset]=useState(0),[loaded,setLoaded]=useState(null);
  const titleRef=useRef(null);
  function turnPage(next){
    titleRef.current?.focus();
    setOffset(next);
  }
  const [live,setLive]=useState('connecting'), viewVersion=followup.watch?0:version;
  const fresh=loaded?.version===viewVersion&&loaded.offset===offset;
  useEffect(()=>{
    const ctrl=new AbortController();
    const query={limit:h.pageSize,offset};
    const show=data=>{
      if(!Array.isArray(data.items)||data.items.length>h.pageSize||!data.items.every(row=>row&&typeof row[followup.id]==='string')||
         !Number.isSafeInteger(data.count)||data.count<0||
         !(data.nextOffset===null||Number.isSafeInteger(data.nextOffset)&&data.nextOffset>offset))throw Error('Invalid history');
      if(!ctrl.signal.aborted)setLoaded({offset,version:viewVersion,data});
    };
    if(followup.watch)return observeProjection(followup.watch,query,token,{page:show,status:setLive,revoke});
    post(followup.route,query,token,ctrl.signal).then(show).catch(()=>{
      if(!ctrl.signal.aborted)setLoaded({offset,version:viewVersion,error:true});
    });
    return ()=>ctrl.abort();
  },[token,viewVersion,offset]);
  const data=fresh?loaded.data:null, error=fresh&&loaded.error;
  return <section className="tracked-history panel" aria-labelledby="tracking-heading">
    <div className="tracked-bar"><div><h2 id="tracking-heading" ref={titleRef} tabIndex="-1">{h.title}</h2><p>{h.intro}</p></div>
      {followup.watch?<p className="helper" role="status">{live==='live'?'Live updates on':
        live==='reconnecting'?'Reconnecting. Showing the last confirmed view.':'Connecting to live updates…'}</p>:
        <button type="button" className="secondary" disabled={lock} onClick={reload}>{h.refresh}</button>}
    </div>
    <div className="tracked-results" aria-live="polite" aria-busy={!fresh}>
      {!fresh?<p role="status">{h.loading}</p>:error?<p className="helper" role="alert">{h.error}</p>:
        data.items.length===0?<p role="status">{h.empty}</p>:
        <ul className="tracked-list">
          {data.items.map(row=>{
            const id=row[followup.id],caption=row[h.item];
            const title=(typeof caption==='string'&&caption.trim())?caption:h.fallback;
            return <li key={id} className="tracked-item">
              <div className="tracked-item-head"><h3>{title}</h3><TrackedState tracking={tracking} row={row}/></div>
              <p className="tracked-copy">{stateFor(tracking,row)?.copy??''}</p>
              <dl className="facts">
                {followup.fields.filter(field=>field.alias!==tracking.state).map(field=><div key={field.alias}>
                  <dt>{field.label}</dt><dd><Field field={field} row={row}/></dd>
                </div>)}
              </dl>
            </li>;
          })}
        </ul>}
    </div>
    {fresh&&!error&&(offset>0||data?.nextOffset!==null)&&data&&
      <nav className="pager" aria-label={h.title}>
        {offset>0&&<button className="secondary" disabled={lock} onClick={()=>turnPage(Math.max(0,offset-h.pageSize))}>Previous</button>}
        {data.nextOffset!==null&&<button className="secondary" disabled={lock} onClick={()=>turnPage(data.nextOffset)}>Next page</button>}
      </nav>}
  </section>;
}
