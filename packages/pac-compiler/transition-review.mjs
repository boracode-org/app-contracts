const identifier=/^[a-z][a-z0-9_]{0,31}$/
const keys='edges,id,initial,schema,states,terminal'
const id=x=>typeof x==='string'&&identifier.test(x)
const unique=(x,max)=>Array.isArray(x)&&x.length>0&&x.length<=max&&x.every(id)&&new Set(x).size===x.length
export function prepareTransition(source,events,brief){
 if(typeof source!=='string'||source.length>32768)throw Error('Workflow source exceeds its size limit')
 const s=JSON.parse(source)
 if(!s||Object.keys(s).sort().join(',')!==keys||s.schema!=='pac.machine/v1'||!id(s.id)||
  !unique(s.states,16)||s.states.length<2||!unique(s.terminal,16)||!s.states.includes(s.initial)||
  s.terminal.includes(s.initial)||s.terminal.some(t=>!s.states.includes(t))||
  !Array.isArray(s.edges)||s.edges.length>=48||s.edges.some(e=>!Array.isArray(e)||e.length!==3||!e.every(id)))throw Error('Set the ID, initial state, declared states, terminals, and valid edge list first')
 if(!unique(events,16))throw Error('List 1–16 distinct permitted event IDs in lower_snake_case')
 if(typeof brief!=='string'||!brief.trim()||brief.length>360)throw Error('Describe one transition in 1–360 characters')
 const options={from:s.states.filter(x=>!s.terminal.includes(x)),event:events,to:s.states}
 const schema={type:'object',required:Object.keys(options),additionalProperties:false,properties:Object.fromEntries(Object.entries(options).map(([k,v])=>[k,{type:'string',enum:v}]))}
 const prompt='Select exactly the values called for in the brief. Return only the requested JSON.\nReturn exactly one transition: from is the source before the event and to is the resulting state.\nAllowed values: '+JSON.stringify(options)+'\nBrief: '+brief
 return {source,s,options,schema,prompt}
}
export function readTransition(raw,plan){
 if(typeof raw!=='string'||raw.length>1024)throw Error('Invalid proposal')
 const proposal=JSON.parse(raw)
 if(!proposal||Object.keys(proposal).sort().join(',')!=='event,from,to'||!Object.keys(plan.options).every(k=>plan.options[k].includes(proposal[k])))throw Error('Proposal contains an undeclared state or event')
 return [proposal.from,proposal.event,proposal.to]
}
export function acceptTransition(current,plan,edge){
 if(current!==plan.source)throw Error('Workflow changed after this proposal. Make a new proposal.')
 const checked=readTransition(JSON.stringify({from:edge[0],event:edge[1],to:edge[2]}),plan)
 if(plan.s.edges.some(([from,event])=>from===checked[0]&&event===checked[1]))throw Error('This state and event already have a transition. Edit the source explicitly to replace it.')
 return JSON.stringify({...plan.s,edges:[...plan.s.edges,checked]},null,2)
}
export function themeRoles(theme){
 const pick=k=>{
  const p=theme?.roles?.[k]
  if(!/^#[\da-f]{6}$/i.test(p?.background??'')||!/^#[\da-f]{6}$/i.test(p?.color??''))throw Error('Missing approved theme role')
  return {background:p.background,color:p.color}
 }
 return {panel:pick('panel'),primaryAction:pick('button-primary')}
}
