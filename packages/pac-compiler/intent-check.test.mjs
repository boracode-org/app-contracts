import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import test from 'node:test'
import {guardCompilation,intentExample,parseIntent} from './intent-check.mjs'
import {compile,example} from './spec.mjs'
const check=JSON.stringify(intentExample)
const swapped={...example,edges:[['draft','submit','review'],['review','approve','declined'],['review','decline','approved']]}
test('intent blocks a valid graph with swapped approval and decline, without emitting artifacts',async()=>{
 const c=compile(swapped)
 assert.equal(c.ok,true)
 const r=await guardCompilation(c,check)
 assert.equal(r.ok,false)
 assert.equal(r.artifacts,undefined)
 assert.deepEqual(r.diagnostics[0],{code:'INTENT_MISMATCH',path:'approval.steps.1',from:'review',event:'approve',expected:'approved',actual:'declined',pass:false})
})
test('positive and negative sequence guards independently check state',async()=>{
 const r=await guardCompilation(compile(example),check)
 assert.equal(r.ok,true)
 assert.equal(r.intent.scenarios[1].steps[1].from,'draft')
 assert.equal(r.intent.scenarios[0].steps[2].actual,null)
 assert.deepEqual(JSON.parse(r.artifacts['intent-receipt.json']),r.intent)
 assert.equal(Object.keys((await guardCompilation(compile(example),'')).artifacts).length,6)
})
test('strict intent schema and unknown outcomes fail closed',async()=>{
 const a=structuredClone(intentExample);a.scenarios[1].id=a.scenarios[0].id
 assert.throws(()=>parseIntent(JSON.stringify(a)),/INVALID_INTENT_SCENARIO/)
 assert.equal((await guardCompilation(compile(example),'{')).diagnostics[0].code,'INVALID_INTENT_JSON')
 a.scenarios=[{id:'check',steps:[['submit','novel']]}]
 assert.equal((await guardCompilation(compile(example),JSON.stringify(a))).diagnostics[0].code,'INTENT_UNKNOWN_STATE')
})
test('CLI check emits pass receipt; failure writes no directory and publishes no artifacts',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pac-intent-cli-'))
 const fn=(name,body)=>{const f=join(dir,name);writeFileSync(f,JSON.stringify(body),{flag:'wx'});return f}
 const src=fn('mutant.json',swapped),oracle=fn('intent.json',intentExample)
 const run=(input,out)=>spawnSync(process.execPath,[new URL('./cli.mjs',import.meta.url).pathname,input,join(dir,out),'--check',oracle],{encoding:'utf8'})
 assert.equal(run(src,'bad').status,1)
 assert.equal(existsSync(join(dir,'bad')),false)
 assert.equal(run('--example','valid').status,0)
 assert.equal(JSON.parse(readFileSync(join(dir,'valid/intent-receipt.json'),'utf8')).passed,true)
})

test('a still-passing modified graph changes the receipt binding; authored bytes are also bound',async()=>{
 const next={...example,edges:[...example.edges,['draft','decline','declined']]}
 const one=await guardCompilation(compile(example),check),two=await guardCompilation(compile(next),check)
 assert.equal(one.ok,true);assert.equal(two.ok,true)
 assert.deepEqual(one.intent.scenarios,two.intent.scenarios)
 assert.notEqual(one.intent.pacSha256,two.intent.pacSha256)
 assert.equal(one.intent.intentSha256,two.intent.intentSha256)
 const sha=s=>createHash('sha256').update(s).digest('hex')
 assert.equal(one.intent.pacSha256,sha(one.artifacts['pac.json']))
 assert.equal(one.intent.intentSha256,sha(check))
 assert.notEqual((await guardCompilation(compile(example),check+'\n')).intent.intentSha256,one.intent.intentSha256)
})
test('declared vocabulary catches typos while allowing explicit unknown-event negative controls',async()=>{
 const events=['submit','approve','decline']
 const make=(event,unknownEvents=[])=>JSON.stringify({schema:'pac.intent/v1',events,unknownEvents,scenarios:[{id:'reject',steps:[[event,null]]}]})
 assert.equal((await guardCompilation(compile(example),make('declne'))).diagnostics[0].code,'INVALID_INTENT_EVENT')
 assert.equal((await guardCompilation(compile(example),make('decline'))).ok,true)
 assert.equal((await guardCompilation(compile(example),make('future_event',['future_event']))).ok,true)
 const added=compile({...example,edges:[...example.edges,['draft','future_event','declined']]})
 assert.equal((await guardCompilation(added,make('future_event',['future_event']))).diagnostics[0].code,'INTENT_UNDECLARED_GRAPH_EVENT')
})
