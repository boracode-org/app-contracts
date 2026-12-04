import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {createApp} from './runtime.mjs'
const plan=__PAC_PLAN__
const app=createApp(plan)
const readable=x=>x.replaceAll('_',' ')
function Actions({view,role,run}){
 const active=plan.machine.edges.filter(x=>x[0]===view.state&&plan.actions[x[1]].roles.includes(role))
 return <div className="action-list">{active.length?active.map(([,id])=><Action key={id} id={id} run={run}/>):<p>No actions for this role at this stage.</p>}</div>
}
function Action({id,run}){
 const a=plan.actions[id],fields=Object.entries(a.input)
 return <form onSubmit={e=>{
  e.preventDefault();const data=new FormData(e.currentTarget)
  run(id,Object.fromEntries(fields.map(([k,f])=>[k,f.type==='boolean'?data.has(k):Number(data.get(k))])))
 }}>
 {fields.map(([k,f])=><label key={k}>{readable(k)}<input name={k} type={f.type==='boolean'?'checkbox':'number'} min={f.min} max={f.max} required={f.type!=='boolean'}/></label>)}
 <button>{a.label}</button><span> {plan.services[a.service]}</span>
 </form>
}
function App(){
 const [view,setView]=useState(()=>app.read()),[role,setRole]=useState(Object.keys(plan.roles)[0]),[notice,update]=useState('')
 function run(action,input){
  const r=app.dispatch({id:'preview-'+role,role},action,{key:crypto.randomUUID(),revision:view.revision,input})
  if(r.ok){setView(app.read());update('Committed revision '+r.revision+'.')}else update('Not applied: '+readable(r.code.toLowerCase())+'.')
 }
 return <main><header><p className="eyebrow">PORTABLE APP CONTRACTS · GENERATED PREVIEW</p><h1>{plan.title}</h1><p>{plan.description}</p><aside role="note">Synthetic, in-browser fixture. Roles and payments are simulated; nothing is charged or sent.</aside></header>
 <section aria-label="Current state"><div className="row"><h2>Workflow</h2><span className="pill">{readable(view.state)} · r{view.revision}</span></div><div className="facts">{Object.entries(plan.fields).map(([k,f])=><article key={k}><span>{f.label}</span><strong>{typeof view.fields[k]==='boolean'?(view.fields[k]?'Yes':'No'):view.fields[k]}</strong></article>)}</div></section>
 <section><h2>Run the next action</h2><label>Simulate role <select id="role" value={role} onChange={e=>setRole(e.target.value)}>{Object.entries(plan.roles).map(([k,r])=><option key={k} value={k}>{r}</option>)}</select></label><Actions view={view} role={role} run={run}/><p role="status" id="status">{notice}</p></section>
 <section><h2>Integration events</h2>{view.events.length?<ol id="timeline">{view.events.map(e=><li key={e.revision}><strong>{readable(e.type)}</strong> <span>{plan.services[e.service]} · r{e.revision}</span></li>)}</ol>:<p id="timeline">No actions committed yet.</p>}</section>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
