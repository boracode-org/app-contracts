import {createHash} from 'node:crypto'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export function appInterface(plan,view,agent,provenance){
 const graphVersion=digest({plan,view,agent,provenance}), proposals=new Map
 const fail=(status,code)=>({status,body:{ok:false,code}})
 function describe(role){
  return {app:plan.machine.id,graphVersion,agent:agent.name,read:agent.read,authorizedActions:Object.entries(plan.actions).filter(([,a])=>a.roles.includes(role)).map(([id,a])=>({id,input:a.input,service:a.service})),mayPropose:role===agent.proposalRole,editable:role===agent.proposalRole?agent.editable:[],externalConnections:[],deployment:'human_review_required'}
 }
 function propose(role,p){
  if(role!==agent.proposalRole)return fail(403,'PROPOSAL_DENIED')
  if(!p||Array.isArray(p)||typeof p!=='object'||Object.keys(p).sort().join()!=='base,field,value'||p.base!==graphVersion||!agent.editable.includes(p.field)||typeof p.value!=='string'||!p.value.trim()||p.value.length>160||/[<>\x00-\x1f]/.test(p.value))return fail(400,'INVALID_CHANGE')
  const id=digest(p)
  if(proposals.size>=40&&!proposals.has(id))return fail(409,'PROPOSAL_LIMIT')
  const body={ok:true,id,status:'pending_review',base:graphVersion,change:{field:p.field,before:view[p.field],after:p.value},applied:false}
  proposals.set(id,body)
  return {status:202,body}
 }
 return {describe,propose}
}
