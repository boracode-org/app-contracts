import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';
import {createApp} from '../../../packages/pac-appgen/runtime.mjs';

const here=new URL('./',import.meta.url);
const repo=new URL('../../../',here);
const sourceBytes=readFileSync(new URL('app.pac.json',here));
const gate=JSON.parse(sourceBytes);
const criteria=JSON.parse(readFileSync(new URL('obligations.json',here))).requirements;
const sha=x=>createHash('sha256').update(x).digest('hex');

const phases=[
 ['Bounded import loading host','packages/pac-appgen/composition/io.mjs'],
 ['Application compiler orchestration','packages/pac-appgen/compile.mjs'],
 ['View and design lowering','packages/pac-appgen/view-compile.mjs'],
 ['Command lowering','packages/pac-appgen/command-compile.mjs'],
 ['Media and realtime lowering','packages/pac-appgen/media-compile.mjs','packages/pac-appgen/subscription-compile.mjs'],
 ['Target emission and build orchestration','packages/pac-appgen/build.mjs']
];

function read(path){return readFileSync(new URL(path,repo));}
export function currentStatus(){
 const state=compileApp(gate).plan;
 const action=state.actions.qualify_release;
 const expected=Object.keys(action.input);
 if(criteria.length!==expected.length||criteria.some(({gate,code,criterion},i)=>gate!==expected[i]||
   typeof criterion!=='string'||!criterion.trim()||action.checks[i].code!==code||
   JSON.stringify(action.checks[i].rule)!==JSON.stringify(['eq',['arg',gate],true])))
   throw Error('Self-hosting qualification and criterion index diverged');
 // No trusted stage runner exists yet. Fail closed without consuming caller
 // claims, a candidate manifest, or an unverified success receipt.
 const observed=Object.fromEntries(expected.map(key=>[key,false]));
 const app=createApp(state);
 const receipt=app.dispatch({id:'repository_qualifier',role:'verifier'},'qualify_release',
   {key:'qualify_selfhost_current',revision:0,input:observed});
 return {
  schema:'pac.compiler-selfhost-status/v1',
  contractSha256:sha(sourceBytes),qualified:receipt.ok===true,firstRejection:receipt.code??null,
  blockers:criteria.filter(x=>!observed[x.gate]),
  currentCompiler:{
   host:'Node',
   generatedPolicy:{path:'packages/pac-appgen/ownership.generated.json',sha256:sha(read('packages/pac-appgen/ownership.generated.json'))},
   generatedComposition:{path:'packages/pac-appgen/composition/compose.generated.mjs',sha256:sha(read('packages/pac-appgen/composition/compose.generated.mjs'))},
   generatedAppSemantics:{path:'packages/pac-appgen/app-semantics/validator.generated.mjs',sha256:sha(read('packages/pac-appgen/app-semantics/validator.generated.mjs'))},
   generatedAppTargets:{path:'packages/pac-appgen/emission/app-targets.generated.mjs',sha256:sha(read('packages/pac-appgen/emission/app-targets.generated.mjs'))},
   generatedMachine:{path:'packages/pac-compiler/machine/compiler.generated.mjs',sha256:sha(read('packages/pac-compiler/machine/compiler.generated.mjs'))},
   remainingHostCode:phases.map(([phase,...paths])=>({phase,files:paths.map(path=>({path,sha256:sha(read(path))}))}))
  }
 };
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);
 if(args.length>1||args.some(arg=>arg!=='--require-self-hosted'))throw Error('Use status.mjs [--require-self-hosted]');
 const status=currentStatus();
 console.log(JSON.stringify(status,null,2));
 if(args.length&&!status.qualified)process.exitCode=1;
}
