import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const parse=p=>JSON.parse(readFileSync(p,'utf8')), enc=s=>Buffer.from(s,'utf16le').swap16();
const source='references/eshopondapr/realtime';
const base='http://localhost/commands/submit_reviewed_basket';
const principals={
  buyer:{id:'proof_buyer',role:'buyer',tenant:'north'},
  other:{id:'other_buyer',role:'buyer',tenant:'north'},
  clock:{id:'order_clock',role:'clock_service',tenant:'north'},
  catalog:{id:'stock_worker',role:'catalog_service',tenant:'north'},
  payment:{id:'fixture_payer',role:'payment_service',tenant:'north'},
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
  const origin=1_800_000_000_000;
  t.mock.timers.enable({apis:['Date'],now:origin});
  for(const fixture of [
    {name:'cancel',stock:[2],cancel:true},
    {name:'same_sku_short',stock:[1]},
    {name:'same_sku_exact',stock:[2]},
    {name:'synthetic_decline',stock:[2,1],decline:true},
    {name:'multi_short_rollback',stock:[2,0]},
    {name:'multi_failure_then_exact',stock:[2,1],fail:true}
  ]) {
    t.mock.timers.setTime(origin);
    const path=join(w,fixture.name+'.sqlite'), seed=parse(source+'/fixtures/snapshot.json');
    const products=seed.product.filter(x=>x.store==='north'&&x.published).sort((a,b)=>a.sku.localeCompare(b.sku));
    const refs=products.slice(0,fixture.stock.length);assert.equal(refs.length,fixture.stock.length);
    refs.forEach((p,i)=>p.on_hand=fixture.stock[i]);
    seed.basket_line=[['one',refs[0].sku,799],['two',refs[0].sku,999],...(refs[1]?[['three',refs[1].sku,799]]:[])]
      .map(([id,item_id,unit_price])=>({id,item_id,unit_price,buyer_id:principals.buyer.id,store:'north',units:1}));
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
      const review=await call('/revision',{});
      const order=await call('',{snapshot:review.body.snapshot,key:'checkout_request',input:{shipping_reference:'ship_fixture',payment_fixture:fixture.decline?'fixture_decline':'fixture_accept'}});
      assert.equal(order.status,202);const {id,effect}=order.body;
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
      const success=fixture.stock[0]>=2&&(fixture.stock.length<2||fixture.stock[1]>=1);
      assert.equal(outcome.status,200);
      assert.equal(outcome.body.decision,success?'stock_confirmed':'stock_rejected');
      assert.equal(outcome.body.state,success?'validated':'cancelled');
      assert.deepEqual(stock(),success?fixture.stock.map((n,i)=>n-(i===0?2:1)):fixture.stock);
      assert.deepEqual(holds(),success?(refs.length===1?[2]:[2,1]):[]);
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
        assert.deepEqual(stock(),fixture.stock.map((n,i)=>n-(i===0?2:1)));
        assert.deepEqual(db.prepare('SELECT DISTINCT status FROM pac_q_collection_holds').all().map(x=>x.status),['held']);
        db.exec('DROP TRIGGER fixture_abort_decline');
      }
      const paid=await act('payment_succeeded','payment');
      if(!success)assert.equal(paid.status,409);
      else{
        assert.equal(paid.body.state,fixture.decline?'cancelled':'paid');
        assert.equal(payment(),fixture.decline?'declined':'accepted');
        assert.deepEqual(stock(),fixture.decline?fixture.stock:fixture.stock.map((n,i)=>n-(i===0?2:1)));
        assert.deepEqual(db.prepare('SELECT DISTINCT status FROM pac_q_collection_holds').all().map(x=>x.status),[fixture.decline?'released':'committed']);
        engine.close();engine=createSQLiteCommandEngine(q,c,path);
        assert.deepEqual(await act('payment_succeeded','payment'),paid);
        assert.equal(steps(),3);
      }
    }finally{engine.close();db.close();}
  }
});
