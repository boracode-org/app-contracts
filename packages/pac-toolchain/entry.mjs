import {lstat,mkdir,mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compilePAC,emitBundle,inventory,pacCommand} from './bundle.mjs';
import {boundedFile,compilerFingerprint,diagnostic,digest,exact,fail,has,id,json,loadBoundedJSON,parseJSON,verifiedCompiler} from './common.mjs';

const parseFile=async path=>parseJSON(await readFile(path));
const asModule=path=>import(pathToFileURL(path).href);
async function readMachine(){
  const chunks=[];let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    if(size>4096)throw fail('REQUEST_TOO_LARGE','Machine request exceeds 4 KiB.');
    chunks.push(chunk);
  }
  try{return parseJSON(Buffer.concat(chunks));}
  catch{throw fail('REQUEST_INVALID','Machine input must be a single JSON request.');}
}
function readCLI(ops){
  const args=process.argv.slice(2);
  if(args.length===0||(args.length===1&&args[0]==='--help'))
    return {help:true,commands:ops.pipeline.map(x=>({command:ops.operations[x].command,label:ops.operations[x].label}))};
  const action=ops.pipeline.find(x=>ops.operations[x].command===args[0]);
  if(args.length!==3||args[1]!=='--project'||!action)throw fail('REQUEST_INVALID','Use an admitted command with --project <id>; see --help.');
  return {action,project:args[2]};
}
export async function admit(repo,key,project){
  const registry=await loadBoundedJSON(repo,key,65536),rows=registry?.projects;
  if(!exact(registry,['schema','projects'])||registry.schema!=='pac.studio-workspace/v1'||
      !rows||typeof rows!=='object'||Array.isArray(rows)||Object.keys(rows).length>16||!Object.keys(rows).every(id))
    throw fail('WORKSPACE_REGISTRY_INVALID','Invalid local project registry.');
  if(!has(rows,project))throw fail('PROJECT_NOT_ADMITTED','Project is not included in this workspace registry.');
  const selected=rows[project];
  if(!exact(selected,['app','scenarios','output'])||!['studio','application'].includes(selected.output))
    throw fail('PROJECT_NOT_ADMITTED','Project binding is invalid.');
  const source=await boundedFile(repo,selected.app,131072);
  const scenarios=await boundedFile(repo,selected.scenarios,131072);
  const policy=await boundedFile(repo,selected.app.replace(/[^/]+$/,'release-policy.json'),65536);
  return {source,scenarios,policy,output:selected.output};
}
async function draftAdmission(repo,admission,text){
  if(admission.output!=='application'||typeof text!=='string'||!text.isWellFormed()||Buffer.byteLength(text)>131072)
    throw fail('DRAFT_NOT_ADMITTED','Only a bounded application draft can be edited.');
  try{parseJSON(Buffer.from(text));}catch{throw fail('PAC_SOURCE_JSON_INVALID','Invalid App Contract JSON.');}
  const work=process.env.PAC_STUDIO_WORK?await realpath(process.env.PAC_STUDIO_WORK):null;
  if(!work||!(await lstat(work)).isDirectory())throw fail('WORK_DIRECTORY_REQUIRED','Set a dedicated local working directory.');
  const {compose}=await asModule(join(repo,'packages/pac-appgen/compose.mjs'));
  const original=await compose(admission.source.path);
  const base=dirname(admission.source.path), fresh=await mkdtemp(join(work,'pac-draft-'));
  for(const item of original.provenance.imports){
    const pinned=await boundedFile(base,item.path,131072);
    if(digest(pinned.data)!==item.sha256)throw fail('PAC_IMPORT_HASH_MISMATCH','An admitted original import changed.');
    const target=join(fresh,item.path);await mkdir(dirname(target),{recursive:true});
    await writeFile(target,pinned.data,{flag:'wx'});
  }
  async function save(name,data){
    const path=join(fresh,name);await writeFile(path,data,{flag:'wx'});return {path,data};
  }
  return {...admission,source:await save(basename(admission.source.path),Buffer.from(text)),
    scenarios:await save('scenarios.json',admission.scenarios.data),
    policy:await save('release-policy.json',admission.policy.data)};
}
async function validate(repo,admission){
  const [{compose},{compileApp},{verifyProfile}]=await Promise.all(
    ['compose.mjs','compile.mjs','policy.mjs'].map(name=>asModule(join(repo,'packages/pac-appgen',name))));
  let composition,plan;
  try {
    composition=await compose(admission.source.path);
    plan=compileApp(composition.app).plan;
  }catch(error){
    const m=/^import hash mismatch: ([a-zA-Z0-9_./-]+)$/.exec(error.message);
    if(m)throw fail('PAC_IMPORT_HASH_MISMATCH','Import hash mismatch: '+m[1]);
    if(error instanceof SyntaxError)throw fail('PAC_SOURCE_JSON_INVALID','Invalid App Contract JSON.');
    const why=String(error.message);
    throw fail('PAC_CONTRACT_INVALID',/^[a-zA-Z0-9 _.:,-]{1,160}$/.test(why)?why:'PAC composition or core validation rejected the contract.');
  }
  if(composition.provenance.rootSha256!==digest(admission.source.data))
    throw fail('PAC_SOURCE_CHANGED','App Contract bytes changed while validating.');
  const policy=verifyProfile(plan,parseJSON(admission.policy.data)),scenarios=parseJSON(admission.scenarios.data);
  if(!policy.ok)throw fail('PAC_RELEASE_POLICY','The local synthetic release policy rejected an effect.');
  if(!Array.isArray(scenarios)||scenarios.length<1||scenarios.length>64)
    throw fail('PAC_SCENARIOS_INVALID','The local profile requires 1 to 64 authored scenarios.');
  return {app:plan.machine.id,source:composition.provenance.rootSha256,imports:composition.provenance.imports,
    scenarios:digest(admission.scenarios.data),policy:digest(admission.policy.data)};
}
async function generate(repo,admission,validated,lock){
  if(!process.env.PAC_STUDIO_WORK)throw fail('WORK_DIRECTORY_REQUIRED','Set PAC_STUDIO_WORK to a dedicated local output directory.');
  const work=await realpath(process.env.PAC_STUDIO_WORK);
  if(!(await lstat(work)).isDirectory())throw fail('WORK_DIRECTORY_REQUIRED','PAC_STUDIO_WORK must name a directory.');
  const fresh=await mkdtemp(join(work,'pac-studio-')),root=join(fresh,'artifact');
  if(admission.output==='studio')await emitBundle({repo,source:admission.source.path,scenario:admission.scenarios.path,output:root,lock});
  else compilePAC(repo,admission.source.path,admission.scenarios.path,root);
  const product=admission.output==='studio'?join(root,'workflow'):root;
  const manifest=await parseFile(join(product,'artifact-manifest.json'));
  if(manifest.app!==validated.app||manifest.composition.rootSha256!==validated.source||
    json(manifest.composition.imports)!==json(validated.imports)||
    digest(await readFile(admission.scenarios.path))!==validated.scenarios||
    digest(await readFile(admission.policy.path))!==validated.policy)
    throw fail('PAC_BUILD_SOURCE_MISMATCH','Compiler output and inputs do not match the validated pins.');
  return {root,product,manifest,inventory:await inventory(root)};
}
async function verify(repo,g){
  const policy=await parseFile(join(g.product,'policy-receipt.json'));
  const files=new Set(g.inventory.map(x=>g.root===g.product?x.path:x.path.replace(/^workflow\//,'')));
  if(!policy.ok||!Array.isArray(g.manifest.outputs)||!g.manifest.outputs.every(x=>files.has(x))||
      !['app.test.mjs','machine.test.mjs','openapi.json','mcp-tools.json'].every(name=>files.has(name)))
    throw fail('PAC_ARTIFACTS_UNVERIFIED','Generated manifest, output coverage or policy receipt failed.');
  const stdout=pacCommand(repo,['--test','--test-reporter=tap',join(g.product,'machine.test.mjs'),
    join(g.product,'app.test.mjs')],'PAC_GENERATED_TEST_FAILED');
  const count=label=>Number(new RegExp('^# '+label+' ([0-9]+)$','m').exec(stdout)?.[1]);
  const tests=count('tests'),passed=count('pass'),failed=count('fail'),skipped=count('skipped');
  if(!Number.isSafeInteger(tests)||tests<1||passed!==tests||failed!==0||skipped!==0)
    throw fail('PAC_GENERATED_TEST_FAILED','Test reporter did not verify all generated tests.');
  if(json(g.inventory)!==json(await inventory(g.root)))
    throw fail('PAC_ARTIFACTS_UNVERIFIED','Artifacts changed during verification.');
  const api=await parseFile(join(g.product,'openapi.json')),mcp=await parseFile(join(g.product,'mcp-tools.json'));
  return {tests,passed,failed,skipped,openapiPaths:Object.keys(api.paths).sort(),mcpTools:mcp.tools.map(x=>x.name).sort()};
}
export async function execute(root,ops,request,{draft}={}){
  if(!exact(request,['action','project'])||!id(request.action)||!id(request.project)||!has(ops.operations,request.action))
    throw fail('REQUEST_INVALID','Specify an admitted action and project; no proof fields are accepted.');
  const role=process.env.PAC_STUDIO_PRINCIPAL??'local_developer';
  const actions=[...ops.operations[request.action].prerequisites,request.action];
  if(actions.some(a=>!ops.operations[a].roles.includes(role)))
    throw fail('STUDIO_ROLE_DENIED','This fixture principal cannot run the operation.');
  if(!process.env.PAC_STUDIO_REPO)throw fail('WORKSPACE_REQUIRED','Set PAC_STUDIO_REPO to the pinned local checkout.');
  const repo=await realpath(process.env.PAC_STUDIO_REPO);
  const lock=await parseFile(join(root,'compiler-lock.json'));
  const flow=await parseFile(join(root,'workflow/app.generated.json'));
  const {createApp}=await asModule(join(root,'workflow/runtime.mjs'));
  await verifiedCompiler(repo,lock);
  const sourceManifest=await parseFile(join(root,'compiler-source-manifest.json'));
  if(json(sourceManifest)!==json(await compilerFingerprint(repo)))
    throw fail('COMPILER_SOURCE_DRIFT','The current PAC compiler source tree does not match the sealed bootstrap build.');
  const app=createApp(flow),s={steps:[]};
  let phase='root';
  try{
    for(const action of actions){
      phase=action;
      const operation=ops.operations[action];
      if(app.read().state!==operation.from)throw fail('STUDIO_WORKFLOW','The generated workflow denied the transition.');
      const actor={id:'local-fixture',role};
      const command={key:'phase_'+String(s.steps.length).padStart(3,'0'),
        revision:app.read().revision,input:{[operation.compilerProofField]:true}};
      // Ask whether an effect with successful evidence could be admitted before
      // invoking it. Only this disposable runtime can see hypothetical evidence.
      const preflight=createApp(flow,{restored:app.snapshotForHost()}).dispatch(actor,action,command);
      if(!preflight.ok||preflight.state!==operation.to)
        throw fail('STUDIO_GUARD_DENIED','The App Contract does not permit this operation.');
      switch(operation.adapter){
        case 'admit_workspace':s.admission=await admit(repo,process.env.PAC_STUDIO_REGISTRY??'references/pac-studio/workspace.example.json',request.project);break;
        case 'validate_pac':
          if(draft!==undefined)s.admission=await draftAdmission(repo,s.admission,draft);
          s.validated=await validate(repo,s.admission);break;
        case 'generate_pac':s.generated=await generate(repo,s.admission,s.validated,lock);break;
        case 'verify_pac':s.verified=await verify(repo,s.generated);break;
        case 'inspect_pac':
          if(!s.verified||!s.generated)throw fail('STUDIO_NO_RECEIPT','No verified artifact receipt.');
          break;
        default:throw fail('STUDIO_BINDING','Compiler adapter not admitted.');
      }
      // Only a returned effect reaches the actual workflow commit.
      const receipt=app.dispatch(actor,action,command);
      if(!receipt.ok||receipt.state!==operation.to)throw fail('STUDIO_WORKFLOW','PAC runtime rejected internally observed evidence.');
      s.steps.push({action,state:receipt.state,event:receipt.events.at(-1).type});
    }
  }catch(error){error.stage=phase;throw error;}
  const g=s.generated;
  return {ok:true,action:request.action,project:request.project,state:app.read().state,steps:s.steps,
    ...(s.validated?{contract:s.validated}:{}),
    ...(g?{artifact:{kind:s.admission.output,location:g.root,sha256:digest(json(g.inventory)),files:g.inventory,
      manifest:{app:g.manifest.app,outputs:g.manifest.outputs,media:!!g.manifest.mediaProfile},
      title:(await parseFile(join(g.product,'openapi.json'))).info.title}}:{}),
    ...(s.verified?{verification:s.verified}:{})};
}
export async function program(mode,root){
  try{
    const operations=await parseFile(join(root,'studio-operations.json'));
    if(mode==='browser'){
      const {serve}=await import('./web-host.mjs');
      await serve(root,operations);return;
    }
    const request=mode==='cli'?readCLI(operations):await readMachine();
    const result=request.help?{ok:true,...request}:await execute(root,operations,request);
    console.log(json(result).trimEnd());
  }catch(error){
    console.log(json({ok:false,diagnostics:[diagnostic(error)]}).trimEnd());
    process.exitCode=1;
  }
}
