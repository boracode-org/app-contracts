import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {compileApp} from '../packages/pac-appgen/compile.mjs';
import {compileView} from '../packages/pac-appgen/view-compile.mjs';
import {composeQueryProfiles} from '../packages/pac-appgen/query-composition.mjs';
import {composeCommandProfiles} from '../packages/pac-appgen/command-compile.mjs';
import {compileSubscriptions} from '../packages/pac-appgen/subscription-compile.mjs';

const root='references/eshopondapr/realtime/';
async function inputs() {
  const app=await compose(root+'app.pac.json'),{plan}=compileApp(app.app);
  const query=composeQueryProfiles(app.queryProfiles,plan);
  const policy=JSON.parse(await readFile(root+'release-policy.json','utf8'));
  const command=composeCommandProfiles(app.commandProfiles,query,plan,policy);
  const subscriptions=compileSubscriptions(app.subscriptionProfiles,query);
  const leaf=app.viewProfiles.find(v=>v.source.id==='orders');
  const design=app.designs.find(v=>v.path===leaf.source.design);
  return {leaf,query,run:()=>compileView([leaf],[design],query,command,null,subscriptions)};
}

test('read-only order profile lowers a link to its own authorized typed query; opt-out omits it',async()=>{
  const {leaf,run}=await inputs();
  const read=(await run()).plan.collection;
  assert.equal(read.route,'/queries/checkout_history');
  assert.equal(read.id,'id');
  assert.equal(read.detailLink.labels.missing,'Order not found.');
  const before=leaf.source.collection;
  leaf.source.collection=Object.fromEntries(Object.entries(before).filter(([k])=>k!=='detailLink'));
  assert.equal((await run()).plan.collection.detailLink,undefined);
});

test('direct link cannot bind a non-equality primary key or accept an authored path',async()=>{
  const a=await inputs();
  a.query.plan.queries.find(x=>x.name==='checkout_history').select.find(x=>x.alias==='id').ops=[];
  await assert.rejects(a.run,/filterable typed primary ID/);
  const b=await inputs();
  b.leaf.source.collection.detailLink.path='https://example.invalid';
  await assert.rejects(b.run,/filterable typed primary ID/);
});
