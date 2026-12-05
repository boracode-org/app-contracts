import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const work=mkdtempSync(join(process.env.PAC_STUDIO_TEST_WORK??repo,'studio-qualification-'));
const receipts=process.env.PAC_STUDIO_TEST_EVIDENCE;
const sha=data=>createHash('sha256').update(data).digest('hex');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const write=(path,o)=>writeFileSync(path,JSON.stringify(o,null,2)+'\n');
const bootstrap=join(repo,'packages/pac-toolchain/bootstrap.mjs');
const env={PATH:process.env.PATH??'/usr/bin:/bin',PAC_STUDIO_REPO:repo,PAC_STUDIO_WORK:work};
const source=join(repo,'references/pac-studio');
const expected=[
  ['open_workspace','opened','workspace_opened'],
  ['validate_contract','validated','contract_validated'],
  ['generate_artifacts','generated','artifacts_generated'],
  ['verify_build','verified','build_verified'],
  ['inspect_build','inspected','build_inspected'],
];

function invoke(executable,args=[],input,addEnv={}){
  const r=spawnSync(process.execPath,[executable,...args],{cwd:repo,input,
    encoding:'utf8',env:{...env,...addEnv},timeout:30000,maxBuffer:1024*1024});
  assert.equal(r.error,undefined,r.error?.message);
  return {code:r.status,value:JSON.parse(r.stdout),stderr:r.stderr};
}
function good(r){assert.equal(r.code,0,JSON.stringify(r));assert.equal(r.value.ok,true);return r.value;}
function denied(r,code,stage){
  assert.notEqual(r.code,0);assert.equal(r.value.ok,false);
  assert.equal(r.value.diagnostics[0].code,code,JSON.stringify(r.value));
  if(stage)assert.equal(r.value.diagnostics[0].stage,stage);
}
function scan(path){
  return readdirSync(path,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>{
    const f=join(x.parentPath,x.name),b=readFileSync(f);
    return [relative(path,f),statSync(f).mode&0o777,sha(b),b.length];
  }).sort((a,b)=>a[0].localeCompare(b[0],'en'));
}
function normalize(runtime){
  const copy=structuredClone(runtime);
  delete copy.artifact.location;
  return copy;
}
test('pinned stage zero, independent dual surface oracle, composed contract delta, and byte-identical dogfood',()=>{
  const stage0=join(work,'stage0'),second=join(work,'repeat');
  const a=good(invoke(bootstrap,[repo,stage0])), b=good(invoke(bootstrap,[repo,second]));
  assert.equal(a.digest,b.digest);
  assert.deepEqual(scan(stage0),scan(second));
  const sources=read(join(stage0,'compiler-source-manifest.json'));
  assert(Object.keys(sources.entries).length>=100);
  assert.equal(sources.entries['packages/pac-appgen/view-compile.mjs'],sha(readFileSync(join(repo,'packages/pac-appgen/view-compile.mjs'))));
  const commands=good(invoke(join(stage0,'cli.mjs'),['--help'])).commands;
  assert.deepEqual(commands.map(x=>x.command),[
    'open-workspace','validate-contract','generate-artifacts','verify-build','inspect-build',
  ]);
  const schema=read(join(stage0,'studio-request.schema.json'));
  assert.deepEqual(schema.required,['action','project']);
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.properties.action.enum,expected.map(x=>x[0]));
  const cli=join(stage0,'cli.mjs'),machine=join(stage0,'machine.mjs');
  const open=good(invoke(cli,['open-workspace','--project','jellyfin']));
  const valid=good(invoke(cli,['validate-contract','--project','jellyfin']));
  assert.equal(open.state,'opened');assert.equal(open.artifact,undefined);
  assert.equal(valid.state,'validated');assert.equal(valid.artifact,undefined);
  assert.equal(valid.contract.source,sha(readFileSync(join(repo,'references/jellyfin/app.pac.json'))));
  assert(valid.contract.imports.some(x=>x.path==='contracts/playback.json'));

  const p=good(invoke(cli,['inspect-build','--project','jellyfin']));
  const q=good(invoke(machine,[],jsonRequest('inspect_build','jellyfin')));
  assert.deepEqual(normalize(p),normalize(q));
  assert.deepEqual(p.steps.map(s=>[s.action,s.state,s.event]),expected);
  assert.equal(p.artifact.manifest.app,'fieldlight_media');
  assert.equal(p.artifact.manifest.media,true);
  assert(p.verification.openapiPaths.includes('/playback/feature_playback/open'));
  assert(p.verification.openapiPaths.includes('/queries/viewable_titles'));
  assert(p.verification.tests>=5); assert.equal(p.verification.passed,p.verification.tests); assert.equal(p.verification.failed,0);
  assert.deepEqual(scan(p.artifact.location),scan(q.artifact.location));

  const stage1=good(invoke(machine,[],jsonRequest('inspect_build','studio')));
  assert.equal(stage1.artifact.manifest.app,'pac_studio');
  assert.equal(stage1.artifact.sha256,a.digest);
  assert.equal(stage1.verification.passed,42); assert.equal(stage1.verification.failed,0);
  assert.deepEqual(scan(stage0),scan(stage1.artifact.location));
  const stage1Cli=good(invoke(join(stage1.artifact.location,'cli.mjs'),['validate-contract','--project','jellyfin']));
  assert.deepEqual(stage1Cli,valid);

  const fixtureDir=mkdtempSync(join(repo,'studio-oracle-'));
  const dirty=join(fixtureDir,'dirty');
  cpSync(source,dirty,{recursive:true,errorOnExist:true});
  writeFileSync(join(dirty,'contracts/workspace.json'),'{}\n');
  const registry=join(fixtureDir,'registry.json');
  const project=(base,output)=>({app:relative(repo,join(base,'app.pac.json')),
    scenarios:relative(repo,join(base,'scenarios.json')),output});
  write(registry,{schema:'pac.studio-workspace/v1',projects:{dirty:project(dirty,'application')}});
  const before=readdirSync(work);
  denied(invoke(machine,[],jsonRequest('inspect_build','dirty'),{PAC_STUDIO_REGISTRY:relative(repo,registry)}),
    'PAC_IMPORT_HASH_MISMATCH','validate_contract');
  denied(invoke(machine,[],jsonRequest('generate_artifacts','unlisted')),'PROJECT_NOT_ADMITTED','open_workspace');
  denied(invoke(machine,[],JSON.stringify({action:'generate_artifacts',project:'jellyfin',compiler_succeeded:true})),'REQUEST_INVALID');
  denied(invoke(cli,['inspect-build','--project','jellyfin'],undefined,{PAC_STUDIO_PRINCIPAL:'observer'}),'STUDIO_ROLE_DENIED');
  assert.deepEqual(readdirSync(work),before,'Denied calls created output directories');

  const otherSource=join(work,'changed-compiler');
  for(const path of Object.keys(sources.entries)){
    const out=join(otherSource,path);
    mkdirSync(join(out,'..'),{recursive:true});
    cpSync(join(repo,path),out,{errorOnExist:true});
  }
  const changedDependency=join(otherSource,'packages/pac-appgen/view-compile.mjs');
  writeFileSync(changedDependency,readFileSync(changedDependency,'utf8')+'\n// changed after trusted bootstrap\n');
  denied(invoke(machine,[],jsonRequest('generate_artifacts','jellyfin'),{PAC_STUDIO_REPO:otherSource}),'COMPILER_SOURCE_DRIFT');

  const altered=join(work,'altered');cpSync(stage0,altered,{recursive:true,errorOnExist:true});
  writeFileSync(join(altered,'workflow','openapi.json'),'{}\n');
  denied(invoke(join(altered,'machine.mjs'),[],jsonRequest('verify_build','jellyfin')),'STUDIO_ARTIFACT_TAMPERED','bootstrap');

  // A normal contract revision (not generated-source editing) changes CLI and
  // operation schema labels while retaining the same underlying compiler.
  const change=join(fixtureDir,'change');
  cpSync(source,change,{recursive:true,errorOnExist:true});
  const fragment=join(change,'contracts/workspace.json'),f=read(fragment);
  f.actions.open_workspace.label='Enter the admitted workspace';
  write(fragment,f);
  const webFragment=join(change,'contracts/build.json'), revisedWeb=read(webFragment);
  revisedWeb.actions.inspect_build.label='Check the verified local output';
  write(webFragment,revisedWeb);
  const root=join(change,'app.pac.json'), revised=read(root);
  revised.imports.find(x=>x.path==='contracts/build.json').sha256=sha(readFileSync(webFragment));
  revised.imports.find(x=>x.path==='contracts/workspace.json').sha256=sha(readFileSync(fragment));write(root,revised);
  write(registry,{schema:'pac.studio-workspace/v1',projects:{revised:project(change,'studio')}});
  const revisedBundle=good(invoke(machine,[],jsonRequest('generate_artifacts','revised'),{PAC_STUDIO_REGISTRY:relative(repo,registry)}));
  assert.notEqual(revisedBundle.artifact.sha256,a.digest);
  const updatedCli=good(invoke(join(revisedBundle.artifact.location,'cli.mjs'),['--help']));
  assert.equal(updatedCli.commands[0].label,'Enter the admitted workspace');
  const updatedApi=read(join(revisedBundle.artifact.location,'studio-request.schema.json'));
  assert.equal(updatedApi['x-pac-local-operations'][0].description,updatedCli.commands[0].label);
  const webPlan=read(join(revisedBundle.artifact.location,'workbench-plan.json'));
  assert.equal(webPlan.actions.run.label,'Check the verified local output');
  assert.equal(updatedCli.commands.find(x=>x.command==='inspect-build').label,webPlan.actions.run.label);
  assert.equal(updatedApi['x-pac-local-operations'].find(x=>x.action==='inspect_build').description,webPlan.actions.run.label);

  const guardedFragment=join(change,'contracts/build.json'),guarded=read(guardedFragment);
  guarded.actions.generate_artifacts.checks[0].rule=['eq',['arg','compiler_succeeded'],false];
  write(guardedFragment,guarded);
  revised.imports.find(x=>x.path==='contracts/build.json').sha256=sha(readFileSync(guardedFragment));write(root,revised);
  const deniedBundle=good(invoke(machine,[],jsonRequest('generate_artifacts','revised'),{PAC_STUDIO_REGISTRY:relative(repo,registry)}));
  const beforeGuard=readdirSync(work);
  denied(invoke(join(deniedBundle.artifact.location,'machine.mjs'),[],jsonRequest('generate_artifacts','jellyfin')),
    'STUDIO_GUARD_DENIED','generate_artifacts');
  assert.deepEqual(readdirSync(work),beforeGuard,'An authored denial must stop generation before the effect.');
  if(receipts){
    const capture={schema:'pac.studio-qualification/v1',runtime:process.version,
      evidenceScope:'Local synthetic Studio workflow; generated Jellyfin tests, no browser or production claim.',
      compilerLock:read(join(stage0,'compiler-lock.json')),
      compilerSources:{files:Object.keys(sources.entries).length,sha256:sha(readFileSync(join(stage0,'compiler-source-manifest.json')))},
      bootstrap:{artifacts:scan(stage0).length,repeatByteEqual:true,aggregateSha256:a.digest},
      surfaces:{cli:true,machine:true,schemas:true,normalizedReceiptsEqual:true,contractOnlyLabelBothSurfaces:true},
      reference:{app:p.artifact.manifest.app,media:true,artifacts:p.artifact.files.length,sha256:p.artifact.sha256,
        tests:p.verification,source:p.contract.source},
      dogfood:{stageOneByteEqualAcrossEveryArtifact:true,stageOneCLIReusedOnJellyfin:true,
        artifacts:stage1.artifact.files.length,sha256:stage1.artifact.sha256,tests:stage1.verification},
      negatives:['altered-import','unknown-project','external-proof','observer-role','authored-guard-before-effect','changed-compiler-source','altered-generated-file']};
    write(receipts,capture);
  }
});
function jsonRequest(action,project){return JSON.stringify({action,project});}
