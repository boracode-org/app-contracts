import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
import {performance} from 'node:perf_hooks';

const checkout=new URL('../../../',import.meta.url);
const [file]=process.argv.slice(2);
if(!file||process.argv.length!==3)throw Error('Pass the original, pinned stage-zero compile.mjs file.');
const source=readFileSync(file);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(sha(source),'cd44158c3af2b3fcc1248aa26e7b801fd81377cc00b20e95b39781c5049c1287');
const stageZeroSource=source.toString().replace("'../pac-compiler/spec.mjs'",JSON.stringify(new URL('packages/pac-compiler/spec.mjs',checkout).href));
const {compileApp:old}=await import('data:text/javascript;base64,'+Buffer.from(stageZeroSource).toString('base64'));
const paths=[
 'examples/commerce-checkout/app.pac.json','examples/commerce-checkout/product.pac.json',
 'references/appointment-availability/app.pac.json','references/compiler-core/ownership/app.pac.json',
 'references/eshopondapr/ordering.pac.json','references/eshopondapr/realtime/app.pac.json',
 'references/jellyfin/app.pac.json','references/pac-studio/app.pac.json'
];
const apps=await Promise.all(paths.map(async path=>(await compose(fileURLToPath(new URL(path,checkout)))).app));
const outcome=(compiler,input)=>{
 try{return {data:JSON.stringify(compiler(input))};}catch(e){return {error:e.message};}
};
const same=(input,label)=>assert.deepEqual(outcome(compileApp,input),outcome(old,input),label);
const report={roots:{},mutants:{wrongWriter:0,unknownWriter:0,missingField:0,unknownOwner:0},milliseconds:{}};
for(const [i,app] of apps.entries()){
 same(app,paths[i]);
 report.roots[paths[i]]=sha(outcome(old,app).data);
 for(const [name,action] of Object.entries(app.actions)){
  const add=(type,edit)=>{
   const candidate=structuredClone(app);edit(candidate);same(candidate,paths[i]+' '+name+' '+type);
   report.mutants[type]++;
  };
  add('unknownWriter',a=>{a.actions[name].service='not_registered';});
  if(Object.keys(action.set).length)
   for(const service of Object.keys(app.services))if(service!==action.service)add('wrongWriter',a=>{a.actions[name].service=service;});
  for(const field of Object.keys(action.set))
   add('missingField',a=>{delete a.fields[field];});
 }
 for(const field of Object.keys(app.fields)){
  const candidate=structuredClone(app);candidate.fields[field].owner='not_registered';same(candidate,paths[i]+' '+field);
  report.mutants.unknownOwner++;
 }
}
const artifact=new URL('packages/pac-appgen/ownership.generated.json',checkout);
const baseline=JSON.stringify(old(apps[3]).plan,null,2)+'\n';
assert.equal(readFileSync(artifact,'utf8'),baseline);
report.stageZeroOwnershipSha256=sha(baseline);
const run=fn=>{const start=performance.now();for(const app of apps)fn(app);return performance.now()-start;};
for(let i=0;i<40;i++){run(old);run(compileApp);}
const a=[],b=[];
for(let i=0;i<150;i++){if(i%2===0){a.push(run(old));b.push(run(compileApp));}else{b.push(run(compileApp));a.push(run(old));}}
const quantile=(xs,q)=>+xs.sort((a,b)=>a-b)[Math.ceil(xs.length*q)-1].toFixed(4);
report.milliseconds={oldMedian:quantile(a,.5),oldP95:quantile(a,.95),promotedMedian:quantile(b,.5),promotedP95:quantile(b,.95)};
assert(report.milliseconds.promotedMedian-report.milliseconds.oldMedian<0.5,'median eight-app suite overhead below 0.5 ms');
console.log(JSON.stringify(report,null,2));
