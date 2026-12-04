import React,{useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {compile,example} from './spec.mjs'
import {runDraft} from './agent.mjs'
import './ui.css'
const sample='Make a machine named review. Initial draft, event submit takes draft to review. From review, approve goes to approved and decline goes to declined. Approved and declined are terminal.'
function App(){
 const [brief,setBrief]=useState(sample),[code,setCode]=useState(JSON.stringify(example,null,2)),[out,setOut]=useState(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('Compiler ready. The model is not loaded.'),[selected,setSelected]=useState('pac.json')
 const engine=useRef(null), local=useRef(null)
 function show(a){setOut(a);setSelected('pac.json');setStatus(a.ok?'Compiled '+Object.keys(a.artifacts).length+' artifacts. TLC and generated tests run separately.':'Validation failed; no artifacts emitted.')}
 async function draft(){
  setBusy(true);setOut(null)
  try{
   if(!engine.current){const {openModel}=await import('./model.mjs');engine.current=await openModel({file:local.current?.files?.[0],progress:setStatus})}
   setStatus('Model drafting locally. At most two attempts.')
   const r=await runDraft(brief,p=>engine.current.generate(p))
   if(r.ok)setCode(JSON.stringify(r.spec,null,2))
   show(r)
  }catch(e){setStatus('Model unavailable: '+e.message)}finally{setBusy(false)}
 }
 function run(){try{show(compile(JSON.parse(code)))}catch{show({ok:false,diagnostics:[{code:'INVALID_JSON',path:'$'}]})}}
 async function unload(){if(engine.current){await engine.current.close();engine.current=null;setStatus('Model unloaded. Compiler remains available.')}}
 return <main><a href="./">PAC lab</a><h1>PAC Compiler Lab</h1><p>Draft a bounded state-machine spec. Reproducible tools, not the model, check it and generate artifacts.</p>
 <section><label htmlFor="brief">Plain-language brief</label><textarea id="brief" maxLength={1000} value={brief} onChange={e=>setBrief(e.target.value)} /><div className="row"><button disabled={busy} onClick={draft}>Draft with 350M local model</button><button disabled={busy} onClick={unload}>Unload model</button></div><p>Optional 229 MB download. CPU WASM, single thread. Your brief is not sent to an inference server. You can select the exact GGUF file instead.</p><label htmlFor="model">Use locally saved GGUF</label><input ref={local} id="model" type="file" accept=".gguf" disabled={busy}/></section>
 <section><label htmlFor="spec">PAC JSON source</label><textarea spellCheck={false} className="code" id="spec" value={code} onChange={e=>setCode(e.target.value)} /><button disabled={busy} onClick={run}>Lint and compile</button></section>
 <p role="status">{status}</p>{out?.ok&&<section><label htmlFor="artifacts">Generated artifact</label><select id="artifacts" value={selected} onChange={e=>setSelected(e.target.value)}>{Object.keys(out.artifacts).map(x=><option key={x}>{x}</option>)}</select><button onClick={()=>{const u=URL.createObjectURL(new Blob([out.artifacts[selected]],{type:'text/plain'}));const a=document.createElement('a');a.href=u;a.download=selected;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}}>Download</button><pre>{out.artifacts[selected]}</pre></section>}
 {out?.diagnostics&&<pre role="alert">{JSON.stringify(out.diagnostics,null,2)}</pre>}
 {out?.trace&&<section><h2>Agent tool receipts</h2><pre>{JSON.stringify(out.trace,null,2)}</pre></section>}<footer>Portable App Contracts · finite-state profile · no shell, no file-write tools</footer></main>
}
createRoot(document.getElementById('root')).render(<App/>)
