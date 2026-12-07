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
const ref='references/eshopondapr/realtime';
const checkout='/commands/submit_reviewed_basket';
const buyer={id:'address_buyer',role:'buyer',tenant:'north'};
const assigned={id:'warehouse_fixture',role:'fulfillment_operator',tenant:'north'};
const A={street:'PAC-ADDRESS-ONLY-A',city:'Fixture North',region:'Fixture District',country:'Fixture Country'};
const B={...A,street:'PAC-ADDRESS-ONLY-B'};
const selection={shipping_reference:'address-fixture'};
const detail=id=>({filters:[{field:'id',op:'eq',value:id}]});

test('generated checkout rejects address drift without effects and preserves authorized direct detail after restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pac-shipping-')),out=join(dir,'gen'),path=join(dir,'authority.sqlite');
  const run=spawnSync(process.execPath,['packages/pac-appgen/build.mjs',ref+'/app.pac.json',ref+'/scenarios.json',out],{encoding:'utf8',timeout:20_000});
  assert.equal(run.status,0,run.stderr);
  const load=name=>import(pathToFileURL(join(out,name)));
  const [{createSQLiteCommandFixture,createSQLiteCommandEngine},{createSQLiteQueryEngine},{createCommandFetchHandler,createQueryFetchHandler}]=await Promise.all(
    ['command-sqlite.mjs','query-sqlite.mjs','query-http.mjs'].map(load));
  const q=parse(join(out,'query-plan.json')),c=parse(join(out,'command-plan.json'));
  const source=parse(ref+'/contracts/basket.commands.json').commands.submit_reviewed_basket;
  const app=parse(join(out,'app.generated.json'));
  const mutation=(change,diagnostic)=>{
    const plan=structuredClone(q);
    change(plan);
    assert.throws(()=>compileCollectionCommand('submit_reviewed_basket',source,plan,app,'independent mutation'),diagnostic);
  };
  const snapshotQuery=plan=>plan.queries.find(q=>q.name==='checkout_shipping');
  mutation(plan=>delete snapshotQuery(plan).requireId,/directly accessible by exact order ID/);
  mutation(plan=>delete snapshotQuery(plan).visibleRelations,/directly accessible by exact order ID/);
  mutation(plan=>{plan.entities.find(x=>x.name==='shipping_address').access.buyer.where=[];},/must be owner scoped/);
  const fixture=parse(ref+'/fixtures/snapshot.json');
  assert(q.entities.some(e=>e.name==='shipping_address'),'generated app must have a typed address source');
  const item=fixture.product.find(p=>p.store==='north'&&p.published);
  fixture.basket_line=[{id:'address_line',store:'north',buyer_id:buyer.id,item_id:item.sku,item_name:item.name,units:1,unit_price:799}];
  fixture.shipping_address=[{id:selection.shipping_reference,store:'north',buyer_id:buyer.id,...A}];
  createSQLiteCommandFixture(q,c,fixture,path);
  let writes=createSQLiteCommandEngine(q,c,path),reads=createSQLiteQueryEngine(q,path);
  const db=new DatabaseSync(path);
  const call=async(route,body,actor=buyer)=>{
    const fn=route.startsWith('/queries/')?createQueryFetchHandler(reads,()=>actor):createCommandFetchHandler(writes,()=>actor);
    const r=await fn(new Request('http://localhost'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
    return {status:r.status,body:await r.json()};
  };
  const review=()=>call(checkout+'/revision',selection);
  const change=street=>assert.equal(db.prepare('UPDATE pac_q_data_shipping_address SET street=?, _pac_revision=_pac_revision+1 WHERE id=?').run(enc(street),enc(selection.shipping_reference)).changes,1);
  const state=()=>['pac_q_collection_results','pac_q_collection_outbox','pac_q_command_receipts','pac_q_data_checkout_order','pac_q_data_checkout_shipping']
    .map(name=>db.prepare('SELECT count(*) AS n FROM '+name).get().n);
  const basket=()=>db.prepare('SELECT units, _pac_revision FROM pac_q_data_basket_line').all();
  try {
    const first=await review();
    assert.equal(first.status,200);
    assert.deepEqual(first.body.reviewedRecord,A);
    for(const actor of [{...buyer,id:'other_buyer'},{...buyer,tenant:'south'},assigned])
      assert.equal((await call(checkout+'/revision',selection,actor)).status,403);
    const req={snapshot:first.body.snapshot,key:'address_checkout_1',input:{...selection,payment_fixture:'fixture_accept'}};
    const before=basket();
    change(B.street);
    assert.equal((await call(checkout,req)).status,409);
    assert.deepEqual(state(),[0,0,0,0,0]);
    assert.deepEqual(basket(),before);
    assert.deepEqual((await review()).body.reviewedRecord,B);

    change(A.street);
    const fresh=await review();
    assert.notEqual(fresh.body.snapshot,first.body.snapshot,'revision must change even when content changes back');
    const accepted={...req,snapshot:fresh.body.snapshot};
    db.exec("CREATE TRIGGER fail_shipping BEFORE INSERT ON pac_q_data_checkout_shipping BEGIN SELECT RAISE(ABORT,'fixture address write failed'); END");
    await assert.rejects(call(checkout,accepted),/fixture address write failed/);
    assert.deepEqual(state(),[0,0,0,0,0]);assert.deepEqual(basket(),before);
    db.exec('DROP TRIGGER fail_shipping');
    const result=await call(checkout,accepted);
    assert.equal(result.status,202);
    assert.deepEqual(state(),[1,1,1,1,1]);
    assert.ok(!JSON.stringify(result.body).includes(A.street),'receipt does not copy address data');
    const id=result.body.id;
    change(B.street);writes.close();reads.close();
    writes=createSQLiteCommandEngine(q,c,path);reads=createSQLiteQueryEngine(q,path);
    assert.deepEqual(await call(checkout,accepted),result);
    assert.deepEqual(state(),[1,1,1,1,1]);
    for(const actor of [buyer,assigned]){
      const result=await call('/queries/checkout_shipping',detail(id),actor);
      assert.equal(result.status,200);
      assert.deepEqual(result.body.items,[{id,...A}]);
      assert.equal((await call('/queries/checkout_shipping',{},actor)).status,400);
      assert.equal((await call('/queries/checkout_shipping',{filters:[]},actor)).status,400);
      assert.equal((await call('/queries/checkout_shipping',{...detail(id),offset:0},actor)).status,400);
      assert.deepEqual((await call('/queries/checkout_shipping',detail('missing-order'),actor)).body.items,[]);
    }
    for(const actor of [{...buyer,id:'other_buyer'},{...buyer,tenant:'south'},{...assigned,id:'other_desk'}]){
      const result=await call('/queries/checkout_shipping',detail(id),actor);
      assert.deepEqual(result.body.items,[]);
    }
    for(const [query,actor] of [['checkout_history',buyer],['checkout_desk',assigned]]){
      const listing=await call('/queries/'+query,{},actor);
      assert.equal(listing.status,200);
      assert.equal(listing.body.items[0].id,id);
      assert.doesNotMatch(JSON.stringify(listing.body),/PAC-ADDRESS-ONLY/);
    }
  } finally {db.close();writes.close();reads.close();}
});
