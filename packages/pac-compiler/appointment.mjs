import {simulate} from './spec.mjs'
export const slots=['morning','afternoon','next_day']
export const services=['assessment','maintenance']
const grants=Object.freeze({intake:['begin','grant','decline'],scheduler:['schedule','reschedule','cancel','complete']})
export const initialAppointment=spec=>({state:spec.initial,visit:null,history:[]})
export function appointmentStep(spec,current,role,event,kind=null){
 const denied=reason=>({ok:false,reason,next:current})
 if(!Object.hasOwn(grants,role)||!grants[role].includes(event))return denied('role_denied')
 const nextState=simulate(spec,current.state,event)
 if(!nextState)return denied('state_denied')
 if(current.history.length>=64)return denied('session_limit')
 let visit=current.visit
 if(event==='schedule'){
  if(!kind||Object.keys(kind).sort().join(',')!=='service,slot'||!slots.includes(kind.slot)||!services.includes(kind.service))return denied('invalid_visit')
  visit={slot:kind.slot,service:kind.service}
 }
 if(event==='reschedule'||event==='cancel'||event==='decline')visit=null
 return {ok:true,next:{state:nextState,visit,history:[...current.history,{role,event,from:current.state,to:nextState}]}}
}
// Negative control: syntactically valid graph, but scheduling bypasses consent.
export const bypassConsent=spec=>({...spec,edges:[...spec.edges,['awaiting_consent','schedule','scheduled']]})
