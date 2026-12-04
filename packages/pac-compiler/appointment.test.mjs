import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compile} from './spec.mjs'
import {guardCompilation} from './intent-check.mjs'
import {appointmentStep,bypassConsent,initialAppointment} from './appointment.mjs'
const read=p=>readFileSync(new URL('../../examples/appointment-intake/'+p,import.meta.url),'utf8')
const spec=JSON.parse(read('pac.json')),intent=read('intent.json')
const visit={service:'assessment',slot:'morning'}
const step=(s,role,event,x=visit)=>appointmentStep(spec,s,role,event,x)
const apply=(s,role,event,x)=>{const r=step(s,role,event,x);assert.equal(r.ok,true,event);return r.next}
test('independent intent checks distinguish a valid but consent-bypassing graph',async()=>{
 const good=await guardCompilation(compile(spec),intent)
 assert.equal(good.ok,true)
 assert.equal(good.intent.scenarios.flatMap(s=>s.steps).length,22)
 const mutant=compile(bypassConsent(spec))
 assert.equal(mutant.ok,true)
 const bad=await guardCompilation(mutant,intent)
 assert.equal(bad.ok,false)
 assert.equal(bad.artifacts,undefined)
 assert.equal(bad.diagnostics[0].code,'INTENT_MISMATCH')
})
test('runtime enforces simulated role, consent and visit details before changing state',()=>{
 let a=initialAppointment(spec)
 assert.equal(step(a,'scheduler','schedule').reason,'state_denied')
 a=apply(a,'intake','begin')
 assert.equal(step(a,'scheduler','grant').reason,'role_denied')
 a=apply(a,'intake','grant')
 assert.equal(step(a,'intake','schedule').reason,'role_denied')
 const bad=step(a,'scheduler','schedule',{service:'arbitrary',slot:'morning'})
 assert.equal(bad.reason,'invalid_visit');assert.equal(bad.next,a)
 a=apply(a,'scheduler','schedule')
 assert.deepEqual(a.visit,visit)
 assert.equal(step(a,'scheduler','schedule').next,a)
})
test('reschedule releases prior mock window; completion and decline stay terminal',()=>{
 let a=apply(apply(initialAppointment(spec),'intake','begin'),'intake','grant')
 a=apply(a,'scheduler','schedule')
 a=apply(a,'scheduler','reschedule');assert.equal(a.visit,null)
 a=apply(a,'scheduler','schedule',{service:'maintenance',slot:'afternoon'})
 assert.equal(a.visit.slot,'afternoon')
 a=apply(a,'scheduler','complete');assert.equal(a.state,'completed')
 assert.equal(step(a,'scheduler','reschedule').ok,false)
 let d=apply(apply(initialAppointment(spec),'intake','begin'),'intake','decline')
 assert.equal(step(d,'intake','grant').ok,false)
 assert.equal(d.visit,null)
})
