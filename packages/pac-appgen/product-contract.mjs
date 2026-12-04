const label=x=>typeof x==='string'&&x.length>0&&x.length<=320
const own=(o,k)=>Object.hasOwn(o,k)
const names=/^[a-z][a-z0-9_]{0,31}$/
function assert(b,m){if(!b)throw Error(m)}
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
 assert(plan.actions[p.shortStep]&&Object.values(p.design).every(x=>/^#[0-9a-fA-F]{6}$/.test(x)),'unbound fallback or design token')
 const x=p.interaction
 assert(x&&[x.motionMs,x.settleMs].every(n=>Number.isSafeInteger(n)&&n>=80&&n<=500)&&x.easing==='cubic-bezier(.22,.72,.24,1)'&&x.respectReducedMotion===true&&x.focusOnRoute===true&&x.announceCart===true,'invalid interaction contract')
 assert(label(agent.name)&&own(plan.roles,agent.proposalRole)&&agent.execution==='host_authorized'&&Array.isArray(agent.externalConnections)&&agent.externalConnections.length===0,'invalid agent authority')
 assert(JSON.stringify(agent.read)==='["capabilities","state"]'&&JSON.stringify(agent.editable)==='["hero","tagline"]','invalid proposal surface')
 return {product:p,agent}
}
