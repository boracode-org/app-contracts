import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {compileQueryArtifacts} from '../packages/pac-compiler/query-artifacts.mjs';
import {compileQueryProfile} from '../packages/pac-compiler/query-profile.mjs';
import {createTargetRenderer} from '../packages/pac-compiler/machine/host.mjs';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {composeQueryProfiles} from '../packages/pac-appgen/query-composition.mjs';
const repo=new URL('../',import.meta.url);
const ref=new URL('references/compiler-core/query-emission/',repo);
const digest=x=>createHash('sha256').update(x).digest('hex');
const read=p=>readFileSync(new URL(p,repo));
const origin=readFileSync(new URL('legacy-emitter.txt',ref),'utf8');
assert.equal(digest(origin),'ba172c21a4e6bd7a58fcd04be5218e71d10c023d08ca6b08f23e5222549ed0c8');
const source=origin.replace("'./query-profile.mjs'",JSON.stringify(new URL('packages/pac-compiler/query-profile.mjs',repo).href));
const {compileQueryArtifacts:oracle}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const inputs=['catalog','crm'].map(id=>JSON.parse(read('packages/pac-compiler/query-fixtures/'+id+'.profile.json')));
const generated='packages/pac-compiler/query-emission/targets.generated.mjs';
const policyPath='references/compiler-core/query-emission/query-emission.pac.json';
test('query emitter regenerates sealed bytes and matches pinned oracle across real and maximal profiles',()=>{
 const lock=JSON.parse(read('references/pac-studio/compiler-lock.json')).entries;
 assert.deepEqual(execFileSync(process.execPath,[fileURLToPath(new URL('regenerate.mjs',ref))]),read(generated));
 for(const name of ['packages/pac-compiler/query-artifacts.mjs',generated,policyPath])assert.equal(digest(read(name)),lock[name]);
 for(const p of inputs)assert.deepEqual(compileQueryArtifacts(p),oracle(p));
 const aliases=Array.from({length:40},(_,i)=>'col_'+i);
 const select=Object.fromEntries(aliases.map(k=>[k,'amount']));
 const filter=Object.fromEntries(aliases.map(k=>[k,['eq','lt','lte','gt','gte']]));
 const queries=Object.fromEntries(Array.from({length:64},(_,i)=>['lookup_'+i,{entity:'record',roles:['reader'],select,filter,sort:aliases,maxPage:100}]));
 const large={schema:'pac.query-profile/v1',id:'large',roles:['reader'],entities:{record:{
  id:'id',tenant:'tenant',fields:{id:{type:'id'},tenant:{type:'id'},amount:{type:'money',currency:'UGX'}},
  access:{reader:{read:['id','tenant','amount'],where:[]}}
 }},queries};
 const result=compileQueryArtifacts(large);
 assert(result.artifacts['query-openapi.json'].length>2*1024*1024);
 assert.deepEqual(result,oracle(large));
});
test('Studio, Jellyfin and eShop use ordinary composition without query authorization changes',async()=>{
 for(const p of ['references/pac-studio/app.pac.json','references/jellyfin/app.pac.json','references/eshopondapr/realtime/app.pac.json']){
  const {app,queryProfiles:leaves}=await compose(fileURLToPath(new URL(p,repo)));
  assert(Array.isArray(leaves));
  for(const {source} of leaves){
   const previous=oracle(source), current=compileQueryArtifacts(source);
   assert.deepEqual(current.plan,previous.plan);
   const now=JSON.parse(current.artifacts['query-openapi.json']), old=JSON.parse(previous.artifacts['query-openapi.json']);
   for(const q of current.plan.queries.filter(q=>q.requireId)){
    const route='/queries/'+q.name, schema=now.paths[route].post.requestBody.content['application/json'].schema;
    assert.deepEqual(schema.required,['filters']);
    assert.equal(schema.properties.filters.minItems,1);assert.equal(schema.properties.filters.maxItems,1);
    assert.deepEqual(Object.keys(schema.properties).sort(),['filters','limit']);
    old.paths[route]=now.paths[route];
   }
   assert.deepEqual(now,old);
  }
  const composed=composeQueryProfiles(leaves,app);
  if(leaves.length)assert(composed?.plan?.queries.length>0);
 }
});
test('authored response wording changes only query OpenAPI and malformed target expressions fail closed',()=>{
 const policy=JSON.parse(read(policyPath));
 const original=JSON.stringify(policy.operation);
 assert(original.includes('Authorized result page'));
 const changed=JSON.parse(original.replace('Authorized result page','Query result after authentication'));
 const names=['query-operation.json'];
 const render=p=>createTargetRenderer(p,'pac.query-operation-compiler/v1',names);
 const query=compileQueryProfile(inputs[0]).queries[0];
 const a=JSON.parse(render(policy.operation)({query,exactId:false,none:null})[names[0]]);
 const b=JSON.parse(render(changed)({query,exactId:false,none:null})[names[0]]);
 const route='/queries/'+query.name;
 assert.equal(b[route].post.responses['200'].description,'Query result after authentication');
 b[route].post.responses['200'].description='Authorized result page';
 assert.deepEqual(a,b);
 const malformed={...policy.operation,artifacts:{'query-operation.json':['http','https://example.test']}};
 assert.throws(()=>render(malformed),/INVALID_SEMANTIC_IR/);
});
