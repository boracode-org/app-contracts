import {board,valid,discover} from './contract.mjs'
import {fingerprint,comparableFingerprint} from './canonical.mjs'
export const empty=()=>({receipts:{},drafts:{},items:{},outbox:{},queue:{}})
export function memory() {
 let state=empty()
 return {async update(fn){const copy=structuredClone(state);const out=fn(copy);state=copy;return structuredClone(out)},async read(){return structuredClone(state)}}
}
const trusted=(session)=>session && typeof session.subject==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(session.subject) && typeof session.scope==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(session.scope)
const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(x)
const key=(contract,s,r)=>JSON.stringify([contract.id,s.scope,s.subject,r.requestId])
const reply=(state,r,extra={})=>({state,operation:r.operation??null,requestId:r.requestId??null,...extra})
function checked(r,session,allowed,operations){
 if(!r || typeof r!=='object'||Array.isArray(r)||typeof r.operation!=='string'||Object.keys(r).some(k=>!['operation','requestId','input'].includes(k))) return {result:reply('invalid',{})}
 const op=Object.hasOwn(operations,r.operation)?operations[r.operation]:null
 if(!op||!valid(op.input,r.input)||(op.kind==='command'&&!safeId(r.requestId))||(r.requestId!==undefined&&!safeId(r.requestId))) return {result:reply('invalid',r)}
 if(!trusted(session)||!allowed(session,op.permission))return {result:reply('denied',r)}
 return {op}
}
function persist(contract,store,session,r,apply){
 return store.update(s=>{
   const k=key(contract,session,r), sign=fingerprint(r), receipt=s.receipts[k]
   if(receipt)return comparableFingerprint(receipt.sign)===sign?receipt.result:reply('conflict',r)
   const result=apply(s,k);s.receipts[k]={sign,result};return result
 })
}
// No renderer can choose its claims, peer address, authority, or transport.
export function host({authorityId,store,allowed,health,contract=board}){
 const {operations}=contract
 if(!safeId(authorityId))throw Error('Missing fixture authority')
 return {authorityId,async invoke(r,session){
   const {op,result}=checked(r,session,allowed,operations)
   if(result)return result
   if(op.execution==='host-only'){
     if(!health)return reply('unavailable',r)
     try{return reply('completed',r,{result:{ready:(await health())===true}})}catch{return reply('unavailable',r)}
   }
   if(op.execution!=='authority')return reply('invalid',r)
   const handler=contract.authority?.[r.operation]
   if(!handler)return reply('unavailable',r)
   return persist(contract,store,session,r,(s,k)=>{
     const result=handler(r,s,k);if(!valid(op.result,result))throw Error('Invalid authority handler result')
     return reply('confirmed',r,{authorityId,result})
   })
 }}
}
export function frontend({mode,device,authorityId,session,allowed,primary,relay,hostPort,contract=board}){
 const {operations}=contract
 if(!['standalone','connected'].includes(mode)||!trusted(session)||!safeId(authorityId))throw Error('Bad runtime config')
 const enqueue=(r,uncertain,classified=false)=>device.update(s=>{
   const k=key(contract,session,r), old=s.queue[k]
   if(old && (old.authorityId!==authorityId||fingerprint(old.r)!==fingerprint(r)))return reply('conflict',r)
   uncertain=!!(uncertain||(!classified && old?.uncertain))
   s.queue[k]={r,authorityId,uncertain}
   return reply(uncertain?'uncertain':'queued',r,{authorityId})
 })
 async function send(r,wasUncertain=false){
   const routes=[primary,relay].filter(Boolean)
   let uncertain=wasUncertain
   for(const route of routes){
     if(route.authorityId!==authorityId)continue
     let receipt
     try {receipt=await route.invoke(r,session)} catch {uncertain=true;continue}
     if(receipt?.state==='unavailable')continue // reserved for a proven pre-dispatch refusal
     if(receipt?.operation!==r.operation||receipt.requestId!==r.requestId){uncertain=true;continue}
     if(receipt.state==='confirmed'&&receipt.authorityId===authorityId&&valid(operations[r.operation].result,receipt.result))return receipt
     if(receipt.state==='denied'&&uncertain)return reply('unresolved',r,{authorityId})
     if(['denied','invalid','conflict'].includes(receipt.state))return receipt
     uncertain=true
   }
   return enqueue(r,uncertain,true)
 }
 return {
  manifest:()=>({profile:mode,authorityId,...discover(new Set(Object.values(operations).map(x=>x.permission).filter(p=>allowed(session,p))),operations,contract.id)}),
  async invoke(r) {
   const {op,result}=checked(r,session,allowed,operations)
   if(result)return result
   if(op.execution==='portable'){
     const payload=contract.portable?.[r.operation]?.(r)
     if(!valid(op.result,payload))return reply('unavailable',r)
     return reply('completed',r,{result:payload})
   }
   if(op.execution==='device'){
     const handler=contract.device?.[r.operation]
     if(!handler)return reply('unavailable',r)
     return persist(contract,device,session,r,(s,k)=>{
       const payload=handler(r,s,k)
       if(!valid(op.result,payload))throw Error('Invalid device handler result')
       return reply('local-saved',r,{result:payload})
     })
   }
   if(op.execution==='host-only'){
     if(!hostPort||hostPort.authorityId!==authorityId)return reply('unavailable',r)
     try{const got=await hostPort.invoke(r,session);return got?.state==='completed'&&valid(op.result,got.result)?reply('completed',r,{result:{ready:got.result.ready}}):reply(got?.state==='denied'?'denied':'unavailable',r)}
     catch{return reply('unavailable',r)}
   }
   // Protected operations never switch to a different authority or a local write on network failure.
   // Record intent before outbound dispatch, including the crash ambiguity window.
   const prior=(await device.read()).queue[key(contract,session,r)]
   const staged=await enqueue(r,true)
   if(staged.state==='conflict')return staged
   const got=await send(r,prior?.uncertain??false)
   if(!['uncertain','queued','unresolved'].includes(got.state))await device.update(s=>{delete s.queue[key(contract,session,r)]})
   return got
  },
  async replay() {
    const pending=Object.entries((await device.read()).queue)
    const results=[]
    for(const [k,entry] of pending){
      if(k!==key(contract,session,entry.r)||entry.authorityId!==authorityId)continue
      const got=await send(entry.r,entry.uncertain)
      if(!['uncertain','queued','unresolved'].includes(got.state))await device.update(s=>{delete s.queue[k]})
      results.push(got)
    }
    return results
  }
 }
}
