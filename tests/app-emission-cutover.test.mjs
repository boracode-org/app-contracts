import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {compileApp} from '../packages/pac-appgen/compile.mjs';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {createTargetRenderer} from '../packages/pac-compiler/machine/host.mjs';
const repo=new URL('../',import.meta.url),ref=new URL('references/compiler-core/app-emission/',repo);
const digest=x=>createHash('sha256').update(x).digest('hex');
const orig=readFileSync(new URL('legacy-emitter.txt',ref),'utf8');
assert.equal(digest(orig),'edb331eba25053941c7486d9efb848a679caf1e500ee455291bfe36864595a2e');
const old=orig.replaceAll(/from '\.\.?\/[^']+'/g,match=>'from '+JSON.stringify(new URL(match.slice(6,-1),new URL('packages/pac-appgen/',repo)).href));
const {compileApp:oracle}=await import('data:text/javascript;base64,'+Buffer.from(old).toString('base64'));
const paths=['examples/commerce-checkout/app.pac.json','examples/commerce-checkout/product.pac.json',
 'references/appointment-availability/app.pac.json','references/compiler-core/ownership/app.pac.json','references/compiler-core/selfhost/app.pac.json',
 'references/eshopondapr/ordering.pac.json','references/eshopondapr/realtime/app.pac.json','references/jellyfin/app.pac.json','references/pac-studio/app.pac.json'];
const roots=await Promise.all(paths.map(async p=>(await compose(fileURLToPath(new URL(p,repo)))).app));
const generated='packages/pac-appgen/emission/app-targets.generated.mjs';
const targets=['openapi.json','mcp-tools.json','events.json'];
test('generated application outputs match the independent pinned legacy emitter and reproduce locked bytes',()=>{
 const lock=JSON.parse(readFileSync(new URL('references/pac-studio/compiler-lock.json',repo))).entries;
 const emitted=execFileSync(process.execPath,[fileURLToPath(new URL('regenerate.mjs',ref))]);
 assert.deepEqual(emitted,readFileSync(new URL(generated,repo)));
 for(const p of [generated,'packages/pac-compiler/machine/host.mjs','references/compiler-core/app-emission/emission.pac.json'])
  assert.equal(lock[p],digest(readFileSync(new URL(p,repo))));
 for(const x of roots)assert.equal(JSON.stringify(compileApp(x)),JSON.stringify(oracle(x)));
});
test('authoring changes API and MCP together; a compiler-template edit changes only its target',()=>{
 const app=structuredClone(roots[5]),name=Object.keys(app.actions)[0];
 const pristine=compileApp(app);
 app.actions[name].label='Independent order action label';
 const edited=compileApp(app);
 assert.equal(JSON.parse(edited.artifacts['openapi.json']).paths['/api/actions/'+name].post.summary,app.actions[name].label);
 assert.equal(JSON.parse(edited.artifacts['mcp-tools.json']).tools.find(t=>t.name===name).description,app.actions[name].label);
 assert.equal(edited.artifacts['events.json'],pristine.artifacts['events.json']);
 const raw=readFileSync(new URL('emission.pac.json',ref),'utf8');
 const policy=JSON.parse(raw.replace('Read synthetic app state','Independent MCP wording'));
 const render=createTargetRenderer(policy,'pac.app-emission-compiler/v1',targets);
 const changed=render({title:app.title,actions:app.actions,events:JSON.parse(edited.artifacts['events.json'])});
 assert.deepEqual(targets.filter(k=>changed[k]!==edited.artifacts[k]),['mcp-tools.json']);
 assert.equal(JSON.parse(changed['mcp-tools.json']).tools[0].description,'Independent MCP wording');
 assert.throws(()=>createTargetRenderer({...policy,artifacts:{...policy.artifacts,'events.json':['http','https://example.com']}},
  'pac.app-emission-compiler/v1',targets),/INVALID_SEMANTIC_IR/);
});
