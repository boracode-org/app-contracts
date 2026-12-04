import React,{useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {compile,example} from './spec.mjs'
import {runDraft} from './agent.mjs'
import {bindSurfaceCopy} from './surfaces.mjs'
import themes from 'virtual:pac-design-themes'
import './ui.css'
const sample='Make a machine named review. Initial draft, event submit takes draft to review. From review, approve goes to approved and decline goes to declined. Approved and declined are terminal.'
function DesignPreview(){
 const [name,setName]=useState(themes[0].name),[count,setCount]=useState(0)
 const theme=themes.find(t=>t.name===name)
 return <section aria-labelledby="design-heading"><h2 id="design-heading">Portable design preview</h2>
 <p>Two validated DESIGN.md files theme the same React view. Preview clicks never dispatch an app action.</p>
 <label htmlFor="pac-theme">Design theme</label><select id="pac-theme" value={name} onChange={e=>setName(e.target.value)}>{themes.map(t=><option key={t.name}>{t.name}</option>)}</select>
 <div className="theme-preview" data-design-preview="true" style={{...theme.roles.panel,padding:theme.spacingPx,borderRadius:theme.radiusPx}}>
 <h3>Review queue</h3><button style={{...theme.roles['button-primary'],borderRadius:theme.radiusPx}} onClick={()=>setCount(n=>n+1)}>Preview action</button>
 <p aria-live="polite">Preview activations: {count}</p></div></section>
}
function App(){
 const [brief,setBrief]=useState(sample),[code,setCode]=useState(JSON.stringify(example,null,2)),[out,setOut]=useState(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('Compiler ready. The model is not loaded.'),[selected,setSelected]=useState('pac.json')
 const [viewBrief,setViewBrief]=useState('Create a screen titled Review Queue with a button labeled Approve Draft.'),[viewAction,setViewAction]=useState('approve_draft'),[viewResult,setViewResult]=useState(null)
 const engine=useRef(null), local=useRef(null)
 const [backend,setBackend]=useState('auto'),[runtime,setRuntime]=useState(null),[speed,setSpeed]=useState(null)
 const authorized=new Set(['approve_draft','apply_filter','reserve_seat'])
 const ready=async()=>{if(!engine.current){const {openModel}=await import('./model.mjs');engine.current=await openModel({file:local.current?.files?.[0],progress:setStatus,backend});setRuntime(engine.current.runtime)};return engine.current}
 function show(a){setOut(a);setSelected('pac.json');setStatus(a.ok?'Compiled '+Object.keys(a.artifacts).length+' artifacts. TLC and generated tests run separately.':'Validation failed; no artifacts emitted.')}
 async function draft(){
  setBusy(true);setOut(null)
  try{
   await ready()
   setStatus('Model drafting locally. At most two attempts.')
   const r=await runDraft(brief,p=>engine.current.generate(p))
   if(r.ok)setCode(JSON.stringify(r.spec,null,2))
   show(r)
   if(r.ok)setStatus('Draft compiled. Confirm it matches your request before relying on its artifacts.')
  }catch(e){setStatus('Model unavailable: '+e.message)}finally{setBusy(false)}
 }
 async function draftView(){
   setBusy(true);setViewResult(null)
   try{
     const m=await ready()
     setStatus('Drafting a permitted view locally.')
     const raw=await m.draftViewCopy('Return a JSON object with title and label only. Match the requested wording exactly. Brief: '+viewBrief)
     setViewResult(bindSurfaceCopy(JSON.parse(raw),viewAction,authorized))
     setStatus('Projected one approved view to A2UI, OpenUI, and json-render. No action was dispatched.')
   }catch(e){setStatus('View not generated: '+e.message)}finally{setBusy(false)}
 }
 function run(){try{show(compile(JSON.parse(code)))}catch{show({ok:false,diagnostics:[{code:'INVALID_JSON',path:'$'}]})}}
 async function measureSpeed(){
   setBusy(true);setSpeed(null)
   try{
    const started=performance.now(),m=await ready(),readyMs=Math.round(performance.now()-started)
    const {ttftMs,totalMs,tokens}=await m.measure('Write precisely five short numbered facts about clocks; no markdown.',32)
    setSpeed({readyMs,ttftMs,totalMs,tokens})
    setStatus('Local speed check finished. No prompt or timing was uploaded.')
   }catch(e){setStatus('Speed check unavailable: '+e.message)}finally{setBusy(false)}
 }
 async function unload(){if(engine.current){await engine.current.close();engine.current=null;setRuntime(null);setSpeed(null);setStatus('Model unloaded. Compiler remains available.')}}
 return <main><a href="./">PAC lab</a><h1>PAC Compiler Lab</h1><p>Draft a bounded state-machine spec. Reproducible tools, not the model, check it and generate artifacts.</p>
 <section><label htmlFor="brief">Plain-language brief</label><textarea id="brief" maxLength={1000} value={brief} onChange={e=>setBrief(e.target.value)} /><div className="row"><button disabled={busy} onClick={draft}>Draft with 350M local model</button><button disabled={busy} onClick={unload}>Unload model</button><button disabled={busy} onClick={measureSpeed}>Check local speed</button></div><p>Optional 229 MB download. Inference stays in this browser. Auto prefers WebGPU; CPU WASM is the fallback. You can supply the pinned GGUF instead. A downloaded model stays available for backend comparisons until you close this tab.</p>
 <label htmlFor="browser-backend">Inference backend</label><select id="browser-backend" value={backend} disabled={busy||!!runtime} onChange={e=>setBackend(e.target.value)}><option value="auto">Auto (WebGPU preferred)</option><option value="webgpu">Require WebGPU</option><option value="cpu">CPU WASM</option></select>
 {runtime&&<p id="active-inference-backend" aria-live="polite">{runtime.backend==='webgpu'?'WebGPU: '+runtime.layers.offloaded+'/'+runtime.layers.total+' layers offloaded':'CPU WASM'+(runtime.reason?' ('+runtime.reason+')':'')}</p>}{speed&&<p>Ready in {speed.readyMs} ms. First text in {speed.ttftMs} ms. {speed.tokens||'Unreported'} tokens in {speed.totalMs} ms.</p>}<label htmlFor="model">Use locally saved GGUF</label><input ref={local} id="model" type="file" accept=".gguf" disabled={busy||!!runtime}/></section>
 <section><label htmlFor="spec">PAC JSON source</label><textarea spellCheck={false} className="code" id="spec" value={code} onChange={e=>setCode(e.target.value)} /><button disabled={busy} onClick={run}>Lint and compile</button></section>
 <section><h2>Agent UI projection</h2><label htmlFor="view">Title and button label</label><textarea id="view" maxLength={500} value={viewBrief} onChange={e=>setViewBrief(e.target.value)} /><label htmlFor="view-action">Pin the action (the model cannot change it)</label><select id="view-action" value={viewAction} disabled={busy} onChange={e=>{setViewAction(e.target.value);setViewResult(null)}}>{[...authorized].map(a=><option key={a}>{a}</option>)}</select><p>This demo never dispatches the action.</p><button disabled={busy} onClick={draftView}>Draft A2UI and OpenUI</button>{viewResult&&<div><h3>{viewResult.intent.title}</h3><button disabled>{viewResult.intent.label}</button><details><summary>Show A2UI, OpenUI and json-render output</summary><pre>{JSON.stringify(viewResult.projections,null,2)}</pre></details></div>}</section>
 <DesignPreview/>
 <p role="status">{status}</p>{out?.ok&&<section><label htmlFor="artifacts">Generated artifact</label><select id="artifacts" value={selected} onChange={e=>setSelected(e.target.value)}>{Object.keys(out.artifacts).map(x=><option key={x}>{x}</option>)}</select><button onClick={()=>{const u=URL.createObjectURL(new Blob([out.artifacts[selected]],{type:'text/plain'}));const a=document.createElement('a');a.href=u;a.download=selected;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}}>Download</button><pre>{out.artifacts[selected]}</pre></section>}
 {out?.diagnostics&&<pre role="alert">{JSON.stringify(out.diagnostics,null,2)}</pre>}
 {out?.trace&&<section><h2>Agent tool receipts</h2><pre>{JSON.stringify(out.trace,null,2)}</pre></section>}<footer>Portable App Contracts · finite-state profile · no shell, no file-write tools</footer></main>
}
createRoot(document.getElementById('root')).render(<App/>)
