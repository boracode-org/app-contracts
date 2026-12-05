import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
const cap=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
async function request(path,body){
 const options={headers:{Authorization:'Bearer '+cap},cache:'no-store'};
 if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
 const response=await fetch(path,options);
 return response.json();
}
function Workbench({plan,projects}){
 const l=plan.labels;
 const [project,setProject]=useState(projects[0]??''),[source,setSource]=useState(''),[original,setOriginal]=useState('');
 const [busy,setBusy]=useState(false),[opened,setOpened]=useState(false),[result,setResult]=useState(null);
 const editor=useRef(null),feedback=useRef(null),epoch=useRef(0),running=useRef(false);
 useEffect(()=>{
   let now=++epoch.current;setOpened(false);setSource('');setOriginal('');setResult(null);
   if(!project)return;
   request('/api/source',{project}).then(x=>{
     if(now!==epoch.current)return;
     if(x.ok){setSource(x.source);setOriginal(x.source);setOpened(true);requestAnimationFrame(()=>editor.current?.focus());}
     else setResult(x);
   }).catch(()=>{if(now===epoch.current)setResult({ok:false,diagnostics:[{code:'CONNECTION',message:'The local workbench is not reachable.'}]});});
 },[project]);
 useEffect(()=>{if(result)feedback.current?.focus();},[result]);
 async function run(action){
   if(running.current||!opened)return;
   running.current=true;setBusy(true);setResult(null);
   const now=epoch.current;
   try{
     const body={action,project,...(source!==original?{draft:source}:{})};
     const x=await request('/api/run',body);
     if(now===epoch.current)setResult(x);
   }catch{if(now===epoch.current)setResult({ok:false,diagnostics:[{code:'CONNECTION',message:'The local compiler did not return a receipt.'}]});}
   finally{running.current=false;setBusy(false);}
 }
 return <main><header><p>{l.brand}</p><h1>{l.title}</h1><div>{l.intro}</div></header>
   <div className="workbench"><section className="card" aria-label={l.source}>
     <label htmlFor="project">{l.project}</label><select id="project" value={project} disabled={busy} onChange={e=>setProject(e.target.value)}>
       {projects.map(id=><option key={id}>{id}</option>)}</select>
     <label htmlFor="source">{l.source}</label><textarea id="source" ref={editor} value={source}
       maxLength={plan.input.maxBytes} spellCheck={false} readOnly={busy||!opened||!plan.input.editing.includes(project)}
       onChange={e=>{setSource(e.target.value);setResult(null);}}/>
     <p className="muted">{l.draftOnly}</p><div className="buttons">
       <button className="secondary" disabled={busy||!opened} onClick={()=>void run(plan.actions.validate.id)}>{plan.actions.validate.label}</button>
       <button disabled={busy||!opened} onClick={()=>void run(plan.actions.run.id)}>{plan.actions.run.label}</button>
     </div>
   </section><section className="card" aria-busy={busy} aria-label={l.receipt}>
   {busy?<p role="status">{l.busy}</p>:!result?<p className="muted">{l.idle}</p>:
     result.ok?<div tabIndex="-1" ref={feedback} role="status"><h2>{l.receipt}</h2>
       <p>{result.artifact?.title??result.contract?.app} · {result.state}</p>
       {result.contract&&<p>Source <code>{result.contract.source}</code></p>}
       {result.verification&&<p>{result.verification.passed} of {result.verification.tests} generated tests passed.</p>}
       {result.artifact&&<><h3>{l.artifacts}</h3><p>SHA-256 <code>{result.artifact.sha256}</code></p>
         <ul className="files">{result.artifact.files.map(f=><li key={f.path}><code>{f.path}</code> · {f.bytes} bytes</li>)}</ul></>}
     </div>:<div tabIndex="-1" ref={feedback} role="alert" className="problem"><h2>{l.diagnostics}</h2>
       {result.diagnostics?.map((x,i)=><p key={i}>{x.code}: {x.message}</p>)}
     </div>}
   </section></div></main>;
}
Promise.all([request('/api/config')]).then(([x])=>{
 if(!x.ok)throw Error('denied');
 createRoot(document.getElementById('workbench-root')).render(<Workbench {...x}/>);
}).catch(()=>{document.getElementById('workbench-root').textContent='Open the local access link printed by Studio.';});
