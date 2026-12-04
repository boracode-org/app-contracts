import {compile as machine} from '../pac-compiler/spec.mjs'
const label=x=>typeof x==='string'&&x.length>0&&x.length<=320
const own=(o,k)=>Object.hasOwn(o,k)
const names=/^[a-z][a-z0-9_]{0,31}$/
function assert(b,m){if(!b)throw Error(m)}
const palettes=['accent','background','ink','paper']
export function validatePresentation(design,presentation){
 assert(design&&Object.keys(design).sort().join()===palettes.join()&&Object.values(design).every(x=>typeof x==='string'&&/^#[0-9a-fA-F]{6}$/.test(x)),'invalid design tokens')
 if(presentation===undefined)return
 assert(presentation&&Object.keys(presentation).sort().join()==='cardRadius,collectionGap,collectionHeading,heroArt,typography','invalid presentation shape')
 const {cardRadius,collectionGap,collectionHeading,heroArt,typography}=presentation
 assert(Number.isInteger(cardRadius)&&cardRadius>=0&&cardRadius<=40&&Number.isInteger(collectionGap)&&collectionGap>=8&&collectionGap<=48,'layout values outside supported range')
 assert(label(collectionHeading)&&['illustrated','text_only'].includes(heroArt)&&['editorial','system'].includes(typography),'unsupported presentation choice')
}
export function validateProduct(plan,p,agent){
 assert(p&&agent,'product and agent subcontracts required')
 assert(['brand','hero','tagline'].every(k=>label(p[k])),'missing storefront copy')
 assert(Array.isArray(p.products)&&p.products.length>0&&p.products.length<=12,'invalid catalog')
 const prodIDs=new Set
 for(const it of p.products){
  assert(names.test(it.id)&&!prodIDs.has(it.id),'invalid product id');prodIDs.add(it.id)
  assert(['name','group','description'].every(k=>label(it[k]))&&Array.isArray(it.details)&&it.details.every(label),'invalid product copy')
  assert(Number.isSafeInteger(it.priceMinor)&&it.priceMinor>0&&it.priceMinor<=1000000&&/^[A-Z]{3}$/.test(it.currency),'invalid price')
  assert(['bag','pouch','bottle'].includes(it.art),'unknown visual adapter asset')
  assert(plan.fields[it.quantity]?.owner==='basket'&&plan.fields[it.stock]?.owner==='catalog','unbound product fields')
  for(const ref of [it.add,it.remove])assert(plan.actions[ref]?.roles.includes(p.customerRole),'unbound cart action')
 }
 assert(p.products.every(x=>x.currency===p.products[0].currency),'mixed-currency cart unsupported')
 assert(own(plan.roles,p.customerRole)&&plan.actions[p.checkout]?.roles.includes(p.customerRole),'invalid checkout actor')
 for(const path of [p.serviceSteps,p.declineSteps]){
  assert(Array.isArray(path)&&path.length>0&&path.length<10,'invalid journey')
  let at=plan.machine.edges.find(([s,a])=>s===plan.machine.initial&&a===p.checkout)?.[2]
  for(const action of path){
   const a=plan.actions[action];assert(a&&a.roles.length===1&&!a.roles.includes(p.customerRole),'invalid internal effect')
   at=plan.machine.edges.find(([s,k])=>s===at&&k===action)?.[2]
   assert(at,'journey edge missing')
  }
  assert(plan.machine.terminal.includes(at),'journey is not terminal')
 }
 assert(plan.actions[p.shortStep],'unbound fallback')
 validatePresentation(p.design,p.presentation)
 const x=p.interaction
 assert(x&&[x.motionMs,x.settleMs].every(n=>Number.isSafeInteger(n)&&n>=80&&n<=500)&&x.easing==='cubic-bezier(.22,.72,.24,1)'&&x.respectReducedMotion===true&&x.focusOnRoute===true&&x.announceCart===true&&['heading','content'].includes(x.focus?.navigation)&&['credential','feedback'].includes(x.focus?.credentialFailure)&&['feedback','heading'].includes(x.focus?.checkoutFailure),'invalid interaction contract')
 assert(label(agent.name)&&own(plan.roles,agent.proposalRole)&&agent.execution==='host_authorized'&&Array.isArray(agent.externalConnections)&&agent.externalConnections.length===0,'invalid agent authority')
 assert(JSON.stringify(agent.read)==='["capabilities","state"]'&&JSON.stringify(agent.editable)==='["hero","tagline"]','invalid proposal surface')
 return {product:p,agent}
}

export function validateOperations(plan,product,ops){
 assert(ops&&ops.customerRole===product.customerRole&&Array.isArray(ops.staffRoles)&&ops.staffRoles.every(r=>r!==ops.customerRole&&own(plan.roles,r)),'invalid operational principals')
 assert(ops.checkout&&Array.isArray(ops.checkout.approved)&&ops.checkout.approved.length>0,'invalid checkout prefix')
 let at=plan.machine.edges.find(e=>e[0]===plan.machine.initial&&e[1]===product.checkout)?.[2]
 for(const id of ops.checkout.approved){
  assert(plan.actions[id]&&!plan.actions[id].roles.includes(ops.customerRole),'invalid hosted checkout step')
  at=plan.machine.edges.find(e=>e[0]===at&&e[1]===id)?.[2]
  assert(at,'hosted checkout step does not exist')
 }
 assert(at===ops.checkout.startingStatus&&ops.lifecycle.initial===at&&plan.machine.terminal.includes(ops.checkout.declineTerminal)&&plan.machine.terminal.includes(ops.checkout.stockTerminal),'invalid operational outcomes')
 const m=machine(ops.lifecycle);assert(m.ok,'invalid operational order workflow')
 const known=new Set(m.spec.edges.map(e=>e[1]))
 for(const [id,a] of Object.entries(ops.actions)){
  assert(known.delete(id)&&label(a.label)&&['record','restock'].includes(a.effect),'invalid order action')
  assert(a.scope==='owner'?a.role===ops.customerRole&&a.effect==='record':a.scope==='staff'&&ops.staffRoles.includes(a.role),'invalid order boundary')
  if(a.effect==='restock')assert(m.spec.edges.filter(e=>e[1]===id).every(e=>m.spec.terminal.includes(e[2])),'restock must seal the order')
 }
 assert(!known.size,'unbound order action')
 return {plan:{...structuredClone(ops),lifecycle:m.spec},artifacts:m.artifacts}
}

export function validateFixtures(plan,product,fixtures){
 for(const [name,f] of Object.entries(fixtures)){
  assert(names.test(name)&&f.classification==='synthetic_only'&&Array.isArray(f.principals)&&f.principals.length<=32,'invalid fixture')
  assert(Object.keys(f).sort().join()==='classification,inventory,principals','fixture may not carry secrets or user data')
  const seen=new Set
  for(const p of f.principals){
   assert(p&&Object.keys(p).sort().join()==='id,role'&&names.test(p.id)&&!seen.has(p.id)&&own(plan.roles,p.role),'invalid fixture principal')
   seen.add(p.id)
  }
  for(const [id,n] of Object.entries(f.inventory)){
   const item=product.products.find(p=>p.id===id)
   assert(item&&Number.isSafeInteger(n)&&n>=0&&n<=plan.fields[item.stock].max,'invalid fixture inventory')
  }
 }
 return structuredClone(fixtures)
}
