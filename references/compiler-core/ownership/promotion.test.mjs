import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkFieldWrite,loadOwnershipCheck} from '../../../packages/pac-appgen/ownership.mjs';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
const repo=new URL('../../../',import.meta.url);
const policy=new URL('packages/pac-appgen/',repo);
const bytes=readFileSync(new URL('ownership.generated.json',policy));
const load=url=>JSON.parse(readFileSync(url));
const ownSource=load(new URL('app.pac.json',import.meta.url));

test('pinned guard matches the independent oracle for the entire 41³ input domain',()=>{
 let count=0;
 for(let w=-1;w<40;w++)for(let f=-1;f<40;f++)for(let o=-1;o<40;o++){
  const expected=w<0?'UNKNOWN_ACTION_SERVICE':f<0?'UNKNOWN_STATE_FIELD':o<0?'UNKNOWN_STATE_OWNER':w!==o?'FIELD_WRITE_OWNER_MISMATCH':null;
  assert.equal(checkFieldWrite(w,f,o),expected);
  count++;
 }
 assert.equal(count,68921);
 for(const vector of [[40,0,0],[-2,0,0],['0',0,0],[1.1,0,0],[null,0,0]])assert.throws(()=>checkFieldWrite(...vector),/integrity/);
});

test('missing, altered and semantically stripped artifacts cannot start the production module',()=>{
 const work=mkdtempSync(join(tmpdir(),'pac-ownership-pin-'));
 const altered=load(new URL('ownership.generated.json',policy));
 altered.actions.check_write.checks.pop();
 for(const [name,content] of [['missing',undefined],['truncated',bytes.subarray(0,100)],['spacing',Buffer.concat([bytes,Buffer.from(' ')])],['guard-removed',JSON.stringify(altered)]]){
  const folder=join(work,name);mkdirSync(folder);copyFileSync(new URL('ownership.mjs',policy),join(folder,'ownership.mjs'));
  if(content!==undefined){writeFileSync(join(folder,'ownership.generated.json'),content);assert.throws(()=>loadOwnershipCheck(Buffer.from(content)),/integrity/);}
  const run=spawnSync(process.execPath,['--input-type=module','--eval','import '+JSON.stringify(pathToFileURL(join(folder,'ownership.mjs')).href)],{encoding:'utf8',timeout:5000});
  assert.equal(run.status,1,JSON.stringify({name,result:run.stderr}));
  assert.match(run.stderr,/PAC ownership pass integrity check failed/);
 }
});

test('actual compiler output matches the pinned stage-zero plan and preserves diagnostics',async()=>{
 assert.deepEqual(compileApp(ownSource).plan,JSON.parse(bytes));
 const eShop=(await compose(fileURLToPath(new URL('references/eshopondapr/ordering.pac.json',repo)))).app;
 assert(compileApp(eShop).artifacts['openapi.json']);
 const cases=[
  [s=>{s.actions.submit_order.service='payment';},/^cross-service state write: /],
  [s=>{s.actions.submit_order.service='not_registered';},/^invalid action submit_order$/],
  [s=>{s.actions.submit_order.service=[s.actions.submit_order.service];s.actions.submit_order.set={};},/^invalid action submit_order$/],
  [s=>{s.fields.subtotal_minor.owner=[s.fields.subtotal_minor.owner];},/^invalid state field subtotal_minor$/],
  [s=>{s.fields.subtotal_minor.owner='not_registered';},/^invalid state field subtotal_minor$/],
  [s=>{delete s.fields.subtotal_minor;},/^cross-service state write: subtotal_minor$/]
 ];
 for(const [mutate,expected] of cases){
  const draft=structuredClone(eShop);mutate(draft);
  assert.throws(()=>compileApp(draft),{message:expected});
 }
});
