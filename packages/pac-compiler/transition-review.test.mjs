import assert from 'node:assert/strict'
import test from 'node:test'
import {acceptTransition,prepareTransition,readTransition,themeRoles} from './transition-review.mjs'
import {compile,example} from './spec.mjs'
const source=JSON.stringify(example), events=['archive','approve']
const setup=()=>prepareTransition(source,events,'In draft, archive takes it to declined.')
test('proposal cannot change source until accepted, then emits one valid edge',()=>{
 const p=setup(),edge=readTransition('{"event":"archive","from":"draft","to":"declined"}',p)
 assert.equal(p.source,source)
 assert.deepEqual(JSON.parse(source).edges,example.edges)
 const next=JSON.parse(acceptTransition(source,p,edge))
 assert.deepEqual(next.edges,[...example.edges,['draft','archive','declined']])
 assert.equal(compile(next).ok,true)
})
test('no hidden replacement, stale approval, undeclared values or terminal escape',()=>{
 const p=setup()
 for(const edge of [['review','approve','declined'],['draft','forged','declined'],['approved','archive','declined'],['draft','archive','unknown']])
  assert.throws(()=>acceptTransition(source,p,edge))
 assert.throws(()=>acceptTransition(source+' ',p,['draft','archive','declined']),/changed/)
 assert.throws(()=>readTransition('{"from":"draft","event":"archive","to":"declined","edges":[]}',p),/undeclared/)
})
test('headless compiler can review partial graph without publishing artifacts',()=>{
 const s=JSON.stringify({...example,edges:[]})
 const p=prepareTransition(s,['submit'],'Draft becomes review on submit.')
 assert.equal(compile(JSON.parse(s)).ok,false)
 const next=acceptTransition(s,p,['draft','submit','review'])
 assert.equal(JSON.parse(next).edges.length,1)
 assert.equal(compile(JSON.parse(next)).ok,false)
})
test('host theme roles accept only checked opaque registered pairs',()=>{
 const good={background:'#123456',color:'#f0f0f0'}
 assert.deepEqual(themeRoles({roles:{panel:good,'button-primary':good}}),{panel:good,primaryAction:good})
 assert.throws(()=>themeRoles({roles:{panel:good,'button-primary':{...good,background:'url(no)'}}}))
})
