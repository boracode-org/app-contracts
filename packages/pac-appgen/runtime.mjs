const own=(a,k)=>Object.hasOwn(a,k)
const valid=(f,v)=>f.type==='boolean'?typeof v==='boolean':Number.isSafeInteger(v)&&v>=f.min&&v<=f.max
// PAC expressions use mathematical integers; persisted fields remain JSON safe integers.
const exact=v=>typeof v==='number'?BigInt(v):v
function expr(x,f,inputs){
 if(!Array.isArray(x))return exact(x)
 const [op,l,r]=x
 if(op==='field')return exact(f[l])
 if(op==='arg')return exact(inputs[l])
 const a=expr(l,f,inputs),b=expr(r,f,inputs)
 switch(op){case 'eq':return a===b;case 'or':return a||b;case 'gt':return a>b;case 'gte':return a>=b;case 'add':return a+b;case 'sub':return a-b;default:throw Error('Unrecognized opcode')}
}
const clone=structuredClone
const err=(status,code)=>({ok:false,status,code})
export function createApp(plan,{persist,restored}={}){
 let store=restored??{state:plan.machine.initial,revision:0,fields:Object.fromEntries(Object.entries(plan.fields).map(([k,f])=>[k,f.initial])),events:[],receipts:{}}
 const view=s=>clone({state:s.state,revision:s.revision,fields:s.fields,events:s.events})
 const api={
  read:()=>view(store),
  snapshotForHost:()=>clone(store),
  dispatch(actor,action,c){
   if(!actor||!own(plan.roles,actor.role)||typeof actor.id!=='string'||!actor.id)return err(403,'ACTOR_DENIED')
   if(!own(plan.actions,action))return err(404,'ACTION_NOT_FOUND')
   const a=plan.actions[action]
   if(!a.roles.includes(actor.role))return err(403,'ROLE_DENIED')
   if(!c||typeof c.key!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(c.key)||!Number.isSafeInteger(c.revision)||c.revision<0||!c.input||Array.isArray(c.input)||typeof c.input!=='object'||Object.keys(c).sort().join()!=='input,key,revision')return err(400,'BAD_COMMAND')
   const vals=Object.keys(a.input).sort()
   if(Object.keys(c.input).sort().join()!==vals.join()||vals.some(k=>!valid(a.input[k],c.input[k])))return err(400,'BAD_INPUT')
   const fingerprint=JSON.stringify([actor.role,action,c.revision,vals.map(k=>[k,c.input[k]])])
   const receiptKey=JSON.stringify([actor.id,c.key])
   if(own(store.receipts,receiptKey))return store.receipts[receiptKey].fingerprint===fingerprint?clone(store.receipts[receiptKey].result):err(409,'KEY_REUSE')
   if(c.revision!==store.revision)return err(409,'STALE_REVISION')
   if(store.revision>=256)return err(409,'FIXTURE_LIMIT')
   const next=plan.machine.edges.find(e=>e[0]===store.state&&e[1]===action)
   if(!next)return err(409,'ACTION_NOT_AVAILABLE')
   for(const g of a.checks)if(expr(g.rule,store.fields,c.input)!==true)return err(409,g.code)
   const fields={...store.fields}
   for(const [k,x] of Object.entries(a.set)){
    const value=expr(x,store.fields,c.input)
    const v=typeof value==='bigint'?Number(value):value
    if(!valid(plan.fields[k],v))return err(409,'STATE_INVARIANT')
    fields[k]=v
   }
   const revision=store.revision+1
   const committed={state:next[2],revision,fields,events:[...store.events,{revision,type:a.emit,service:a.service}],receipts:{...store.receipts}}
   const result={ok:true,key:c.key,...view(committed)}
   committed.receipts[receiptKey]={fingerprint,result}
   if(persist)persist(clone(committed))
   store=committed
   return clone(result)
  }
 }

 api.checkout=(actor,product,req,allowedEnds=plan.machine.terminal)=>{
  if(actor.role!==product.customerRole)return err(403,'ROLE_DENIED')
  if(!req||typeof req!=='object'||Object.keys(req).sort().join()!=='choice,key,revision'||!['approve','decline'].includes(req.choice)||typeof req.key!=='string'||!/^[a-zA-Z0-9_-]{8,60}$/.test(req.key)||!Number.isSafeInteger(req.revision)||req.revision<0)return err(400,'BAD_COMMAND')
  const bucket=JSON.stringify(['journey',actor.id,req.key]), frozen=JSON.stringify([actor.role,req.choice,req.revision])
  if(own(store.receipts,bucket))return store.receipts[bucket].fingerprint===frozen?clone(store.receipts[bucket].result):err(409,'KEY_REUSE')
  const tx=createApp(plan,{restored:clone(store)})
  const first=tx.dispatch(actor,product.checkout,{key:req.key,revision:req.revision,input:{}})
  if(!first.ok)return first
  let calls=0
  const execute=action=>{
   const rule=plan.actions[action]
   return tx.dispatch({id:'system:'+rule.service,role:rule.roles[0]},action,{key:req.key+'_'+(++calls),revision:tx.read().revision,input:{}})
  }
  for(const action of (req.choice==='approve'?product.serviceSteps:product.declineSteps)){
   const r=execute(action)
   if(!r.ok){
    if(r.code==='STOCK_SHORT'){const decline=execute(product.shortStep);if(!decline.ok)return decline;break}
    return r
   }
  }
  if(!allowedEnds.includes(tx.read().state))return err(409,'JOURNEY_INCOMPLETE')
  const committed=tx.snapshotForHost()
  const result={ok:true,key:req.key,...view(committed)}
  committed.receipts[bucket]={fingerprint:frozen,result}
  if(persist)persist(clone(committed))
  store=committed
  return clone(result)
 }
 return api
}
