import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';
import {createApp} from '../../../packages/pac-appgen/runtime.mjs';

const here=new URL('.',import.meta.url);
const source=JSON.parse(readFileSync(new URL('app.pac.json',here)));
const observed=['semantic_core','targets','fixed_point','isolated','independent','release'];
const codes=['SEMANTIC_CORE_NOT_GENERATED','TARGETS_NOT_GENERATED','BOOTSTRAP_FIXED_POINT_MISSING',
 'STAGE_ZERO_ISOLATION_MISSING','INDEPENDENT_QUALIFICATION_MISSING','RELEASE_INTEGRATION_MISSING'];
const dispatch=(app,input,role='verifier')=>app.dispatch({id:'sealed_reference',role},'qualify_release',
 {key:'selfhost_fixture_01',revision:0,input});

test('each missing receipt blocks generated release and leaves revision untouched',()=>{
 const {plan}=compileApp(source);
 const positive=Object.fromEntries(observed.map(key=>[key,true]));
 for(const [i,key] of observed.entries()){
  const app=createApp(plan);
  const result=dispatch(app,{...positive,[key]:false});
  assert.equal(result.ok,false);
  assert.equal(result.code,codes[i]);
  assert.equal(app.read().revision,0);
  assert.equal(app.read().fields.verified,false);
 }
 const app=createApp(plan);
 assert.equal(dispatch(app,positive,'author').code,'ACTOR_DENIED');
 assert.equal(dispatch(app,{...positive,fixed_point:'true'}).code,'BAD_INPUT');
 assert.equal(dispatch(app,positive).ok,true);
 assert.equal(app.read().fields.verified,true);
});

test('the actual checkout may report blockers but cannot publish an unverified release',()=>{
 const execute=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('status.mjs',here)),...args],
 {encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH??'',PAC_SELF_HOSTED:'true'}});
 const checked=execute();
 assert.equal(checked.status,0,checked.stderr);
 const status=JSON.parse(checked.stdout);
 assert.equal(status.qualified,false);
 assert.deepEqual(status.blockers.map(x=>x.code),codes);
 assert.equal(status.firstRejection,codes[0]);
 assert.ok(status.currentCompiler.remainingHostCode.length>=7);
 assert.equal(execute('--require-self-hosted').status,1);
 assert.equal(execute('--assume-self-hosted').status,1);
});
