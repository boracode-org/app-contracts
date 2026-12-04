import {formalArtifacts} from './formal.mjs'
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {verifyProfile} from './policy.mjs'
import {compileApp} from './compile.mjs'
const here=fileURLToPath(new URL('./',import.meta.url))
const [source='examples/commerce-checkout/app.pac.json',scenario='examples/commerce-checkout/scenarios.json',output='dist/shop']=process.argv.slice(2)
const input=JSON.parse(await readFile(source,'utf8'))
const vectors=JSON.parse(await readFile(scenario,'utf8'))
const {plan,artifacts}=compileApp(input)
const policy=JSON.parse(await readFile(join(dirname(source),'release-policy.json'),'utf8'))
const security=verifyProfile(plan,policy)
if(!security.ok)throw Error(JSON.stringify(security))
const out=resolve(output)
await mkdir(out,{recursive:true})
await writeFile(join(out,'policy-receipt.json'),JSON.stringify(security,null,2)+'\n')
for(const [name,value] of Object.entries({...artifacts,...formalArtifacts(plan)}))await writeFile(join(out,name),value)
await writeFile(join(out,'app.generated.json'),JSON.stringify(plan,null,2)+'\n')
await copyFile(join(here,'runtime.mjs'),join(out,'runtime.mjs'))
await copyFile(join(here,'http.mjs'),join(out,'server.mjs'))
await copyFile(join(here,'theme.css'),join(out,'app.css'))
const esc=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
await writeFile(join(out,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(plan.title)+'</title><link rel="stylesheet" href="./app.css"><div id="root"></div><script type="module" src="./app.js"></script></html>\n')
await build({entryPoints:[join(here,'browser.jsx')],outfile:join(out,'app.js'),bundle:true,minify:true,define:{__PAC_PLAN__:JSON.stringify(plan),'process.env.NODE_ENV':'"production"'}})
const roleChecks=Object.entries(plan.actions).map(([id,a])=>[id,Object.keys(plan.roles).find(r=>!a.roles.includes(r))]).filter(x=>x[1])
await writeFile(join(out,'app.test.mjs'),`import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApp} from './runtime.mjs';
const plan=JSON.parse(readFileSync(new URL('./app.generated.json',import.meta.url),'utf8'));
for(const v of ${JSON.stringify(vectors)})test(v.name,()=>{
 const app=createApp(plan);
 for(const [i,[role,action,input={}] ] of v.steps.entries()){
  const args={key:'fixture_'+i,revision:app.read().revision,input};
  const actor={id:role,role};const first=app.dispatch(actor,action,args);
  assert.equal(first.ok,true,JSON.stringify(first));assert.deepEqual(app.dispatch(actor,action,args),first);
 }
 const state=app.read();assert.equal(state.state,v.state);assert.equal(state.revision,v.steps.length);
 for(const [k,want] of Object.entries(v.fields))assert.equal(state.fields[k],want);
});
for(const [id,role] of ${JSON.stringify(roleChecks)})test('role denied: '+role+' / '+id,()=>{
 const app=createApp(plan);const before=app.read();
 assert.equal(app.dispatch({id:role,role},id,{key:'fixture_000',revision:0,input:{}}).code,'ROLE_DENIED');
 assert.deepEqual(app.read(),before);
});\n`)
await writeFile(join(out,'artifact-manifest.json'),JSON.stringify({app:plan.machine.id,sourceSchema:input.schema,services:Object.keys(plan.services),actions:Object.keys(plan.actions),outputs:['app.js','app.generated.json','server.mjs','app.test.mjs','machine.test.mjs','openapi.json','mcp-tools.json','events.json','PacModel.tla','PacAppModel.tla','policy-receipt.json']},null,2)+'\n')
