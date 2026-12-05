import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,readdirSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compile as stageZeroMachine} from './legacy-spec.mjs';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
import {checkFieldWrite} from '../../../packages/pac-appgen/ownership.mjs';
import {seed} from './host.mjs';
const here=new URL('.',import.meta.url), repo=new URL('../../../',here);
const source=JSON.parse(readFileSync(new URL('semantic.pac.json',here)));
const digest=x=>createHash('sha256').update(x).digest('hex');
const work=mkdtempSync(join(process.env.PAC_SEMANTIC_TEST_WORK??tmpdir(),'pac-semantic-'));
const modes=0o644;
function stage(name,artifact){
 const dir=join(work,name);mkdirSync(dir);
 copyFileSync(new URL('packages/pac-compiler/machine/host.mjs',repo),join(dir,'host.mjs'));
 copyFileSync(new URL('stage.mjs',here),join(dir,'stage.mjs'));
 writeFileSync(join(dir,'compiler.mjs'),artifact,{mode:modes,flag:'wx'});
 return dir;
}
function invoke(dir,cwd,args,options={}){
 const allow=['compiler.mjs','host.mjs','stage.mjs'].map(x=>'--allow-fs-read='+join(dir,x));
 return spawnSync(process.execPath,['--permission',...allow,...args],{cwd,timeout:5000,maxBuffer:131072,encoding:'utf8',env:{TZ:'UTC',...options.env},input:options.input});
}
function run(dir,op,input,env){
 const r=invoke(dir,dir,[join(dir,'stage.mjs')],{env,input:JSON.stringify({op,input})});
 assert.equal(r.status,0,r.stderr);
 return JSON.parse(r.stdout);
}
const fixture={schema:'pac.machine/v1',id:'review_fixture',initial:'draft',
 states:['draft','review','accepted','declined','done'],terminal:['done'],
 edges:[['draft','submit','review'],['review','accept','accepted'],['review','decline','declined'],
 ['accepted','finish','done'],['declined','archive','done']]};
const reversed={...fixture,states:[...fixture.states].reverse(),edges:[...fixture.edges].reverse()};
const stalled={...fixture,states:[...fixture.states,'stalled'],edges:[...fixture.edges,['review','stall','stalled'],['stalled','retry','stalled']]};
const nondet={...fixture,edges:[...fixture.edges,['review','accept','declined']]};
const orphan={...fixture,states:[...fixture.states,'orphan']};
const minimal=result=>result.ok?{ok:true,spec:result.spec}:result;
const boot=seed(source);
const one=stage('one',boot);
const next=run(one,'lower',source,{TZ:'Africa/Kampala'});
const two=stage('two',next.artifact);
const third=run(two,'lower',source,{TZ:'Pacific/Honolulu'});
const three=stage('three',third.artifact);

test('generated stage one builds two, and stage two independently builds identical three',()=>{
 assert.equal(next.ok,true);
 assert.equal(third.ok,true);
 assert.equal(next.artifact,third.artifact);
 const inventory=dir=>Object.fromEntries(readdirSync(dir).sort().map(name=>[name,
   {mode:statSync(join(dir,name)).mode&0o777,sha256:digest(readFileSync(join(dir,name)))}]));
 assert.deepEqual(inventory(two),inventory(three));
 assert.equal(invoke(two,two,[join(two,'stage.mjs')],{input:' '.repeat(65537)}).status,1);
 assert.equal(third.artifact.includes('spec.mjs'),false);
 const forbidden=invoke(two,two,['--input-type=module','--eval',
   'import {readFileSync} from "node:fs";readFileSync('+JSON.stringify(join(one,'compiler.mjs'))+');']);
 assert.notEqual(forbidden.status,0);
 assert.match(forbidden.stderr,/ERR_ACCESS_DENIED/);
 const deniedSource=invoke(two,two,['--input-type=module','--eval',
   'import {readFileSync} from "node:fs";readFileSync('+JSON.stringify(fileURLToPath(new URL('../../../packages/pac-compiler/spec.mjs',here)))+');']);
 assert.notEqual(deniedSource.status,0);
 assert.match(deniedSource.stderr,/ERR_ACCESS_DENIED/);
});

test('pinned positive and negative graph cases plus verified stage-zero parity',async()=>{
 const exact=[
  [stalled,[{code:'NO_TERMINAL_PATH',path:'states.stalled'}]],
  [nondet,[{code:'NONDETERMINISTIC',path:'edges.5'}]],
  [orphan,[{code:'UNREACHABLE',path:'states.orphan'},{code:'NO_TERMINAL_PATH',path:'states.orphan'}]]
 ];
 for(const [x,diagnostics] of exact)assert.deepEqual(run(three,'machine',x),{ok:false,diagnostics});
 assert.deepEqual(run(three,'machine',fixture),run(three,'machine',reversed));
 const paths=['examples/commerce-checkout/app.pac.json','examples/commerce-checkout/product.pac.json',
 'references/appointment-availability/app.pac.json','references/compiler-core/ownership/app.pac.json',
 'references/eshopondapr/ordering.pac.json','references/eshopondapr/realtime/app.pac.json',
 'references/jellyfin/app.pac.json','references/pac-studio/app.pac.json','references/compiler-core/selfhost/app.pac.json'];
 const roots=await Promise.all(paths.map(async path=>(await compose(fileURLToPath(new URL(path,repo)))).app.machine));
 for(const x of [fixture,reversed,stalled,nondet,orphan,null,{...fixture,schema:'unknown'},
 {...fixture,initial:'bogus',terminal:['missing'],edges:[...fixture.edges,['done','retry','bogus']]},
 ...roots]){
  assert.deepEqual(run(three,'machine',x),minimal(stageZeroMachine(x)));
 }
});

test('generated compiler owns decisions: a contract-only mutation changes exactly the stalled diagnostic',()=>{
 const altered=structuredClone(source);
 altered.programs.machine.find(x=>x.code==='NO_TERMINAL_PATH').code='MUTATED_NO_EXIT';
 const lowered=run(two,'lower',altered);
 assert.equal(lowered.ok,true);
 const mutant=stage('mutant',lowered.artifact);
 assert.deepEqual(run(mutant,'machine',stalled),{ok:false,diagnostics:[{code:'MUTATED_NO_EXIT',path:'states.stalled'}]});
 assert.deepEqual(run(mutant,'machine',fixture),run(three,'machine',fixture));
 const invalid={...source,hostAbi:'unsupported'};
 assert.deepEqual(run(two,'lower',invalid),{ok:false,diagnostics:[{code:'UNSUPPORTED_HOST_ABI',path:'hostAbi'}]});
});

test('typed write-policy program preserves stock attempt outcomes',()=>{
 for(const [writer_service,field_id,owner_service] of [[-1,5,1],[1,-1,1],[1,1,-1],[1,4,2],[39,39,39]]){
  const expected=checkFieldWrite(writer_service,field_id,owner_service);
  const actual=run(three,'write',{writer_service,field_id,owner_service});
  assert.equal(actual[0]?.code??null,expected);
 }
 assert.equal(run(three,'write',{writer_service:[0],field_id:0,owner_service:0})[0].code,'BAD_INPUT');
});
test('stage receipt',t=>t.diagnostic(JSON.stringify({stageTwoSha256:digest(next.artifact),stageThreeSha256:digest(third.artifact),
  filesystemBoundary:'Node permission model with exact file allowlist; prior stage and stage-zero reads denied',
  fullNetworkIsolationQualified:false,phase:'semantic IR, checks and contract-authored machine target emission'})));

test('generated third stage emits all six artifacts byte-for-byte on nine reference roots',async t=>{
 const paths=['examples/commerce-checkout/app.pac.json','examples/commerce-checkout/product.pac.json',
  'references/appointment-availability/app.pac.json','references/compiler-core/ownership/app.pac.json',
  'references/eshopondapr/ordering.pac.json','references/eshopondapr/realtime/app.pac.json','references/jellyfin/app.pac.json',
  'references/pac-studio/app.pac.json','references/compiler-core/selfhost/app.pac.json'];
 const cases=[[null,fixture]];
 for(const path of paths)cases.push([path,(await compose(fileURLToPath(new URL(path,repo)))).app.machine]);
 const java=process.env.PAC_SEMANTIC_TLC_JAR;
 const {NODE_TEST_CONTEXT,...childEnv}=process.env;
 const emitted=[];
 for(const [index,[path,machine]] of cases.entries()){
  const result=run(three,'emit',machine);
  const old=stageZeroMachine(machine);
  assert.deepEqual(result,old,path??'independent branch/rejoin');
  const dir=join(work,'emitted-'+index);mkdirSync(dir);
  for(const [name,data] of Object.entries(result.artifacts))writeFileSync(join(dir,name),data,{flag:'wx'});
  const node=spawnSync(process.execPath,['--test','--test-reporter=tap','machine.test.mjs'],{cwd:dir,env:childEnv,encoding:'utf8',timeout:10000,maxBuffer:262144});
  assert.equal(node.status,0,node.stderr);
  assert.match(node.stdout,new RegExp('# pass '+result.generatedVectors+'(?:\\n|\\r)'));
  if(java){
   const tlc=spawnSync('java',['-Xmx192m','-XX:+UseParallelGC','-cp',java,'tlc2.TLC','-workers','1','PacModel'],{cwd:dir,encoding:'utf8',timeout:15000,maxBuffer:131072});
   assert.equal(tlc.status,0,tlc.stdout+tlc.stderr);
   assert.match(tlc.stdout,/No error has been found/);
  }
  emitted.push({path,vectors:result.generatedVectors,artifacts:Object.fromEntries(Object.entries(result.artifacts).map(([name,data])=>[name,digest(data)]))});
 }
 assert.deepEqual(run(three,'emit',fixture),run(three,'emit',reversed));
 const primary=run(three,'emit',fixture);
 const expected=[['draft','submit','review'],['review','accept','accepted'],['review','decline','declined'],['accepted','finish','done'],['declined','archive','done']];
 const files=join(work,'emitted-0','machine.mjs');
 const {step}=await import(pathToFileURL(files));
 for(const [state,event,target] of expected)assert.equal(step(state,event),target);
 assert.equal(step('done','submit'),null);
 assert.equal(step('draft','?'),null);
 assert.equal(primary.generatedVectors,30);
 assert.deepEqual(run(three,'emit',stalled),{ok:false,diagnostics:[{code:'NO_TERMINAL_PATH',path:'states.stalled'}]});
 const mutantSource=structuredClone(source);
 mutantSource.emission.artifacts['machine.mjs'][1]='// Contract-authored mutation\n'+mutantSource.emission.artifacts['machine.mjs'][1];
 const variant=stage('template-mutant',run(two,'lower',mutantSource).artifact);
 const mutation=run(variant,'emit',fixture);
 assert.equal(mutation.artifacts['machine.mjs'],'// Contract-authored mutation\n'+primary.artifacts['machine.mjs']);
 assert.deepEqual(Object.entries(mutation.artifacts).filter(([k,data])=>data!==primary.artifacts[k]).map(([k])=>k),['machine.mjs']);
 if(java){
  const dir=join(work,'tlc-terminal-drift');mkdirSync(dir);
  const stanza='  '+String.fromCharCode(92)+'/ /'+String.fromCharCode(92)+' state = "done"\n     /'+String.fromCharCode(92)+' state\' = "draft"\n     /'+String.fromCharCode(92)+' UNCHANGED sealedAt\n';
  writeFileSync(join(dir,'PacModel.tla'),primary.artifacts['PacModel.tla'].replace('Next ==\n','Next ==\n'+stanza));
  writeFileSync(join(dir,'PacModel.cfg'),primary.artifacts['PacModel.cfg']);
  const negative=spawnSync('java',['-Xmx192m','-XX:+UseParallelGC','-cp',java,'tlc2.TLC','-workers','1','PacModel'],{cwd:dir,encoding:'utf8',timeout:15000,maxBuffer:131072});
  assert.notEqual(negative.status,0);
  assert.match(negative.stdout,/Invariant TerminalStable is violated/);
 }
 t.diagnostic(JSON.stringify({generatedTargetsPerRoot:6,referenceRoots:paths.length,independentGraphCases:1,
  nodeVectors:emitted.reduce((acc,row)=>acc+row.vectors,0),tlcEligible:!!java,tlcPositive:java?cases.length:0,
  tlcRejectedTerminalDrift:!!java,emitted}));
});
