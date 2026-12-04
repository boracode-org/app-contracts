import {simulate} from './spec.mjs'
const identifier=/^[a-z][a-z0-9_]{0,31}$/
const isId=x=>typeof x==='string'&&identifier.test(x)
const keys=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===k
const error=(code,path)=>({code,path})
const uniqueIds=(x,max)=>Array.isArray(x)&&x.length<=max&&x.every(isId)&&new Set(x).size===x.length
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(bytes))),x=>x.toString(16).padStart(2,'0')).join('')

export const intentExample={schema:'pac.intent/v1',scenarios:[
 {id:'approval',steps:[['submit','review'],['approve','approved'],['decline',null]]},
 {id:'no_approval_before_submission',steps:[['approve',null],['submit','review'],['decline','declined']]},
]}

export function parseIntent(text){
 if(typeof text!=='string'||text.length>16384||!text.trim())throw Error('INVALID_INTENT_JSON')
 const x=JSON.parse(text)
 if(!(keys(x,'scenarios,schema')||keys(x,'events,scenarios,schema')||keys(x,'events,scenarios,schema,unknownEvents'))||x.schema!=='pac.intent/v1'||!Array.isArray(x.scenarios)||x.scenarios.length<1||x.scenarios.length>16)throw Error('INVALID_INTENT_PROFILE')
 const hasVocabulary=Object.hasOwn(x,'events')
 const unknown=Object.hasOwn(x,'unknownEvents')?x.unknownEvents:[]
 if(hasVocabulary&&(!uniqueIds(x.events,48)||!x.events.length||!uniqueIds(unknown,16)||unknown.some(k=>x.events.includes(k))))throw Error('INVALID_INTENT_VOCABULARY')
 const names=new Set()
 for(const s of x.scenarios){
  if(!(keys(s,'id,steps')||keys(s,'id,start,steps'))||!isId(s.id)||names.has(s.id)||
    (Object.hasOwn(s,'start')&&!isId(s.start))||!Array.isArray(s.steps)||s.steps.length<1||s.steps.length>16||
    s.steps.some(pair=>!Array.isArray(pair)||pair.length!==2||!isId(pair[0])||!(pair[1]===null||isId(pair[1]))))throw Error('INVALID_INTENT_SCENARIO')
  if(hasVocabulary&&s.steps.some(([ev,to])=>!x.events.includes(ev)&&!(unknown.includes(ev)&&to===null)))throw Error('INVALID_INTENT_EVENT')
  names.add(s.id)
 }
 return x
}

// Independent examples are assertions, never derived from the candidate graph.
export async function guardCompilation(compiled,text){
 if(!compiled.ok||!String(text??'').trim())return compiled
 let profile
 try{profile=parseIntent(text)}catch(e){return {ok:false,diagnostics:[error(e.message.startsWith('INVALID_INTENT')?e.message:'INVALID_INTENT_JSON','intent')]}}
 const {spec}=compiled,diagnostics=[],scenarios=[]
 if(profile.events){
  const unexpected=[...new Set(spec.edges.map(e=>e[1]).filter(e=>!profile.events.includes(e)))]
  for(const ev of unexpected)diagnostics.push(error('INTENT_UNDECLARED_GRAPH_EVENT','events.'+ev))
 }
 for(const s of profile.scenarios){
  let state=s.start??spec.initial
  const entry={id:s.id,start:state,steps:[]};scenarios.push(entry)
  if(!spec.states.includes(state)){
   diagnostics.push(error('INTENT_UNKNOWN_STATE',s.id+'.start'));continue
  }
  for(let i=0;i<s.steps.length;i++){
   const [event,expected]=s.steps[i]
   if(expected!==null&&!spec.states.includes(expected)){
    diagnostics.push(error('INTENT_UNKNOWN_STATE',s.id+'.steps.'+i));break
   }
   const actual=simulate(spec,state,event)
   const row={from:state,event,expected,actual,pass:actual===expected}
   entry.steps.push(row)
   if(!row.pass){
    diagnostics.push({...error('INTENT_MISMATCH',s.id+'.steps.'+i),...row});break
   }
   state=actual??state
  }
 }
 const [pacSha256,intentSha256]=await Promise.all([digest(compiled.artifacts['pac.json']),digest(text)])
 const intent={schema:'pac.intent.receipt/v2',pacSha256,intentSha256,scope:'Only supplied scenarios; not inferred user intent',workflow:spec.id,passed:diagnostics.length===0,scenarios}
 if(diagnostics.length)return {ok:false,diagnostics,intent}
 return {...compiled,intent,artifacts:{...compiled.artifacts,'intent-receipt.json':JSON.stringify(intent,null,2)+'\n'}}
}
