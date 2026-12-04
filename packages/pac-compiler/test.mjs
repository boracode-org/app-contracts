import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compile,example,lint,simulate} from './spec.mjs'
import {runDraft} from './agent.mjs'
test('canonical artifact output ignores insignificant ordering and emits no runtime instructions',()=>{
 const x=compile(example)
 assert.equal(x.ok,true);assert.equal(x.generatedVectors,16)
 const y=compile({...example,states:[...example.states].reverse(),edges:[...example.edges].reverse(),terminal:[...example.terminal].reverse()})
 assert.deepEqual(x.artifacts,y.artifacts)
 assert.match(x.artifacts['PacModel.tla'],/TerminalStable/)
 assert.equal(JSON.parse(x.artifacts['openapi.json']).openapi,'3.1.0')
})
test('checked-in intent oracle asserts review behavior independent of generation',()=>{
 assert.equal(simulate(example,'draft','submit'),'review')
 assert.equal(simulate(example,'review','approve'),'approved')
 assert.equal(simulate(example,'review','decline'),'declined')
 assert.equal(simulate(example,'approved','decline'),null)
 assert.equal(simulate(example,'draft','approve'),null)
})
test('bad graphs and model-supplied code do not compile',()=>{
 assert.ok(lint({...example,edges:[...example.edges,['approved','escape','draft']]}).some(x=>x.code==='TERMINAL_WRITE'))
 assert.ok(lint({...example,edges:[...example.edges,['draft','submit','declined']]}).some(x=>x.code==='NONDETERMINISTIC'))
 assert.ok(lint({...example,states:[...example.states,'hidden']}).some(x=>x.code==='UNREACHABLE'))
 assert.equal(compile({...example,code:'exec arbitrary'}).ok,false)
 assert.equal(compile({schema:'pac.machine/v1'}).ok,false)
})
test('agent proposals have a bounded repair loop, no fallback hiding failure',async()=>{
 let attempts=0
 const r=await runDraft('review one request',async()=>{attempts++;return attempts===1?'shell(\x22no\x22)':JSON.stringify(example)})
 assert.equal(r.ok,true);assert.equal(attempts,2)
 const failed=await runDraft('review one request',async()=> 'not a spec')
 assert.equal(failed.ok,false);assert.ok(!Object.hasOwn(failed,'artifacts'))
})
test('one authorized view projects to all three formats; unauthorized actions never render',async()=>{
 const {projectSurface}=await import('./surfaces.mjs')
 const x={title:'Review Queue',label:'Approve Draft',action:'approve_draft'}, ok=new Set(['approve_draft'])
 const r=projectSurface(x,ok)
 assert.equal(r.a2ui[1].updateComponents.components[2].action.event.name,'approve_draft')
 assert.match(r.openui,/^root = PACScreen\("Review Queue", "Approve Draft", "approve_draft"\)/)
 assert.equal(r.jsonRender.elements.action.on.press.action,'approve_draft')
 assert.throws(()=>projectSurface({...x,action:'not_approved'},ok))
})

import './design-contract.test.mjs'
import './browser-backend.test.mjs'

import './gepa-v2-project.test.mjs'
import {bindSurfaceCopy} from './surfaces.mjs'
test('model cannot substitute an action, even one otherwise allowed',()=>{
 const permitted=new Set(['approve_draft','apply_filter'])
 const copy={title:'Review queue',label:'Approve draft'}
 assert.equal(bindSurfaceCopy(copy,'approve_draft',permitted).intent.action,'approve_draft')
 assert.throws(()=>bindSurfaceCopy({...copy,action:'apply_filter'},'approve_draft',permitted),/copy only/)
 assert.throws(()=>bindSurfaceCopy(copy,'delete_record',permitted),/approved/)
})
import './transition-review.test.mjs'
import './checkpoint-download.test.mjs'
import './intent-check.test.mjs'

import './appointment.test.mjs'
