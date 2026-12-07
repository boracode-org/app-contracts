import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {compileCollectionCommand} from '../packages/pac-appgen/collection-command-compile.mjs';

const parse=p=>JSON.parse(readFileSync(p,'utf8')), enc=s=>Buffer.from(s,'utf16le').swap16();
const source='references/eshopondapr/realtime';
const base='http://localhost/commands/submit_reviewed_basket';
const principals={
  buyer:{id:'proof_buyer',role:'buyer',tenant:'north'},
  other:{id:'other_buyer',role:'buyer',tenant:'north'},
  clock:{id:'order_clock',role:'clock_service',tenant:'north'},
  catalog:{id:'stock_worker',role:'catalog_service',tenant:'north'},
  payment:{id:'fixture_payer',role:'payment_service',tenant:'north'},
  desk:{id:'warehouse_fixture',role:'fulfillment_operator',tenant:'north'},
  south:{id:'order_clock',role:'clock_service',tenant:'south'}
};
test('generated collection executor enforces deadline winner and reserves grouped demand all or none',async(t)=>{
  const w=mkdtempSync(join(tmpdir(),'pac-lifecycle-e2e-')),out=join(w,'gen');
  const build=spawnSync(process.execPath,['packages/pac-appgen/build.mjs',source+'/app.pac.json',source+'/scenarios.json',out],{encoding:'utf8',timeout:20_000});
  assert.equal(build.status,0,build.stderr);
  const api=parse(join(out,'openapi.json'));
  assert.deepEqual(api.paths['/commands/submit_reviewed_basket/resolve'].post['x-pac-decision-roles'],
    {buyer_cancel:['buyer'],expire_grace_period:['clock_service'],stock_confirmed:['catalog_service'],payment_succeeded:['payment_service']});
  const {createSQLiteCommandFixture,createSQLiteCommandEngine}=await import(pathToFileURL(join(out,'command-sqlite.mjs')));
  const {createCommandFetchHandler}=await import(pathToFileURL(join(out,'query-http.mjs')));
  const q=parse(join(out,'query-plan.json')),c=parse(join(out,'command-plan.json'));
  const author=parse(source+'/contracts/basket.commands.json').commands.submit_reviewed_basket;
  const app=parse(join(out,'app.generated.json'));
  const child=q.entities.findIndex(e=>e.name==='checkout_order_line');
  const forbidden=[
    [(plan)=>{plan.entities[child].access.buyer.where=[];},/order-line access must match parent visibility/],
    [(plan)=>{plan.queries.find(q=>q.name==='checkout_buyer_lines').visibleRelations=[];},/order-line access must match parent visibility/],
    [(plan)=>{plan.entities[0].relations.push({name:'unsafe',entity:child,using:0});},/no incoming relation/]
  ];
  for(const [mutate,expected] of forbidden){
    const plan=structuredClone(q);mutate(plan);
    assert.throws(()=>compileCollectionCommand('submit_reviewed_basket',author,plan,app,'independent safety mutation'),expected);
  }
  const origin=1_800_000_000_000;
  t.mock.timers.enable({apis:['Date'],now:origin});
  for(const fixture of [
    {name:'cancel',stock:[2],cancel:true},
    {name:'same_sku_short',stock:[1]},
    {name:'same_sku_exact',stock:[2]},
    {name:'catalog_drift_four_lines',stock:[2,2],catalogDrift:true},
    {name:'synthetic_decline',stock:[2,1],decline:true},
    {name:'multi_short_rollback',stock:[2,0]},
    {name:'multi_failure_then_exact',stock:[2,1],fail:true}
  ]) {
    t.mock.timers.setTime(origin);
    const path=join(w,fixture.name+'.sqlite'), seed=parse(source+'/fixtures/snapshot.json');
    const products=seed.product.filter(x=>x.store==='north'&&x.published).sort((a,b)=>a.sku.localeCompare(b.sku));
    const refs=products.slice(0,fixture.stock.length);assert.equal(refs.length,fixture.stock.length);
    refs.forEach((p,i)=>p.on_hand=fixture.stock[i]);
    const lines=fixture.catalogDrift?[['a_first',refs[0].sku,1099],['a_second',refs[0].sku,1199],
      ['b_first',refs[1].sku,450],['b_second',refs[1].sku,450]]:
      [['one',refs[0].sku,799],['two',refs[0].sku,999],...(refs[1]?[['three',refs[1].sku,799]]:[])];
    seed.basket_line=lines.map(([id,item_id,unit_price])=>({id,item_id,item_name:refs.find(r=>r.sku===item_id).name,unit_price,buyer_id:principals.buyer.id,store:'north',units:1}));
    const demand=refs.map(ref=>lines.filter(line=>line[1]===ref.sku).length);
    seed.shipping_address=[{id:'ship_fixture',buyer_id:principals.buyer.id,store:'north',
      street:'Synthetic road',city:'City',region:'Region',country:'Country'}];
    createSQLiteCommandFixture(q,c,seed,path);
    let engine=createSQLiteCommandEngine(q,c,path);
    const db=new DatabaseSync(path);
    const call=async(path,data,role='buyer')=>{
      const r=await createCommandFetchHandler(engine,()=>principals[role])(new Request(base+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}));
      return {status:r.status,body:await r.json()};
    };
    const stock=()=>refs.map(p=>db.prepare('SELECT on_hand FROM pac_q_data_product WHERE store=? AND sku=?').get(enc('north'),enc(p.sku)).on_hand);
    const holds=()=>db.prepare('SELECT units FROM pac_q_collection_holds ORDER BY sku').all().map(x=>x.units);
    const steps=()=>db.prepare('SELECT count(*) AS n FROM pac_q_collection_steps').get().n;
    const payment=()=>db.prepare('SELECT status FROM pac_q_collection_payment').get()?.status;
    try{
      const review=await call('/revision',{shipping_reference:'ship_fixture'});
      const order=await call('',{snapshot:review.body.snapshot,key:'checkout_request',input:{shipping_reference:'ship_fixture',payment_fixture:fixture.decline?'fixture_decline':'fixture_accept'}});
      assert.equal(order.status,202);const {id,effect}=order.body;
      const proof=()=>db.prepare('SELECT status,subtotal,_pac_revision FROM pac_q_data_checkout_order WHERE id=?').get(enc(id));
      const projected=()=>Buffer.from(proof().status).swap16().toString('utf16le');
      const phase=()=>db.prepare('SELECT state FROM pac_q_collection_state WHERE id=?').get(id).state;
      assert.equal(proof().subtotal,review.body.total);
      assert.equal(projected(),'submitted');
      assert.equal(projected(),phase());
      if(fixture.catalogDrift){
        assert.equal(order.body.total,3198);
        db.prepare('UPDATE pac_q_data_product SET name=?,price=8999 WHERE store=? AND sku=?')
          .run(enc('Renamed after checkout'),enc('north'),enc(refs[0].sku));
      }
      const act=(decision,role)=>call('/resolve',{id,decision},role);
      assert.equal((await act('buyer_cancel','other')).status,403);
      assert.equal((await act('expire_grace_period','south')).status,403);
      assert.equal((await act('expire_grace_period','buyer')).status,403);
      assert.equal((await act('stock_rejected','catalog')).status,400);
      assert.equal((await act('payment_succeeded','payment')).status,409);
      assert.deepEqual((await call('/pending',{limit:10},'clock')).body.items,[]);
      assert.equal((await act('expire_grace_period','clock')).status,409);
      t.mock.timers.setTime(effect.dueAt-(fixture.cancel?1:0));
      if(fixture.cancel){
        const cancelled=await act('buyer_cancel','buyer');
        assert.equal(cancelled.body.state,'cancelled');
        engine.close();engine=createSQLiteCommandEngine(q,c,path);
        t.mock.timers.setTime(effect.dueAt);
        assert.deepEqual(await act('buyer_cancel','buyer'),cancelled);
        assert.equal((await act('expire_grace_period','clock')).status,409);
        assert.deepEqual(stock(),fixture.stock);assert.deepEqual(holds(),[]);assert.equal(steps(),1);assert.equal(payment(),undefined);
        continue;
      }
      assert.equal((await act('buyer_cancel','buyer')).status,409);
      assert.deepEqual((await call('/pending',{limit:10},'clock')).body.items,[{id}]);
      assert.equal((await act('stock_confirmed','catalog')).status,409);
      assert.equal((await act('expire_grace_period','clock')).body.state,'awaiting_stock_validation');
      engine.close();engine=createSQLiteCommandEngine(q,c,path);
      assert.deepEqual((await call('/pending',{limit:10},'catalog')).body.items,[{id}]);
      if(fixture.fail){
        db.exec("CREATE TRIGGER fixture_abort_second BEFORE INSERT ON pac_q_collection_holds WHEN NEW.units=1 BEGIN SELECT RAISE(ABORT,'fixture second hold failure'); END");
        await assert.rejects(act('stock_confirmed','catalog'),/fixture second hold failure/);
        assert.deepEqual(stock(),fixture.stock);assert.deepEqual(holds(),[]);assert.equal(steps(),1);
        db.exec('DROP TRIGGER fixture_abort_second');
      }
      const outcome=await act('stock_confirmed','catalog');
      const success=fixture.stock.every((n,i)=>n>=demand[i]);
      assert.equal(outcome.status,200);
      assert.equal(outcome.body.decision,success?'stock_confirmed':'stock_rejected');
      assert.equal(outcome.body.state,success?'validated':'cancelled');
      assert.deepEqual(stock(),success?fixture.stock.map((n,i)=>n-demand[i]):fixture.stock);
      assert.deepEqual(holds(),success?demand:[]);
      assert.equal(steps(),2);
      engine.close();engine=createSQLiteCommandEngine(q,c,path);
      assert.deepEqual(await act('stock_confirmed','catalog'),outcome);
      assert.equal((await act('buyer_cancel','buyer')).status,409);
      assert.deepEqual((await call('/pending',{limit:10},'catalog')).body.items,[]);
      assert.equal(db.prepare('SELECT count(*) n FROM pac_q_collection_outbox').get().n,1);
      assert.equal(payment(),success?'queued':undefined);
      assert.equal((await act('payment_succeeded','catalog')).status,403);
      if(fixture.decline){
        db.exec("CREATE TRIGGER fixture_abort_decline BEFORE UPDATE ON pac_q_collection_payment BEGIN SELECT RAISE(ABORT,'fixture payment finalization failure'); END");
        await assert.rejects(act('payment_succeeded','payment'),/fixture payment finalization failure/);
        assert.equal(payment(),'queued');assert.equal(steps(),2);
        assert.deepEqual(stock(),fixture.stock.map((n,i)=>n-demand[i]));
        assert.deepEqual(db.prepare('SELECT DISTINCT status FROM pac_q_collection_holds').all().map(x=>x.status),['held']);
        db.exec('DROP TRIGGER fixture_abort_decline');
      }
      const paid=await act('payment_succeeded','payment');
      if(!success)assert.equal(paid.status,409);
      else{
        assert.equal(paid.body.state,fixture.decline?'cancelled':'paid');
        assert.equal(payment(),fixture.decline?'declined':'accepted');
        assert.deepEqual(stock(),fixture.decline?fixture.stock:fixture.stock.map((n,i)=>n-demand[i]));
        assert.deepEqual(db.prepare('SELECT DISTINCT status FROM pac_q_collection_holds').all().map(x=>x.status),[fixture.decline?'released':'committed']);
        engine.close();engine=createSQLiteCommandEngine(q,c,path);
        assert.deepEqual(await act('payment_succeeded','payment'),paid);
        assert.equal(steps(),3);
        assert.equal(projected(),phase());
        if(fixture.name==='same_sku_exact'||fixture.catalogDrift){
          const ship={id,revision:proof()._pac_revision,key:'fixture_ship_exact',input:{}};
          const run=()=>engine.run(principals.desk,'ship_checkout_order',ship);
          // Fail after the authority transition and event insert, before the projection write.
          db.exec("CREATE TRIGGER fixture_projection_failure BEFORE UPDATE ON pac_q_data_checkout_order BEGIN SELECT RAISE(ABORT,'fixture projection write failure'); END");
          assert.throws(run,/fixture projection write failure/);
          assert.equal(phase(),'paid');assert.equal(projected(),'paid');assert.equal(steps(),3);
          db.exec('DROP TRIGGER fixture_projection_failure');
          const done=run();assert.equal(done.record.status,'shipped');
          assert.equal(phase(),'shipped');assert.equal(projected(),'shipped');assert.equal(steps(),4);
          engine.close();engine=createSQLiteCommandEngine(q,c,path);
          assert.deepEqual(run(),done);assert.equal(steps(),4);
          if(fixture.catalogDrift){
            const saved=JSON.parse(db.prepare('SELECT snapshot FROM pac_q_collection_results WHERE id=?').get(id).snapshot);
            assert.deepEqual(saved.items.map(r=>[r.id,r.item_id,r.unit_price]),lines);
            assert.equal(saved.total,3198);assert.equal(proof().subtotal,3198);
            assert.equal(db.prepare('SELECT price FROM pac_q_data_product WHERE store=? AND sku=?').get(enc('north'),enc(refs[0].sku)).price,8999);
            assert.deepEqual(stock(),[0,0]);
            assert.equal(payment(),'accepted');
          }
        }
      }
    }finally{engine.close();db.close();}
  }
});
