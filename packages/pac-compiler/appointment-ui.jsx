import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import spec from '../../examples/appointment-intake/pac.json'
import checks from '../../examples/appointment-intake/intent.json?raw'
import {compile} from './spec.mjs'
import {guardCompilation} from './intent-check.mjs'
import {appointmentStep,bypassConsent,initialAppointment,services,slots} from './appointment.mjs'
import './ui.css'
const labels={draft:'Draft',awaiting_consent:'Waiting for consent',ready:'Ready to schedule',scheduled:'Scheduled',declined:'Consent declined',cancelled:'Cancelled',completed:'Completed',assessment:'Assessment',maintenance:'Maintenance',morning:'Morning',afternoon:'Afternoon',next_day:'Next day'}
const commands={begin:'Start intake',grant:'Grant consent',decline:'Decline consent',schedule:'Confirm appointment',reschedule:'Reschedule',cancel:'Cancel appointment',complete:'Mark complete'}
const reasons={role_denied:'This role cannot perform that action.',state_denied:'This action is not allowed at this stage.',invalid_visit:'Choose a valid service and visit window.',session_limit:'The in-memory demo session is full.'}
function App(){
 const [run,setRun]=useState(()=>initialAppointment(spec)),[role,setRole]=useState('intake')
 const [service,setService]=useState('assessment'),[slot,setSlot]=useState('morning')
 const [report,setReport]=useState(null),[mutant,setMutant]=useState(null),[result,setResult]=useState('')
 useEffect(()=>{let alive=true;guardCompilation(compile(spec),checks).then(x=>{if(alive)setReport(x)}).catch(()=>{if(alive)setReport({ok:false})});return()=>{alive=false}},[])
 function act(event){
  const a=appointmentStep(spec,run,role,event,{service,slot})
  if(a.ok)setRun(a.next)
  setResult(a.ok?labels[a.next.state]+'.':reasons[a.reason])
 }
 async function inject(){
  const c=compile(bypassConsent(spec)),checked=await guardCompilation(c,checks)
  setMutant({wellFormed:c.ok,rejected:!checked.ok,noArtifacts:!checked.artifacts,detail:checked.diagnostics?.[0]})
 }
 const steps=report?.intent?.scenarios.reduce((n,v)=>n+v.steps.length,0)
 return <main><a href="./page.html">PAC Compiler Lab</a><h1>Appointment intake</h1><p>Synthetic demo. No customer details, calendar access, or outbound messages. Roles are simulated locally.</p>
 <section><h2>Intake and scheduling</h2>
 <p id="fixture-check">{report?report.ok?steps+' independent checkpoints passed.':'Contract blocked.':'Checking the contract…'}</p>
 <label htmlFor="demo-role">Simulated role</label><select id="demo-role" value={role} onChange={e=>setRole(e.target.value)}><option value="intake">Intake</option><option value="scheduler">Scheduler</option></select>
 <p>State: <strong id="appointment-state">{labels[run.state]}</strong></p>
 <label htmlFor="demo-service">Sample service</label><select id="demo-service" value={service} onChange={e=>setService(e.target.value)}>{services.map(v=><option key={v} value={v}>{labels[v]}</option>)}</select>
 <label htmlFor="demo-slot">Sample visit window</label><select id="demo-slot" value={slot} onChange={e=>setSlot(e.target.value)}>{slots.map(v=><option key={v} value={v}>{labels[v]}</option>)}</select>
 <div>{Object.entries(commands).map(([event,label])=><button key={event} disabled={!report?.ok} onClick={()=>act(event)}>{label}</button>)}</div>
 <p id="action-result" role="status">{result}</p><p id="booked-visit">{run.visit?'Local visit: '+labels[run.visit.service]+' · '+labels[run.visit.slot]:'No visit scheduled.'}</p>
 <button onClick={()=>{setRun(initialAppointment(spec));setRole('intake');setResult('Started a new synthetic session.')}}>New demo intake</button>
 <details><summary>Accepted event history</summary><pre>{JSON.stringify(run.history,null,2)}</pre></details></section>
 <section><h2>Try a wrong but valid contract</h2><p>Add an edge that schedules a visit before consent. PAC must block artifact export even though the graph is structurally valid.</p><button onClick={inject}>Test consent bypass</button>
 {mutant&&<div id="mutant-result"><p>{mutant.wellFormed?'Structural lint passed.':'Structural lint failed.'} {mutant.rejected&&mutant.noArtifacts?'Intent check blocked export.':'Unsafe result: investigate.'}</p><pre>{JSON.stringify(mutant.detail,null,2)}</pre></div>}
 {report?.ok&&<details><summary>Independent intent receipt</summary><pre>{report.artifacts['intent-receipt.json']}</pre></details>}</section>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
