import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {compileApp} from '../packages/pac-appgen/compile.mjs';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {createValidator} from '../packages/pac-appgen/app-semantics/host.mjs';
const repo=new URL('../',import.meta.url),ref=new URL('references/compiler-core/app-semantics/',repo);
const digest=x=>createHash('sha256').update(x).digest('hex');
const orig=readFileSync(new URL('legacy-compile.txt',ref),'utf8');
assert.equal(digest(orig),'3886060ecac1538e3c217d8989264e5d47601f7542f81aa50c188e3c33e12eb2');
const old=orig.replaceAll(/from '\.\.?\/[^']+'/g,match=>'from '+JSON.stringify(new URL(match.slice(6,-1),new URL('packages/pac-appgen/',repo)).href));
const {compileApp:oracle}=await import('data:text/javascript;base64,'+Buffer.from(old).toString('base64'));
const paths=['examples/commerce-checkout/app.pac.json','examples/commerce-checkout/product.pac.json',
 'references/appointment-availability/app.pac.json','references/compiler-core/ownership/app.pac.json','references/compiler-core/selfhost/app.pac.json',
 'references/eshopondapr/ordering.pac.json','references/eshopondapr/realtime/app.pac.json','references/jellyfin/app.pac.json','references/pac-studio/app.pac.json'];
const roots=await Promise.all(paths.map(async p=>(await compose(fileURLToPath(new URL(p,repo)))).app));
const out=(fn,x)=>{try{return JSON.stringify(fn(x));}catch(e){return e.message;}};
test('generated app semantics reproduce exact locked bytes and validate the published app roots',()=>{
 const lock=JSON.parse(readFileSync(new URL('references/pac-studio/compiler-lock.json',repo))).entries;
 const generated='packages/pac-appgen/app-semantics/validator.generated.mjs';
 const emitted=execFileSync(process.execPath,[fileURLToPath(new URL('regenerate.mjs',ref))]);
 assert.deepEqual(emitted,readFileSync(new URL(generated,repo)));
 for(const p of [generated,'packages/pac-appgen/app-semantics/host.mjs','references/compiler-core/app-semantics/semantics.pac.json'])
  assert.equal(lock[p],digest(readFileSync(new URL(p,repo))));
 for(const x of roots)assert.equal(JSON.stringify(compileApp(x)),JSON.stringify(oracle(x)));
});
test('roles, handlers, events, guards, field types and declared writes fail with the expected diagnostic',t=>{
 let count=0;
 for(const app of roots){
  const first=Object.keys(app.actions)[0],field=Object.keys(app.fields)[0];
  const writes=Object.keys(app.actions[first].set);
  const invalid=[
   [x=>{x.actions[first].roles=['rogue'];},'invalid action roles'],
   [x=>{delete x.actions[first];},'missing handler'],
   [x=>{x.actions[first].emit='not an id';},'invalid integration event'],
   [x=>{x.actions[first].input.extra={type:'float'};},'invalid field type'],
   [x=>{x.actions[first].input.extra={type:'integer',min:3,max:0};},'invalid numeric bound'],
   [x=>{x.actions[first].checks=[{rule:['eq',['field','missing'],true],code:'BAD'}];},'unknown expression path'],
   [x=>{x.actions[first].checks=[{rule:['gt',1,false],code:'BAD'}];},'incompatible expression operands'],
   [x=>{x.actions[first].checks=[{rule:['xor',true,false],code:'BAD'}];},'invalid operator'],
   [x=>{x.actions[first].set.undeclared=true;},'cross-service state write: undeclared']
  ];
  if(field)invalid.push([x=>{x.fields[field].owner='rogue';},'invalid state field '+field]);
  if(writes.length)invalid.push([x=>{x.actions[first].set[writes[0]]=x.fields[writes[0]].type==='boolean'?0:true;},'invalid assignment type']);
  for(const [alter,reason] of invalid){
   const draft=structuredClone(app);alter(draft);
   assert.equal(out(oracle,draft),reason);
   assert.equal(out(compileApp,draft),reason);count++;
  }
 }
 const rule=JSON.parse(readFileSync(new URL('semantics.pac.json',ref)));
 const app=structuredClone(roots[4]),name=Object.keys(app.actions)[0];
 app.actions[name].checks=[{rule:['eq',true,true],code:'CHECK'}];
 assert.doesNotThrow(()=>compileApp(app));
 rule.operators.eq.operands='integer';
 assert.throws(()=>createValidator(rule).validate(app),{message:'incompatible expression operands'});
 t.diagnostic(JSON.stringify({roots:roots.length,diagnosticControls:count,policyMutation:'equality operand type'}));
});
