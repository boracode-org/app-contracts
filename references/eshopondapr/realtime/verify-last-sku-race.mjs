import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';

export async function verifyLastSkuRace({f, peer, post, stop, host}){
  const buyerA=f.users[3],buyerB=f.users[7],clock=f.users[8],catalog=f.users[9];
  const route='/commands/submit_reviewed_basket', sku='paging_5';
  const spare=['paging_1','paging_2'];
  const db=new DatabaseSync(f.store);
  db.exec('PRAGMA busy_timeout=2000');
  assert.notEqual(f.child.pid,peer.child.pid);
  const enc=x=>Buffer.from(x,'utf16le').swap16();
  const dec=x=>Buffer.from(x).swap16().toString('utf16le');
  const tenant=enc('north');
  const stock=key=>db.prepare('SELECT on_hand FROM pac_q_data_product WHERE store=? AND sku=?').get(tenant,enc(key)).on_hand;
  const step=(target,actor,id,decision)=>post(target,route+'/resolve',actor,{id,decision});
  const holds=id=>db.prepare('SELECT sku,units,status FROM pac_q_collection_holds WHERE id=?').all(id)
    .map(row=>[dec(row.sku),row.units,row.status]).sort((a,b)=>a[0].localeCompare(b[0]));
  try{
    for(const key of [sku,...spare]) assert.equal(db.prepare('UPDATE pac_q_data_product SET on_hand=1 WHERE store=? AND sku=?').run(tenant,enc(key)).changes,1);
    const orders=[];
    for(const [i,buyer] of [buyerA,buyerB].entries()){
      const shipping_reference=['fixture_shipping','dispatch_shipping'][i];
      const target=i===0?f:peer;
      for(const [j,key] of [sku,spare[i]].entries()) {
        db.prepare('INSERT INTO pac_q_data_basket_line (id,buyer_id,store,item_id,item_name,units,unit_price) VALUES (?,?,?,?,?,?,?)')
          .run(enc('stock_race_'+i+'_'+j),enc(buyer.id),tenant,enc(key),enc('Synthetic stock race item'),1,700);
      }
      const start=Date.now();
      const read=await post(target,route+'/revision',buyer,{shipping_reference});
      assert.equal(read.status,200);assert.equal(read.body.total,1400);
      const result=await post(target,route,buyer,{snapshot:read.body.snapshot,key:'stock_race_order_'+i,input:{shipping_reference,payment_fixture:'fixture_accept'}});
      assert.equal(result.status,202);
      const id=result.body.id;
      const persisted=db.prepare('SELECT due_at FROM pac_q_collection_outbox WHERE id=?').get(id).due_at;
      assert(persisted>=start+900000&&persisted<=Date.now()+900000,'authored release deadline was not persisted');
      assert.equal((await step(target,clock,id,'expire_grace_period')).status,409);
      orders.push(id);
    }
    assert.notEqual(orders[0],orders[1]);
    assert.deepEqual([sku,...spare].map(stock),[1,1,1]);
    // Explicit synthetic setup only: make the two persisted deadlines past due.
    // The deadline-authoring check above is real; this is not a 15-minute wall-clock run.
    for(const id of orders)assert.equal(db.prepare('UPDATE pac_q_collection_outbox SET due_at=? WHERE id=?').run(Date.now()-1,id).changes,1);
    const targets=[f,peer];
    const expired=await Promise.all(orders.map((id,i)=>step(targets[i],clock,id,'expire_grace_period')));
    assert.deepEqual(expired.map(x=>[x.status,x.body.state]),[[200,'awaiting_stock_validation'],[200,'awaiting_stock_validation']]);
    const settled=await Promise.all(orders.map((id,i)=>step(targets[i],catalog,id,'stock_confirmed')));
    assert.deepEqual(settled.map(x=>x.status),[200,200]);
    const outcomes=settled.map(x=>x.body.decision);
    assert.deepEqual([...outcomes].sort(),['stock_confirmed','stock_rejected']);
    const winner=outcomes.indexOf('stock_confirmed'), loser=1-winner;
    assert.equal(stock(sku),0);assert.equal(stock(spare[winner]),0);assert.equal(stock(spare[loser]),1);
    assert.deepEqual(holds(orders[winner]),[[spare[winner],1,'held'],[sku,1,'held']]);
    assert.deepEqual(holds(orders[loser]),[]);
    assert.deepEqual(settled.map(x=>x.body.state).sort(),['cancelled','validated']);
    assert.deepEqual(orders.map(id=>db.prepare('SELECT status FROM pac_q_collection_payment WHERE id=?').get(id)?.status),
      winner===0?['queued',undefined]:[undefined,'queued']);
    await stop(peer.child);await host(peer);
    const replays=await Promise.all(orders.map((id,i)=>step(targets[1-i],catalog,id,'stock_confirmed')));
    assert.deepEqual(replays,settled);
    assert.deepEqual(orders.map(id=>db.prepare('SELECT count(*) AS n FROM pac_q_collection_steps WHERE id=?').get(id).n),[2,2]);
    assert.deepEqual(holds(orders[loser]),[]);
    assert.equal(stock(sku),0);assert.equal(stock(spare[loser]),1);
    return {engine:'generated-node-http-and-sqlite',hostProcesses:2,sharedStorage:'one-host sqlite file',
      distinctBuyers:2,releaseDelayMs:900000,prematureExpiryRejected:2,deadlineFixture:'seeded past due after checking actual stored release deadlines',
      committedStates:['cancelled','validated'],outcomes:['stock_confirmed','stock_rejected'],loserPartialHold:false,
      stableReceiptsAfterPeerRestartAndCrossHostReplay:true};
  }finally{db.close();}
}
