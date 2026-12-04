export function verifyProfile(plan,policy){
 const errors=[]
 const fail=(code,action)=>errors.push({code,action})
 if(policy?.profile!=='synthetic_only'||policy.agentExecution!=='off')fail('UNAPPROVED_PROFILE','*')
 const rules=policy?.effects??{}
 const actions=plan.actions
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort())
 for(const [id,a] of Object.entries(actions)){
  const entry=Object.hasOwn(rules,id)?rules[id]:null
  if(!entry)fail('EFFECT_UNREVIEWED',id)
  else{
   if(entry.data!=='synthetic')fail('DATA_NOT_SYNTHETIC',id)
   if(entry.service!==a.service||!same(entry.roles,a.roles))fail('EFFECT_AUTHORITY_MISMATCH',id)
  }
 }
 for(const id of Object.keys(rules))if(!Object.hasOwn(actions,id))fail('STALE_EFFECT_RULE',id)
 return {ok:errors.length===0,errors,profile:'synthetic_only',agentExecution:'off'}
}

export function verifyOrderEffects(ops,rules){
 const issues=[]
 if(!ops)return issues
 const keys=new Set(Object.keys(rules??{}))
 for(const [id,s] of Object.entries(ops.actions)){
  const r=Object.hasOwn(rules??{},id)?rules[id]:null
  if(!r||r.role!==s.role||r.scope!==s.scope||r.effect!==s.effect)issues.push({code:'ORDER_EFFECT_POLICY_MISMATCH',action:id})
  keys.delete(id)
 }
 for(const id of keys)issues.push({code:'STALE_ORDER_EFFECT',action:id})
 return issues
}
