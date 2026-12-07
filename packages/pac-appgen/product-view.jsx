import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MediaView} from './media-view.jsx';
import {observeProjection} from './subscription-view.mjs';
import {StatusHistory, TrackedState} from './status-view.jsx';

const human=value=>typeof value==='string'&&/^[a-z]+(_[a-z]+)*$/.test(value)?value.replaceAll('_',' ').replace(/^./,x=>x.toUpperCase()):value;
const number=new Intl.NumberFormat('en');
const money=new Map();
function readable(field,row) {
  const value=row[field.alias];
  if(value===null||value===undefined)return 'Not available';
  if(field.format==='money') {
    if(!money.has(field.currency))money.set(field.currency,new Intl.NumberFormat('en',{style:'currency',currency:field.currency}));
    const fmt=money.get(field.currency);
    return fmt.format(value/10**fmt.resolvedOptions().maximumFractionDigits);
  }
  if(field.format==='number')return number.format(value);
  if(field.format==='boolean')return value?'Yes':'No';
  return human(value);
}
function Field({field,row}) {
  return <span className={field.format==='badge'?'badge':field.format==='money'?'amount':undefined}>{readable(field,row)}</span>;
}
const reason={
  AUTH_REQUIRED:'This access key was not accepted.',
  QUERY_DENIED:'This access key cannot view this workspace.',
  COMMAND_DENIED:'You do not have access to every record in this action.',
  COMMAND_STALE:'One of the records changed. Reload the current details before applying the action.',
  COMMAND_KEY_REUSED:'This key already belongs to a different request.',
  COMMAND_TARGET_MISMATCH:'These records are not linked. Choose a matching record.',
};
async function post(path,body,token,signal) {
  if(!/^\/(?:queries\/[a-z][a-z0-9_]{0,31}|commands\/[a-z][a-z0-9_]{0,31}(?:\/(?:revision|resolve))?)$/.test(path))throw Error('Invalid generated binding');
  const response=await fetch(path,{method:'POST',cache:'no-store',credentials:'same-origin',signal,
    headers:{'Content-Type':'application/json',...(token==='oidc-session'?{}:{Authorization:'Bearer '+token})},body:JSON.stringify(body)});
  let data;
  try {data=await response.json();}catch {throw Error('The workspace returned an unreadable reply.');}
  if(!response.ok||!data.ok) {
    const message=(Object.hasOwn(reason,data.code)?reason[data.code]:null)??(String(data.code).startsWith('RULE_')?
      'This action did not meet the record rules: '+human(data.code.slice(5).toLowerCase())+'.':'The workspace could not complete the request.');
    throw Object.assign(Error(message),{status:response.status});
  }
  return data;
}
function Toolbar({labels,token,exit,disabled,connection}) {
  return <header className="top"><div className="top-inner"><div className="brand"><span className="brand-icon" aria-hidden="true">◈</span>{labels.brand}</div>
    {token?<div className="top-actions">{connection&&<span className="live-chip" data-state={connection}
      role="status" title={connection==='reconnecting'?'Showing the last confirmed view':undefined}>
      {connection==='live'?'Live updates on':connection==='reconnecting'?'Reconnecting':'Connecting…'}</span>}
      <button type="button" className="session" disabled={disabled} onClick={exit}>{labels.disconnect}</button></div>:<span className="top-note">Workspace</span>}
  </div></header>;
}
function Hero({labels}) {
  return <section className="hero" aria-labelledby="hero-heading"><div className="hero-content">
    <p className="eyebrow">{labels.eyebrow}</p><h1 id="hero-heading">{labels.title}</h1><p className="intro">{labels.intro}</p>
  </div><div className="hero-art" aria-hidden="true"><i/><i/><i/><i/><span>✦</span></div></section>;
}
function Cards({rows,collection,selectedId,choose,disabled}) {
  return <div className="collection-grid">{rows.map((row,index)=>{
    const id=row[collection.id], name=row[collection.title], initials=String(name);
    const media=collection.media, drawing=media&&Object.hasOwn(media.assets,row[media.field])?media.assets[row[media.field]]:null;
    return <button type="button" className={'card card-tone-'+index%4} key={id} disabled={disabled}
      aria-label={'Inspect '+name} aria-pressed={id===selectedId} onClick={()=>choose(id)}>
      <span className="card-art" aria-hidden="true"><span className="orbit"/><span className="grain"/>
        {drawing?<svg className="drawing" viewBox="0 0 120 88" aria-hidden="true">
          {drawing.map((path,i)=><path d={path} key={i}/>)}
        </svg>:<span className="monogram">{initials[0]?.toUpperCase()??'✦'}</span>}
        <span className="art-index">{String(index+1).padStart(2,'0')}</span>
      </span>
      <span className="card-body"><strong>{name}</strong>{collection.fields.map(field=><span key={field.alias} className="card-value">
        <small>{field.label}</small><Field field={field} row={row}/>
      </span>)}</span>
    </button>;
  })}</div>;
}
function Table({rows,collection,selectedId,choose,disabled}) {
  return <div className="table-wrap"><table><thead><tr><th scope="col">{collection.recordLabel??'Record'}</th>
    {collection.fields.map(field=><th scope="col" key={field.alias}>{field.label}</th>)}</tr></thead>
    <tbody>{rows.map(row=>{
      const id=row[collection.id],name=row[collection.title];
      return <tr key={id} data-selected={id===selectedId}>
        <th scope="row"><button type="button" disabled={disabled} aria-label={'Inspect '+name} aria-pressed={id===selectedId}
          onClick={()=>choose(id)}><strong>{name}</strong>{name!==id&&!collection.fields.some(field=>field.alias===collection.id)&&<small>{id}</small>}</button></th>
        {collection.fields.map(field=><td key={field.alias}><Field field={field} row={row}/></td>)}
      </tr>;
    })}</tbody></table></div>;
}
function CollectionNavigation({config,facets,rows,sections,setSection,sort,setSort,error,reload,disabled}) {
  const {labels}=config;
  return <div className="catalog-navigation">
    {facets.map(facet=><nav key={facet.match} aria-label={facet.labels.heading}>
      <button type="button" className="secondary" aria-pressed={sections[facet.match]==null} disabled={disabled}
        onClick={()=>setSection(facet.match,null)}>{facet.labels.all}</button>
      {(rows[facet.match]??[]).map(row=><button type="button" key={row[facet.id]} className="secondary"
        aria-pressed={sections[facet.match]===row[facet.id]} disabled={disabled}
        onClick={()=>setSection(facet.match,row[facet.id])}>{row[facet.title]}</button>)}
    </nav>)}
    <label className="catalog-sort">{labels.sort}
      <select value={sort} disabled={disabled} onChange={e=>setSort(Number(e.target.value))}>
        {config.sorts.map((s,i)=><option key={s.label} value={i}>{s.label}</option>)}
      </select>
    </label>
    {error&&<div className="banner error" role="alert">{labels.error}
      <button type="button" className="secondary" onClick={reload} disabled={disabled}>{labels.retry}</button></div>}
  </div>;
}
function Receipt({value,focus,label,readback,followup,readError,reload,lock}) {
  const tracking=followup?.tracking, headline=tracking?followup.label:label;
  return <div className="receipt" ref={focus} tabIndex="-1" role="status" aria-label={headline}>
    <strong>{tracking?headline:'✓ '+headline}</strong>
    {!followup&&<><p>{value.single?'Saved to this workspace':'Committed together'}</p>
      <ul>{Object.entries(value.records).map(([alias,row])=><li key={alias}>{row.id} · revision {row.revision}</li>)}</ul>
    </>}
    {followup&&<section aria-label={followup.label} className="receipt-readback">
      {!tracking&&<h4>{followup.label}</h4>}
      {readError?<p role="alert">{readError}</p>:!readback?<p>Checking the new record…</p>:<>
        {followup.title!==tracking?.state&&<p>{human(readback[followup.title])}</p>}
        {tracking&&<TrackedState tracking={tracking} row={readback} detail/>}
        <dl className="facts">{followup.fields.filter(field=>field.alias!==tracking?.state).map(field=><div key={field.alias}>
          <dt>{field.label}</dt><dd><Field field={field} row={readback}/></dd>
        </div>)}</dl>
      </>}
      {tracking&&!followup.watch&&<button type="button" className="secondary tracked-refresh" disabled={lock} onClick={reload}>{tracking.history.refresh}</button>}
    </section>}
  </div>;
}
function CollectionReview({config,token,reload,revoke}) {
  const [view,setView]=useState(null),[receipt,setReceipt]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef(null), live=useRef(true), title=useRef(null);
  const [cancelled,setCancelled]=useState(false),[closed,setClosed]=useState(false);
  const {labels}=config;
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  useEffect(()=>{if(view||receipt)title.current?.focus();},[view,receipt]);
  async function open() {
    if(busy||request.current)return;
    setBusy(true);setError('');setReceipt(null);setCancelled(false);setClosed(false);
    try{const got=await post(config.route+'/revision',config.reviewedRecord?{[config.reviewedRecord.reference]:config.input[config.reviewedRecord.reference]}:{},token,AbortSignal.timeout(5000)); if(live.current)setView(got);}
    catch(e){if(!live.current)return;if([401,403].includes(e.status))revoke();else setError(e.message);}
    finally{if(live.current)setBusy(false);}
  }
  async function commit(e) {
    e.preventDefault();
    if(busy||!view?.items.length)return;
    setBusy(true);setError('');
    request.current??={snapshot:view.snapshot,key:crypto.randomUUID(),input:config.input};
    try{
      const got=await post(config.route,request.current,token,AbortSignal.timeout(5000));
      if(!live.current)return;
      request.current=null;setReceipt(got);setView(null);reload();
    }catch(e){
      if(!live.current)return;
      if([401,403].includes(e.status)){revoke();return;}
      if(e.status&&e.status<500){request.current=null;setView(null);setError(e.message);}
      else setError(labels.pending);
    }finally{if(live.current)setBusy(false);}
  }
  async function cancel() {
    if(busy||closed||cancelled||!receipt||!config.cancel)return;
    setBusy(true);setError('');
    try{
      await post(config.route+'/resolve',{id:receipt.id,decision:config.cancel.decision},token,AbortSignal.timeout(5000));
      if(live.current){setCancelled(true);title.current?.focus();reload();}
    }catch(e){
      if(!live.current)return;
      if([401,403].includes(e.status)){revoke();return;}
      if(e.status===409)setClosed(true);
      else setError(config.cancel.labels.uncertain);
    }finally{if(live.current)setBusy(false);}
  }
  return <section className="panel collection-review" aria-labelledby="review-title" aria-busy={busy}>
    <h2 id="review-title" tabIndex="-1" ref={title}>{labels.heading}</h2><p>{labels.copy}</p>
    {error&&<p className="banner error" role="alert">{error}</p>}
    {!request.current&&<button type="button" className="secondary" onClick={open} disabled={busy}>{labels.open}</button>}
    {view&&(!view.items.length?<p role="status">{labels.empty}</p>:<form onSubmit={commit}>
      <ol>{view.items.map(row=><li key={row[config.id]}><dl>{config.fields.map(f=><div key={f.alias}><dt>{f.label}</dt><dd><Field field={f} row={row}/></dd></div>)}</dl></li>)}</ol>
      {config.currency&&<p><strong>{labels.total}: <Field field={{alias:'total',format:'money',currency:config.currency}} row={view}/></strong></p>}
      {config.reviewedRecord&&view.reviewedRecord&&<section aria-label={config.reviewedRecord.label}>
        <h3>{config.reviewedRecord.label}</h3>
        <dl className="facts">{config.reviewedRecord.fields.map(f=><div key={f.alias}><dt>{f.label}</dt><dd><Field field={f} row={view.reviewedRecord}/></dd></div>)}</dl>
      </section>}
      <button className="primary" disabled={busy||!!config.reviewedRecord&&!view.reviewedRecord} type="submit">{request.current?labels.retry:labels.confirm}</button>
    </form>)}
    {receipt&&<div className="receipt"><strong role="status">{cancelled?config.cancel.labels.cancelled:closed?config.cancel.labels.unavailable:labels.saved}</strong>
      <p>{labels.receipt}: {receipt.id}</p>{config.currency&&<p>{labels.total}: <Field field={{alias:'total',format:'money',currency:config.currency}} row={receipt}/></p>}
      {config.receiptLink&&<p><a href={config.receiptLink.href}>{config.receiptLink.label}</a></p>}
      {config.cancel&&!cancelled&&!closed&&<button className="secondary" type="button" onClick={cancel} disabled={busy}>{config.cancel.labels.button}</button>}</div>}
  </section>;
}
function DetailRecords({config,id,token,revoke}){
  const [state,setState]=useState({loading:true}),[attempt,retry]=useState(0),{labels}=config;
  React.useEffect(()=>{
    let active=true;const abort=new AbortController();
    setState({loading:true});
    post(config.route,{filters:[{field:config.parent,op:'eq',value:id}],limit:config.limit},token,
      AbortSignal.any([abort.signal,AbortSignal.timeout(5000)])).then(body=>{
        if(active)setState({items:body.items});
      }).catch(err=>{
        if(!active)return;
        if([401,403].includes(err.status)){revoke();return;}
        setState({error:true});
      });
    return ()=>{active=false;abort.abort();};
  },[config,id,token,attempt]);
  return <section className="receipt-readback" aria-label={labels.heading} aria-busy={!!state.loading}>
    <h3>{labels.heading}</h3>
    {state.loading?<p role="status">{labels.loading}</p>:state.error?<div role="alert">
      <p>{labels.error}</p><button className="secondary" type="button" onClick={()=>retry(i=>i+1)}>{labels.retry}</button>
    </div>:!state.items?.length?<p role="status">{labels.empty}</p>:
      <ul className="order-detail-lines">{state.items.map(row=><li key={row[config.id]}><dl className="facts">{config.fields.map(f=>
        <div key={f.alias}><dt>{f.label}</dt><dd><Field field={f} row={row}/></dd></div>)}</dl></li>)}</ul>}
  </section>;
}
function App({plan,viewPath,recordId,browserIdentity}) {
  const {labels,layout,collection,focus}=plan,action=plan.action??{records:[],controls:[],availability:[]};
  const [token,setToken]=useState(browserIdentity?.authenticated?'oidc-session':''),[keyInput,setKeyInput]=useState(''),[accessError,setAccessError]=useState('');
  const [live,setLive]=useState('connecting');
  const [term,setTerm]=useState(''),[filter,setFilter]=useState(''),[offset,setOffset]=useState(0);
  const nav=collection.navigation;
  const facets=nav?[nav,...(nav.additionalFacets??[])]:[];
  const [facetRows,setFacetRows]=useState({}),[sections,setSections]=useState({}),[sort,setSort]=useState(0);
  const [navError,setNavError]=useState(false),[navVersion,setNavVersion]=useState(0);
  const [items,setItems]=useState([]),[count,setCount]=useState(0),[next,setNext]=useState(null);
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[version,setVersion]=useState(0);
  const [selectedId,setSelectedId]=useState(null),[related,setRelated]=useState({}),[picks,setPicks]=useState({});
  const [linked,setLinked]=useState(null);
  const currentLinked=linked?.token===token&&linked.id===recordId&&linked.version===version?linked:null;
  const [relatedLoading,setRelatedLoading]=useState(false),[relatedError,setRelatedError]=useState('');
  const [form,setForm]=useState({}),[receipt,setReceipt]=useState(null),[actionError,setActionError]=useState('');
  const [saving,setSaving]=useState(false),[retry,setRetry]=useState(false);
  const [lastRead,setLastRead]=useState(null);
  const readVersion=action.followup?.tracking&&!action.followup.watch?version:0;
  const currentRead=lastRead?.receipt===receipt&&lastRead.version===readVersion?lastRead:null;
  const readback=currentRead?.row??null,readError=currentRead?.error??'';
  const request=useRef(null), session=useRef(0);
  const search=useRef(null), heading=useRef(null), detail=useRef(null), receiptFocus=useRef(null);
  const selected=items.find(row=>row[collection.id]===selectedId);
  function reload(){setVersion(v=>v+1);}
  function connect(e){
    e.preventDefault();
    setError('');setLinked(null);setSelectedId(null);setItems([]);setOffset(0);setFilter('');setTerm('');
    setFacetRows({});setSections({});setSort(0);setNavError(false);setCount(0);setNext(null);
    setAccessError('');setToken(keyInput.trim());setKeyInput('');
  }
  function exit(){
    session.current++;setToken('');setLinked(null);setItems([]);setRelated({});setSelectedId(null);setError('');
    setFacetRows({});setSections({});setSort(0);setNavError(false);setCount(0);setNext(null);
    setReceipt(null);setLastRead(null);setActionError('');setRetry(false);request.current=null;
  }
  async function disconnect(){
    if(!browserIdentity?.enabled){exit();return;}
    try{
      const response=await fetch('/auth/logout',{method:'POST',credentials:'same-origin',cache:'no-store'});
      if(!response.ok)throw Error('Logout failed');
      exit();
    }catch{setError('Sign-out could not be confirmed. Try again.');}
  }
  function revoke(){
    exit();setAccessError('Your access ended. Reconnect with an active workspace key.');
  }
  function choose(id){
    if(request.current||saving)return;
    if(id===selectedId&&focus.afterSelect==='detail')detail.current?.focus();
    setSelectedId(id);setPicks({});setRelated({});setForm({});setReceipt(null);setActionError('');setRetry(false);
  }
  useEffect(()=>{
    if(!token||recordId)return;
    const ctrl=new AbortController();
    setLoading(true);setError('');
    const filters=[...(collection.predicates??[])];
    if(filter)filters.push({field:collection.search,op:'prefix',value:filter});
    for(const facet of facets)if(sections[facet.match]!=null)filters.push({field:facet.match,op:'eq',value:sections[facet.match]});
    const order=nav?.sorts[sort];
    const requestBody={limit:collection.size,offset,filters,...(order?{sort:[{field:order.field,direction:order.direction}]}:{})};
    const show=page=>{
      if(ctrl.signal.aborted)return;
      setItems(page.items);setCount(page.count);setNext(page.nextOffset);
      setSelectedId(id=>page.items.some(r=>r[collection.id]===id)?id:null);
      setLoading(false);
    };
    if(collection.watch){const stop=observeProjection(collection.watch,requestBody,token,{page:show,status:setLive,revoke});
      return ()=>{ctrl.abort();stop();};}
    post(collection.route,requestBody,token,ctrl.signal).then(show).catch(err=>{
      if(!ctrl.signal.aborted){setError(err.message);setItems([]);setCount(0);setNext(null);}
    }).finally(()=>{if(!ctrl.signal.aborted)setLoading(false);});
    return ()=>ctrl.abort();
  },[token,recordId,offset,filter,sections,sort,collection.watch?0:version]);
  useEffect(()=>{
    if(!token||!recordId)return;
    const ctrl=new AbortController();
    const update=result=>{if(!ctrl.signal.aborted)setLinked({token,id:recordId,version,...result});};
    post(collection.route,{filters:[...(collection.predicates??[]),{field:collection.id,op:'eq',value:recordId}],limit:1},token,
      AbortSignal.any([ctrl.signal,AbortSignal.timeout(5000)])).then(page=>{
        const row=page.items.length===1&&page.items[0][collection.id]===recordId?page.items[0]:null;
        update({row});
      }).catch(err=>{
        if(ctrl.signal.aborted)return;
        if(err.status===401){revoke();return;}
        update(err.status===403||err.status===404?{row:null}:{error:true});
      });
    return ()=>ctrl.abort();
  },[token,recordId,version]);
  useEffect(()=>{
    if(!token||!nav)return;
    const ctrl=new AbortController();
    setNavError(false);
    Promise.allSettled(facets.map(async facet=>{
      const page=await post(facet.route,{limit:facet.size},token,ctrl.signal);
      if(page.nextOffset!==null)throw Error('Collection navigation exceeds the authored limit');
      return [facet.match,page.items];
    })).then(results=>{
      if(ctrl.signal.aborted)return;
      const good=Object.fromEntries(results.filter(x=>x.status==='fulfilled').map(x=>x.value));
      setFacetRows(old=>({...old,...good}));
      setNavError(results.some(x=>x.status==='rejected'));
    });
    return ()=>ctrl.abort();
  },[token,navVersion]);
  useEffect(()=>{
    if(!token)return;
    const next={...sections};
    for(const facet of facets){
      const rows=facetRows[facet.match], id=next[facet.match];
      if(rows&&id!=null&&!rows.some(r=>r[facet.id]===id))delete next[facet.match];
    }
    if(Object.keys(next).length!==Object.keys(sections).length){resetCatalogSelection();setSections(next);}
  },[token,facetRows,sections]);
  function resetCatalogSelection(){
    setOffset(0);setItems([]);setCount(0);setNext(null);setSelectedId(null);
    setRelated({});setPicks({});setForm({});setReceipt(null);setLastRead(null);
    setLoading(true);
  }
  function pickSection(match,id){
    const facet=facets.find(f=>f.match===match);
    if(!facet||id===(sections[match]??null)||(id!==null&&!(facetRows[match]??[]).some(row=>row[facet.id]===id)))return;
    resetCatalogSelection();
    setSections(state=>{const next={...state};if(id===null)delete next[match];else next[match]=id;return next;});
  }
  function pickSort(i){
    if(i===sort||!nav?.sorts[i])return;
    resetCatalogSelection();setSort(i);
  }
  useEffect(()=>{
    if(!token||!selected||!action.records.some(r=>r.mode==='related')){setRelatedLoading(false);return;}
    const ctrl=new AbortController();
    setRelatedLoading(true);setRelatedError('');
    Promise.all(action.records.filter(r=>r.mode==='related').map(async r=>{
      const value=selected[r.match.selection];
      if(value===null||value===undefined)return [r.alias,[]];
      const data=await post(r.route,{limit:r.limit,filters:[{field:r.match.field,op:'eq',value}]},token,ctrl.signal);
      return [r.alias,data.items];
    })).then(entries=>{
      setRelated(Object.fromEntries(entries));
      setPicks(previous=>Object.fromEntries(entries.map(([alias,rows])=>{
        const key=action.records.find(x=>x.alias===alias).id;
        return [alias,rows.some(r=>r[key]===previous[alias])?previous[alias]:rows.length===1?rows[0][key]:''];
      })));
    }).catch(err=>{if(!ctrl.signal.aborted){setRelated({});setRelatedError(err.message);}})
      .finally(()=>{if(!ctrl.signal.aborted)setRelatedLoading(false);});
    return ()=>ctrl.abort();
  },[token,selectedId,selected,version]);
  useEffect(()=>{
    if(token)(focus.initial==='search'?search.current:heading.current)?.focus();
  },[token]);
  useEffect(()=>{
    if(selectedId!==null&&focus.afterSelect==='detail')detail.current?.focus();
  },[selectedId]);
  useEffect(()=>{
    if(receipt)(focus.afterApply==='receipt'?receiptFocus.current:detail.current)?.focus();
  },[receipt,selectedId]);
  useEffect(()=>{
    const follow=action.followup,id=receipt?.records?.created?.id;
    if(!follow||!token||!id)return;
    const ctrl=new AbortController();
    const picks={limit:1,filters:[{field:follow.id,op:'eq',value:id}]};
    const show=page=>{
      const row=page.items.find(value=>value[follow.id]===id);
      if(!row){setLastRead({receipt,version:readVersion,error:'The committed record is not visible in this view.'});return;}
      if(!ctrl.signal.aborted)setLastRead({receipt,version:readVersion,row});
    };
    if(follow.watch)return observeProjection(follow.watch,picks,token,{page:show,revoke});
    post(follow.route,picks,token,ctrl.signal).then(show).catch(err=>{if(!ctrl.signal.aborted)setLastRead({receipt,version:readVersion,error:err.message});});
    return ()=>ctrl.abort();
  },[receipt,token,readVersion]);
  const chosen=Object.fromEntries(action.records.map(r=>[r.alias,r.mode==='selection'?selected:
    related[r.alias]?.find(row=>row[r.id]===picks[r.alias])]));
  const missing=action.records.some(r=>!chosen[r.alias]);
  const available=!missing&&action.availability.every(c=>chosen[c.record][c.field]===c.equals);
  async function apply(e){
    e.preventDefault();
    if(saving||loading||(!request.current&&!available))return;
    const authority=session.current;
    setSaving(true);setActionError('');setRetry(false);
    try {
      if(!request.current){
        const input=Object.fromEntries(action.controls.map(c=>{
          if(c.mode==='literal')return [c.name,c.value];
          if(c.mode==='binding')return [c.name,chosen[c.record][c.field]];
          const value=form[c.name]??c.initial??'';
          if(c.mode==='text')return [c.name,value];
          const integer=value===''?NaN:Number(value);
          if(!Number.isSafeInteger(integer)||integer<c.min||integer>c.max)throw Error(c.label+' is outside its valid range.');
          return [c.name,integer];
        }));
        const lookup=Object.fromEntries(action.records.map(r=>[r.alias,{id:chosen[r.alias][r.id]}]));
        if(action.single){
          const {id}=lookup.record;
          const rev=await post(action.route+'/revision',{id},token);
          if(authority!==session.current)return;
          if(rev.id!==id||!Number.isSafeInteger(rev.revision))throw Error('The returned revision does not match this record.');
          request.current={id,revision:rev.revision,key:crypto.randomUUID(),input};
        }else{
          const rev=await post(action.route+'/revision',{records:lookup},token);
          if(authority!==session.current)return;
          if(!Object.keys(lookup).every(k=>rev.records[k]?.id===lookup[k].id&&Number.isSafeInteger(rev.records[k]?.revision)))
            throw Error('The returned revisions do not match the selected records.');
          request.current={records:rev.records,key:crypto.randomUUID(),input};
        }
      }
      const committed=await post(action.route,request.current,token);
      if(authority!==session.current)return;
      setReceipt(action.single?{single:true,records:{record:committed}}:committed);
      request.current=null;reload();
    }catch(err){
      if(authority!==session.current)return;
      if(request.current&&(!err.status||err.status>=500)){
        setRetry(true);
        setActionError('No confirmed reply. Retry sends the same request key without applying it twice.');
      }else{
        request.current=null;setActionError(err.message);
      }
    }finally{setSaving(false);}
  }
  const lock=saving||retry;
  return <><Toolbar labels={labels} token={token} exit={disconnect} disabled={lock&&!browserIdentity?.enabled} connection={collection.watch&&!recordId?live:null}/>
    <main className={'shell shell-'+layout.kind}><Hero labels={labels}/>
    {!token?<section className="signin panel" aria-labelledby="access-title"><h2 id="access-title">{labels.access}</h2>
      <p>{browserIdentity?.enabled?'Sign in to see your authorized workspace.':labels.accessHint}</p>{accessError&&<p className="helper" role="alert">{accessError}</p>}{browserIdentity?.enabled?<a className="primary" href={'/auth/start?return='+encodeURIComponent(globalThis.location.pathname)}>Sign in</a>:<form onSubmit={connect}><label htmlFor="access-key">Workspace access key</label>
        <div className="line"><input id="access-key" type="password" required pattern="[a-f0-9]{48}" autoComplete="off" value={keyInput} onChange={e=>setKeyInput(e.target.value)}/>
          <button type="submit" className="primary">{labels.continue}</button></div></form>}
    </section>:recordId?<section className="detail panel" aria-labelledby="linked-heading">
      <a href={viewPath||'/'}>{collection.detailLink.labels.back}</a>
      <h2 id="linked-heading">{currentLinked?.row?.[collection.title]??labels.detail}</h2>
      {!currentLinked?<p role="status">{labels.loading}</p>:currentLinked.error?<div role="alert">
        <p>{labels.error}</p><button className="secondary" type="button" onClick={reload}>Retry load</button>
      </div>:!currentLinked.row?<p role="status">{collection.detailLink.labels.missing}</p>:<>
        <dl className="facts">{collection.detail.map(field=><div key={field.alias}><dt>{field.label}</dt><dd><Field field={field} row={currentLinked.row}/></dd></div>)}</dl>
        {collection.detailRecord&&<DetailRecords key={'snapshot:'+recordId} config={collection.detailRecord} id={recordId} token={token} revoke={revoke}/>}
        {collection.detailList&&<DetailRecords key={'lines:'+recordId} config={collection.detailList} id={recordId} token={token} revoke={revoke}/>}
      </>}
    </section>:<div className={'content layout-'+layout.kind+(selected?' has-selection':'')+(layout.density?' density-'+layout.density:'')}>
      <section className="collection" aria-labelledby="collection-heading" aria-busy={loading}>
        <div className="collection-bar"><div><p className="section-kicker">WORKSPACE RECORDS</p>
          <h2 ref={heading} tabIndex="-1" id="collection-heading">{labels.collection}</h2></div>
          <form className="search" onSubmit={e=>{e.preventDefault();setOffset(0);setFilter(term.trim());if(term.trim()===filter&&offset===0)reload();}}>
            <label className="sr-only" htmlFor="collection-search">{labels.search}</label>
            <input ref={search} type="search" id="collection-search" maxLength={collection.searchLength} value={term}
              placeholder={labels.search} disabled={lock} onChange={e=>setTerm(e.target.value)}/>
            <button className="secondary" type="submit" disabled={lock}>Search</button>
          </form>
        </div>
        {nav&&<CollectionNavigation config={nav} facets={facets} rows={facetRows} sections={sections}
          setSection={pickSection} sort={sort} setSort={pickSort} error={navError}
          reload={()=>setNavVersion(v=>v+1)} disabled={lock}/>}
        {loading&&<p className="banner loading" role="status">{labels.loading}</p>}
        {error&&<div className="banner error" role="alert"><strong>{labels.error}</strong><p>{error}</p>
          <button className="secondary" type="button" onClick={reload} disabled={lock}>Retry load</button></div>}
        {!loading&&!error&&!items.length&&<div className="banner empty" role="status"><strong>{labels.empty}</strong>
          {filter&&<button className="secondary" type="button" onClick={()=>{setTerm('');setFilter('');setOffset(0);}}>Clear search</button>}</div>}
        {items.length>0&&(layout.kind==='cards'?<Cards rows={items} collection={collection} selectedId={selectedId} choose={choose} disabled={lock}/>:
          <Table rows={items} collection={collection} selectedId={selectedId} choose={choose} disabled={lock}/>)}
        {!!count&&<nav className="pager" aria-label="Collection pages"><span>{offset+1}–{offset+items.length} of {count}</span>
          {offset>0&&<button className="secondary" onClick={()=>setOffset(Math.max(0,offset-collection.size))} disabled={lock}>Previous</button>}
          {next!==null&&<button className="secondary" onClick={()=>setOffset(next)} disabled={lock}>Next page</button>}</nav>}
      </section>
      {(selected||layout.kind==='split')&&<aside className="detail panel" aria-labelledby="detail-heading">
        <p className="section-kicker">{labels.detail}</p>
        <h2 id="detail-heading" ref={detail} tabIndex="-1">{selected?selected[collection.title]:labels.detailEmpty}</h2>
        {selected&&<>
          {collection.detailLink&&<a href={viewPath+'/record/'+selected[collection.id]}>{collection.detailLink.labels.open}</a>}
          <dl className="facts">{collection.detail.map(field=><div key={field.alias}><dt>{field.label}</dt><dd><Field field={field} row={selected}/></dd></div>)}</dl>
          {collection.detailRecord&&<DetailRecords key={'snapshot:'+selected[collection.id]} config={collection.detailRecord} id={selected[collection.id]} token={token} revoke={revoke}/>}
          {collection.detailList&&<DetailRecords key={'lines:'+selected[collection.id]} config={collection.detailList} id={selected[collection.id]} token={token} revoke={revoke}/>}
          {plan.media&&<MediaView key={selected[collection.id]} profile={plan.media} token={token} id={selected[collection.id]}/>}
          {plan.action&&<section className="command" aria-labelledby="command-heading"><h3 id="command-heading">{action.heading}</h3><p>{action.copy}</p>
            {relatedLoading&&<p className="loading" role="status">{labels.loading}</p>}
            {relatedError&&<p className="banner error" role="alert">{relatedError}</p>}
            {!relatedLoading&&!relatedError&&missing&&<p className="helper">{action.empty}</p>}
            {!relatedLoading&&!relatedError&&!missing&&!available&&<p className="helper" role="status">{action.unavailable}</p>}
            <form onSubmit={apply}>
              {action.records.filter(r=>r.mode==='related').map(r=><label key={r.alias}>{r.label}
                <select value={picks[r.alias]??''} disabled={lock||relatedLoading} onChange={e=>setPicks({...picks,[r.alias]:e.target.value})}>
                  <option value="">Choose a record</option>
                  {(related[r.alias]??[]).map(row=><option key={row[r.id]} value={row[r.id]}>
                    {human(row[r.title])} {r.title!==r.id?' · '+row[r.id]:''}
                  </option>)}
                </select></label>)}
              {action.controls.filter(field=>['text','int'].includes(field.mode)).map(field=><label key={field.name}>{field.label}
                <input value={form[field.name]??field.initial??''} disabled={lock}
                  type={field.mode==='int'?'number':'text'} required={field.mode==='int'}
                  min={field.min} max={field.max} step={field.mode==='int'?1:undefined}
                  placeholder={field.placeholder} maxLength={field.maxLength}
                  onChange={e=>setForm({...form,[field.name]:e.target.value})}/></label>)}
              <button type="submit" className="primary" disabled={saving||loading||(!retry&&(!available||relatedLoading||!!relatedError))}>
                {saving?'Applying…':retry?'Retry same request':action.label}</button>
            </form>
            {actionError&&<p className="banner error" role="alert">{actionError}</p>}
            {receipt&&<Receipt value={receipt} focus={receiptFocus} label={action.success} followup={action.followup} readback={readback} readError={readError} reload={reload} lock={lock}/>}
          </section>}
        </>}
        {!selected&&receipt&&<Receipt value={receipt} focus={receiptFocus} label={action.success} followup={action.followup} readback={readback} readError={readError} reload={reload} lock={lock}/>}
      </aside>}
      {layout.kind==='cards'&&!selected&&receipt&&<Receipt value={receipt} focus={receiptFocus} label={action.success} followup={action.followup} readback={readback} readError={readError} reload={reload} lock={lock}/>}
    </div>}
    {token&&plan.review&&<CollectionReview key={token} config={plan.review} token={token} reload={reload} revoke={revoke}/>}
    {token&&action.followup?.tracking&&<StatusHistory followup={action.followup} token={token} version={version} revoke={revoke}
      reload={reload} lock={lock} post={post} Field={Field}/>}
    <footer>{labels.footer} <span>{labels.brand}</span></footer>
    </main></>;
}
const mount=document.getElementById('root'),root=createRoot(mount);
fetch((mount.dataset.view??'')+'/pac.view.json',{cache:'no-store',credentials:'same-origin'}).then(r=>{
  if(!r.ok)throw Error('Workspace not available');
  return r.json();
}).then(async plan=>{
  if(plan.schema!=='pac.view-plan/v1')throw Error('Unsupported workspace profile');
  const viewPath=mount.dataset.view??'',prefix=viewPath+'/record/',path=globalThis.location?.pathname??'';
  const raw=path.startsWith(prefix)?path.slice(prefix.length):'';
  const recordId=plan.collection.detailLink&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(raw)?raw:null;
  const response=await fetch('/auth/session',{cache:'no-store',credentials:'same-origin'});
  const browserIdentity=response.ok?await response.json():null;
  root.render(<App plan={plan} viewPath={viewPath} recordId={recordId} browserIdentity={browserIdentity}/>);
}).catch(()=>root.render(<main className="shell"><h1>Workspace unavailable</h1><p role="alert">Check the compiled view and reconnect.</p></main>));
