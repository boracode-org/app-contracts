import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import test from 'node:test'
import {guardCompilation,intentExample,parseIntent} from './intent-check.mjs'
import {compile,example} from './spec.mjs'
const check=JSON.stringify(intentExample)
const swapped={...example,edges:[['draft','submit','review'],['review','approve','declined'],['review','decline','approved']]}
test('intent blocks a valid graph with swapped approval and decline, without emitting artifacts',()=>{
 const c=compile(swapped)
 assert.equal(c.ok,true)
 const r=guardCompilation(c,check)
 assert.equal(r.ok,false)
 assert.equal(r.artifacts,undefined)
 assert.deepEqual(r.diagnostics[0],{code:'INTENT_MISMATCH',path:'approval.steps.1',from:'review',event:'approve',expected:'approved',actual:'declined',pass:false})
})
test('positive and negative sequence guards independently check state',()=>{
 const r=guardCompilation(compile(example),check)
 assert.equal(r.ok,true)
 assert.equal(r.intent.scenarios[1].steps[1].from,'draft')
 assert.equal(r.intent.scenarios[0].steps[2].actual,null)
 assert.deepEqual(JSON.parse(r.artifacts['intent-receipt.json']),r.intent)
 assert.equal(Object.keys(guardCompilation(compile(example),'').artifacts).length,6)
})
test('strict intent schema and unknown outcomes fail closed',()=>{
 const a=structuredClone(intentExample);a.scenarios[1].id=a.scenarios[0].id
 assert.throws(()=>parseIntent(JSON.stringify(a)),/INVALID_INTENT_SCENARIO/)
 assert.equal(guardCompilation(compile(example),'{').diagnostics[0].code,'INVALID_INTENT_JSON')
 a.scenarios=[{id:'check',steps:[['submit','novel']]}]
 assert.equal(guardCompilation(compile(example),JSON.stringify(a)).diagnostics[0].code,'INTENT_UNKNOWN_STATE')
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
