import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {compose} from './compose.mjs';
import {compileApp} from './compile.mjs';
import {composeQueryProfiles} from './query-composition.mjs';
import {composeCommandProfiles} from './command-compile.mjs';
import {compileSubscriptions} from './subscription-compile.mjs';
import {compileView} from './view-compile.mjs';
import {projectionModel} from './subscription-formal.mjs';
import {repo,read} from './view-fixture-helpers.mjs';
const auth={buyer:{id:'mina_fixture',tenant:'north',role:'buyer'},
  staff:{id:'warehouse_fixture',tenant:'north',role:'fulfillment_operator'},
  settle:{id:'qualification_desk',tenant:'north',role:'payment_service'}};
const shop=join(repo,'references/eshopondapr/realtime');
const clone=x=>structuredClone(x);
async function source(){
  const composed=await compose(join(shop,'app.pac.json'));
  const {plan}=compileApp(composed.app),readPlan=composeQueryProfiles(composed.queryProfiles,plan);
  const release=read(join(shop,'release-policy.json'));
  const create=()=>composeCommandProfiles(composed.commandProfiles,readPlan,plan,release);
  const watch=()=>compileSubscriptions(composed.subscriptionProfiles,readPlan);
  return {composed,plan,readPlan,release,create,watch};
}
test('lifecycle cannot substitute a negative decision, omit release authority, or tamper with generated state guards',async()=>{
  for(const [change,diagnostic] of [
    [s=>{s.composed.commandProfiles[0].source.commands.advance_paid_order.lifecycle.decision='decline';},/lifecycle must bind/],
    [s=>{s.composed.commandProfiles[0].source.commands.advance_paid_order.before.push({field:'status',op:'eq',rhs:{value:'paid'},code:'RULE_FAKE_GUARD'});},/lifecycle must bind/],
    [s=>{s.release.commandEffects.advance_paid_order.lifecycle.decision='decline';},/release authority mismatch/],
    [s=>{delete s.composed.commandProfiles[0].source.commands.advance_paid_order.lifecycle;},/assignments/]
  ]){
    const s=await source();change(s);assert.throws(s.create,diagnostic);
  }
});
test('subscriptions cannot broaden roles or limits or bind the renderer to a different readable query',async()=>{
  const s=await source(),profile=s.composed.subscriptionProfiles[0].source;
  const original=clone(profile.subscriptions.buyer_order_live);
  profile.subscriptions.buyer_order_live.roles.push('fulfillment_operator');
  assert.throws(s.watch,/authorized roles/);
  profile.subscriptions.buyer_order_live={...original,maxPage:99};
  assert.throws(s.watch,/bounds/);
  profile.subscriptions.buyer_order_live=original;
  const view=clone(s.composed.viewProfiles[0]);view.source.action.followup.subscription='buyer_catalog_live';
  await assert.rejects(compileView([view],s.composed.designs,s.readPlan,s.create(),null,s.watch()),/exact typed query/);
});
test('rollback fault prevents the state change, durable receipt, and invalidation from splitting',async()=>{
  const f=mkdtempSync(join(tmpdir(),'pac-subscription-rollback-'));
  const snapshot=read(join(shop,'fixtures/snapshot.json')),s=await source();
  const query=s.readPlan.plan,command=s.create().plan,subscription=s.watch().plan,dbPath=join(f,'rollback.sqlite');
  // The deployable runtime imports local generated dependencies; use the normal compiler.
  const out=join(f,'artifact');
  const stage=spawnSync(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),join(shop,'app.pac.json'),
    join(shop,'scenarios.json'),out],{cwd:repo,encoding:'utf8',timeout:20000});
  assert.equal(stage.status,0,stage.stderr);
  const {createSQLiteCommandFixture,createSQLiteCommandEngine}=await import(join(out,'command-sqlite.mjs'));
  createSQLiteCommandFixture(query,command,snapshot,dbPath,subscription);
  const engine=createSQLiteCommandEngine(query,command,dbPath);
  const db=new DatabaseSync(dbPath);
  try{
    const order=engine.run(auth.buyer,'create_stock_order',{records:{item:{id:'h',revision:0}},key:'rollback_order',input:{quantity:1}});
    const id=order.records.created.id;
    assert.equal(engine.resolve(auth.settle,'create_stock_order',{id:order.job.id,decision:'confirm'}).state,'paid');
    const inspect=()=>db.prepare('SELECT head,published,(SELECT count(*) FROM pac_q_command_receipts) AS receipts FROM pac_watch_signal').get();
    const before=inspect();
    db.exec("CREATE TRIGGER synthetic_receipt_fault BEFORE INSERT ON pac_q_command_receipts BEGIN SELECT RAISE(ABORT,'Fixture receipt blocked');END;");
    assert.throws(()=>engine.run(auth.staff,'advance_paid_order',{id,revision:1,key:'rollback_ship',input:{}}),/Fixture receipt blocked/);
    assert.deepEqual(inspect(),before);
    assert.equal(engine.revision(auth.staff,'advance_paid_order',{id}).revision,1);
  }finally{db.close();engine.close();}
});
test('TLA+ checks admitted stage and rejects seeded split receipt, bad predecessor, future cursor and data leak', {skip:!process.env.PAC_TLC_JAR},async()=>{
  const cmd=(await source()).create().plan.commands.find(x=>x.lifecycle);
  for(const [fault,mustHit] of [['none',null],['ineligible','EligibleOnly'],['partial','ReceiptParity'],
     ['trust_hint','ProjectionNotFuture'],['stale_hint','ProjectionMonotone'],['leak','ForeignOwnerDenied']]){
    const folder=mkdtempSync(join(tmpdir(),'pac-live-tlc-'));
    const {name,files}=projectionModel(cmd,{fault});
    for(const [path,bytes] of Object.entries(files))writeFileSync(join(folder,path),bytes,{flag:'wx'});
    const r=spawnSync('java',['-XX:+UseParallelGC','-Xmx256m','-cp',process.env.PAC_TLC_JAR,'tlc2.TLC','-workers','1','-config',name+'.cfg',name+'.tla'],
      {cwd:folder,encoding:'utf8',timeout:20000});
    if(mustHit){assert.notEqual(r.status,0);assert.match(r.stdout,new RegExp('Invariant '+mustHit+' is violated'));}
    else{assert.equal(r.status,0,r.stdout+'\n'+r.stderr);assert.match(r.stdout,/No error has been found/);}
  }
});
