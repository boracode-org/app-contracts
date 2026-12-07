import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const parse=p=>JSON.parse(readFileSync(p,'utf8')),enc=s=>Buffer.from(s,'utf16le').swap16();
const source='references/eshopondapr/realtime';
const buyer={id:'qualified_buyer',role:'buyer',tenant:'north'};
const another={...buyer,id:'other_buyer'};
test('generated checkout HTTP freezes the reviewed collection and replays the exact committed receipt',async()=>{
  const w=mkdtempSync(join(tmpdir(),'pac-collection-e2e-')),out=join(w,'gen'),path=join(w,'authority.sqlite');
  const build=spawnSync(process.execPath,['packages/pac-appgen/build.mjs',source+'/app.pac.json',source+'/scenarios.json',out],{encoding:'utf8',timeout:20_000});
  assert.equal(build.status,0,build.stderr);
  const openapi=parse(join(out,'openapi.json'));
  assert.ok(openapi.paths['/commands/submit_reviewed_basket'].post.responses[202]);
  const {createSQLiteCommandFixture,createSQLiteCommandEngine}=await import(pathToFileURL(join(out,'command-sqlite.mjs')));
  const {createCommandFetchHandler}=await import(pathToFileURL(join(out,'query-http.mjs')));
  const q=parse(join(out,'query-plan.json')),c=parse(join(out,'command-plan.json'));
  const seed=parse(source+'/fixtures/snapshot.json');
  const sku=seed.product.find(x=>x.store==='north'&&x.published).sku;
  const line=(id,owner,price)=>({id,buyer_id:owner,store:'north',item_id:sku,item_name:'Reviewed product',units:1,unit_price:price});
  seed.basket_line=[line('one',buyer.id,799),line('two',buyer.id,999),line('other',another.id,7)];
  seed.shipping_address=[['fixture_shipping',buyer.id],['other_shipping',another.id]].map(([id,buyer_id])=>({
    id,buyer_id,store:'north',street:'Synthetic road',city:'City',region:'Region',country:'Country'
  }));
  createSQLiteCommandFixture(q,c,seed,path);
  let engine=createSQLiteCommandEngine(q,c,path);
  const studio=()=>createCommandFetchHandler(engine,r=>r.headers.get('authorization')==='Buyer'?buyer:r.headers.get('authorization')==='Other'?another:null);
  const call=(op,data,token='Buyer')=>studio()(new Request('http://localhost/commands/'+op,{method:'POST',headers:{'Content-Type':'application/json',Authorization:token},body:JSON.stringify(data)}));
  const review=async(token)=>await (await call('submit_reviewed_basket/revision',{shipping_reference:token==='Other'?'other_shipping':'fixture_shipping'},token)).json();
  const db=new DatabaseSync(path);
  const count=t=>db.prepare('SELECT count(*) n FROM '+t).get().n;
  const avail=()=>db.prepare('SELECT on_hand FROM pac_q_data_product WHERE sku=? AND store=?').get(enc(sku),enc('north')).on_hand;
  try{
    assert.equal((await call('submit_reviewed_basket/revision',{},'unknown')).status,401);
    const init=await review(), other=await review('Other'), stock=avail();
    assert.deepEqual(init.items.map(x=>[x.id,x.item_id,x.unit_price,x.units]),[['one',sku,799,1],['two',sku,999,1]]);
    assert.equal(init.total,1798);assert.equal(other.total,7);assert.notEqual(other.snapshot,init.snapshot);
    const request={snapshot:init.snapshot,key:'checkout_fixture_1',input:{shipping_reference:'fixture_shipping',payment_fixture:'fixture_accept'}};
    assert.equal((await call('submit_reviewed_basket',{...request,items:['one']})).status,400);
    assert.equal((await call('submit_reviewed_basket',request,'Other')).status,403);
    // A durable-store failure after creating the result and outbox, and after the first collection write.
    db.exec("CREATE TRIGGER fail_second BEFORE UPDATE ON pac_q_data_basket_line WHEN OLD.id=x'00740077006f' BEGIN SELECT RAISE(ABORT,'fixture before commit failure'); END");
    await assert.rejects(call('submit_reviewed_basket',request),/fixture before commit failure/);
    assert.deepEqual(await review(),init);
    assert.equal(count('pac_q_collection_results'),0);assert.equal(count('pac_q_collection_outbox'),0);assert.equal(count('pac_q_command_receipts'),0);
    db.exec('DROP TRIGGER fail_second');
    assert.equal(count('pac_q_data_checkout_order'),0);
    assert.equal(count('pac_q_data_checkout_order_line'),0);
    db.exec("CREATE TRIGGER fail_second_item BEFORE INSERT ON pac_q_data_checkout_order_line WHEN NEW.unit_price=999 BEGIN SELECT RAISE(ABORT,'fixture order line write failure'); END");
    await assert.rejects(call('submit_reviewed_basket',request),/fixture order line write failure/);
    assert.deepEqual(await review(),init);
    for(const table of ['pac_q_collection_results','pac_q_collection_outbox','pac_q_command_receipts','pac_q_data_checkout_order','pac_q_data_checkout_order_line'])
      assert.equal(count(table),0,table);
    db.exec('DROP TRIGGER fail_second_item');
    const started=Date.now(), ignored=await call('submit_reviewed_basket',request);
    assert.equal(ignored.status,202);
    // Caller discards the response and the authority process is re-opened before retry.
    engine.close();
    const add=db.prepare('INSERT INTO pac_q_data_basket_line (id, buyer_id, store, item_id, item_name, units, unit_price) VALUES (?,?,?,?,?,?,?)');
    add.run(enc('newer'),enc(buyer.id),enc('north'),enc(sku),enc('Newly reviewed product'),1,999);
    engine=createSQLiteCommandEngine(q,c,path);
    const revised=await review();assert.deepEqual(revised.items.map(x=>x.id),['newer']);
    const retry=await call('submit_reviewed_basket',request);assert.equal(retry.status,202);
    const body=await retry.json();
    assert.equal(body.total,1798);
    assert.equal(body.effect.type,'checkout_submitted');assert.equal(body.id,body.effect.id);
    assert.ok(body.effect.dueAt>=started+900000);assert.ok(body.effect.dueAt<=Date.now()+900000);
    const row=db.prepare('SELECT snapshot FROM pac_q_collection_results WHERE id=?').get(body.id);
    const {reviewedRecord,...publicReview}=init;
    assert.ok(reviewedRecord);assert.deepEqual(JSON.parse(row.snapshot),publicReview);
    assert.deepEqual(await review(),revised);assert.deepEqual(await review('Other'),other);
    assert.deepEqual(await (await call('submit_reviewed_basket',request)).json(),body);
    assert.equal((await call('submit_reviewed_basket',{...request,key:'checkout_fixture_2'})).status,409);
    assert.equal((await call('submit_reviewed_basket',{...request,input:{...request.input,payment_fixture:'changed'}})).status,409);
    assert.equal(count('pac_q_collection_results'),1);assert.equal(count('pac_q_collection_outbox'),1);assert.equal(count('pac_q_command_receipts'),1);
    assert.equal(count('pac_q_decisions'),0);assert.equal(avail(),stock);
    assert.equal(count('pac_q_data_checkout_order'),1);assert.equal(count('pac_q_data_checkout_order_line'),2);
  }finally{db.close();engine.close();}
});
