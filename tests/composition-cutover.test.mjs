import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {createComposer} from '../packages/pac-appgen/composition/host.mjs';
const repo=new URL('../',import.meta.url),ref=new URL('references/compiler-core/composition/',repo);
const hash=x=>createHash('sha256').update(x).digest('hex');
const sha='0'.repeat(64);
const original=await readFile(new URL('legacy-compose.txt',ref),'utf8');
assert.equal(hash(original),'4278a8bdd6a527d1eae130a57c07d29226824b42281059b9717154849b3fb5a9');
const code=original.replaceAll(/(from ')\.\.?\/[^']+'/g,match=>{
 const path=match.slice(6,-1);
 return 'from '+JSON.stringify(new URL(path,new URL('packages/pac-appgen/',repo)).href);
});
const {compose:oracle}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const policy=JSON.parse(await readFile(new URL('compose.pac.json',ref)));
const baseline=JSON.parse(await readFile(new URL('baseline.json',ref)));
const fragment=(data={})=>({schema:'pac.fragment/v1',...data});
const composed=(imports,app={})=>({schema:'pac.compose/v1',app:{description:'Independent composition fixture',id:'review',initial:'start',terminal:['done'],title:'Independent composition fixture',...app},imports});

test('lock binds authored source, generated module and host; legacy exists only as a pinned oracle',async()=>{
 const lock=JSON.parse(await readFile(new URL('references/pac-studio/compiler-lock.json',repo)));
 const run=execFileSync(process.execPath,[fileURLToPath(new URL('regenerate.mjs',ref))]);
 assert.deepEqual(run,await readFile(new URL('packages/pac-appgen/composition/compose.generated.mjs',repo)));
 for(const path of ['packages/pac-appgen/compose.mjs','packages/pac-appgen/composition/io.mjs','packages/pac-appgen/composition/host.mjs',
   'packages/pac-appgen/composition/compose.generated.mjs','references/compiler-core/composition/compose.pac.json'])
   assert.equal(hash(await readFile(new URL(path,repo))),lock.entries[path]);
 for(const row of baseline){
  const src=fileURLToPath(new URL(row.path,repo));
  const a=JSON.stringify(await compose(src));
  assert.equal(hash(a),row.hash);
  assert.equal(a,JSON.stringify(await oracle(src)));
 }
});

test('composition preserves DFS merge order, single admission, and five profile classes',async()=>{
 const work=await mkdtemp(join(tmpdir(),'pac-compose-fixture-'));
 await mkdir(join(work,'nested'));
 async function add(path,data){
  const bytes=Buffer.from(typeof data==='string'?data:JSON.stringify(data));
  await writeFile(join(work,path),bytes,{flag:'wx'});return {path,sha256:hash(bytes)};
 }
 const leaf=await add('nested/leaf.json',fragment({roles:{reader:'Read'},states:['start']}));
 const main=await add('nested/main.json',fragment({imports:[{path:'leaf.json',sha256:leaf.sha256}],states:['done'],edges:[['start','close','done']]}));
 const profileKinds=['query','command','view','subscription','media'];
 const profiles=await Promise.all(profileKinds.map(kind=>add(kind+'.json',{schema:'pac.'+kind+'-profile/v1',description:kind})));
 const design=await add('DESIGN.md','# Independent design\n');
 await add('root.json',composed([main,leaf,design,...profiles]));
 const src=join(work,'root.json'),result=await compose(src);
 assert.equal(JSON.stringify(result),JSON.stringify(await oracle(src)));
 assert.deepEqual(result.app.machine.states,['start','done']);
 assert.deepEqual(result.provenance.imports.map(x=>x.path),[leaf.path,main.path,design.path,...profiles.map(x=>x.path)]);
 assert.equal(result.designs[0].source,'# Independent design\n');
 for(const k of profileKinds)assert.equal(result[k+'Profiles'][0].source.description,k);
 const reduced=structuredClone(policy);
 reduced.admission.maxDepth=1;
 await assert.rejects(()=>createComposer(reduced)(src),{message:'import budget exceeded'});
});

test('path, digest, cycle, duplicate, array schema, and forbidden authority rejection match the oracle',async t=>{
 const work=await mkdtemp(join(tmpdir(),'pac-compose-denials-'));
 await mkdir(join(work,'app'));
 const outside=join(work,'outside.json');
 await writeFile(outside,JSON.stringify(fragment()),{flag:'wx'});
 const root=join(work,'app');
 async function add(path,data){
  const bytes=Buffer.from(typeof data==='string'?data:JSON.stringify(data));
  await writeFile(join(root,path),bytes,{flag:'wx'});return {path,sha256:hash(bytes)};
 }
 const valid=await add('valid.json',fragment({roles:{viewer:'Read'},product:{screen:'base'}}));
 const duplicate=await add('duplicate.json',fragment({roles:{viewer:'Other'}}));
 const authority=await add('authority.json',fragment({product:{screen:'forged'}}));
 const singleton=await add('singleton.json',fragment({actions:{constructor:{}}}));
 const array=await add('array.json',{schema:['pac.query-profile/v1']});
 const nested=await add('broken.json',fragment({imports:{}}));
 const unknown=await add('unknown.json',fragment({rootSecret:'out of contract'}));
 const oversize=await add('DESIGN.md','x'.repeat(16385));
 await symlink(outside,join(root,'symlink.json'));
 const cases=[
  ['path',composed([{path:'../outside.json',sha256:sha}]),'invalid import pin'],
  ['symlink',composed([{path:'symlink.json',sha256:sha}]),'import leaves root or points through a symlink'],
  ['digest',composed([{...valid,sha256:sha}]),'import hash mismatch: valid.json'],
  ['conflict',composed([valid,{...valid,sha256:sha}]),'conflicting import pin: valid.json'],
  ['cycle',composed([{path:'cycle.json',sha256:sha}]),'import cycle: cycle.json'],
  ['duplicate',composed([valid,duplicate]),'duplicate or invalid roles.viewer'],
  ['authority',composed([valid,authority]),'duplicate product contract'],
  ['constructor',composed([singleton]),'duplicate or invalid actions.constructor'],
  ['array-schema',composed([array]),'invalid subcontract: array.json'],
  ['nested',composed([nested]),'invalid nested imports'],
  ['unknown',composed([unknown]),'invalid subcontract: unknown.json'],
  ['design',composed([oversize]),'oversize DESIGN.md: DESIGN.md'],
  ['metadata',composed([],{rogue:true}),'invalid app metadata']
 ];
 for(const [name,doc,message] of cases){
  await add(name+'-root-temp.json',doc);
  const path=join(root,name+'-root-temp.json');
  if(name==='cycle'){
   await add('cycle.json',composed([{path:'cycle.json',sha256:sha}]));
   await assert.rejects(()=>compose(join(root,'cycle.json')),{message});
   await assert.rejects(()=>oracle(join(root,'cycle.json')),{message});continue;
  }
  await assert.rejects(()=>compose(path),{message});await assert.rejects(()=>oracle(path),{message});
 }
 t.diagnostic(JSON.stringify({baselineCases:baseline.length,negativeCases:cases.length,admittedProfileKinds:5}));
});
