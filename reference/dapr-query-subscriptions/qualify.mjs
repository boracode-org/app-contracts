import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {verifyLastSkuRace} from '../../references/eshopondapr/realtime/verify-last-sku-race.mjs';
import {DatabaseSync} from 'node:sqlite';
import {copyBuyerOrderLink,verifyBuyerOrderDeepLink} from '../../references/eshopondapr/realtime/verify-buyer-order-deep-link.mjs';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const read=path=>JSON.parse(readFileSync(path));
const ctrl=()=>new AbortController();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const token=(n=24)=>randomBytes(n).toString('hex');
const children=new Set(), callbacks=[];
const evidence={browser:{},contracts:{},limits:{fixtures:'synthetic_only',componentReplay:'bounded latest-projection, not event-log replay'}};
const mode=process.env.PAC_REALTIME_LOCAL==='1'?'local':'dapr';
const evidenceFolder=process.env.PAC_REALTIME_EVIDENCE;
const work=mkdtempSync(join(process.env.PAC_REALTIME_WORK??repo,'qualification-'));
const runner=process.env.PAC_DAPR_BIN;
const port=async()=>{
  const server=createServer();
  await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const found=server.address().port;
  await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
  return found;
};
const bearer=t=>({Authorization:'Bearer '+t});
function headers(t){return {...bearer(t),'Content-Type':'application/json'};}
async function stop(child){
  if(!child||child.exitCode!==null||child.signalCode!==null)return;
  const exited=new Promise(r=>child.once('exit',r));
  child.kill('SIGTERM');
  await Promise.race([exited,sleep(2400)]);
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}
}
async function start(name,cmd,args,env,match){
  const child=spawn(cmd,args,{cwd:work,env:{PATH:process.env.PATH,HOME:work,...env},stdio:['ignore','pipe','pipe']});
  children.add(child);
  const log=join(work,name+'.log');
  child.on('exit',()=>children.delete(child));
  let out='',error='';
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(name+' did not start\n'+out+'\n'+error)),10000);
    function done(fn,v){clearTimeout(timer);fn(v);}
    child.stdout.on('data',chunk=>{out+=chunk;const r=match(out);if(r)done(resolve,r);});
    child.stderr.on('data',chunk=>{error+=chunk;});
    child.once('exit',()=>{writeFileSync(log,out+'\n'+error);done(reject,Error(name+' exited\n'+out+'\n'+error));});
    child.once('error',err=>done(reject,err));
  });
  return {child,value:await ready,readLog:()=>out+'\n'+error};
}
async function until(assertion,ms=8000){
  const end=Date.now()+ms;let e;
  while(Date.now()<end){try{const v=await assertion();if(v)return v;}catch(err){e=err;}await sleep(45);}
  throw Error('Timed out: '+(e?.message??assertion.toString()));
}
function capture(name,value){
  if(evidenceFolder)writeFileSync(join(evidenceFolder,name),JSON.stringify(value,null,2)+'\n');
}
const daprKey=token(32), brokerKey=token(32);
const daprHTTP=await port(),daprGRPC=await port(),brokerPort=await port();
const brokerBase='http://127.0.0.1:'+brokerPort;
const components=join(work,'components');mkdirSync(components);
let dapr;
async function startDapr(){
  if(mode==='local')return;
  assert(runner,'PAC_DAPR_BIN is required; use explicit PAC_REALTIME_LOCAL=1 for a non-Dapr run');
  dapr=await start('embedded-dapr',runner,['-resources',components,'-state',join(work,'broker-state.sqlite'),
    '-dapr-http-port',String(daprHTTP),'-dapr-grpc-port',String(daprGRPC),'-broker-port',String(brokerPort)],
    {PAC_DAPR_BROKER_TOKEN:brokerKey,DAPR_API_TOKEN:daprKey,DAPR_HOST_IP:'127.0.0.1'},out=>out.match(/^PAC_DAPR_BROKER=(http:\/\/127\.0\.0\.1:[0-9]+)$/m)?.[1]);
  assert.equal(dapr.value,brokerBase);
  const privateResponse=await fetch(brokerBase+'/watch',{signal:AbortSignal.timeout(1600)});
  assert.equal(privateResponse.status,403);
  await until(async()=>{const response=await fetch('http://127.0.0.1:'+daprHTTP+'/v1.0/state/pacstate/rejected-fixture-key',
    {signal:AbortSignal.timeout(1600)});return response.status===401;});
}
async function daprState(epoch){
  const response=await fetch(brokerBase+'/status?epoch='+epoch,{headers:bearer(brokerKey),signal:AbortSignal.timeout(1600)});
  assert.equal(response.status,200,dapr.readLog());return response.json();
}
async function injectHint(epoch,head){
  const url='http://127.0.0.1:'+daprHTTP+'/v1.0/publish/pacpubsub/pac-projection-invalidation';
  const response=await fetch(url,{method:'POST',headers:{'dapr-api-token':daprKey,'Content-Type':'application/json'},
    body:JSON.stringify({epoch,head}),signal:AbortSignal.timeout(1600)});
  assert.equal(response.status,204);
}
const principal=(id,role,tenant,key=token())=>({id,role,tenant,token:key});
const principals={
 shop:[principal('mina_fixture','buyer','north'),principal('warehouse_fixture','fulfillment_operator','north'),
   principal('qualification_desk','payment_service','north'),principal('another_buyer','buyer','north'),
   principal('mina_fixture','buyer','south'),principal('other_desk','fulfillment_operator','north'),
   principal('warehouse_fixture','fulfillment_operator','south'),principal('checkout_neighbor','buyer','north'),
   principal('dispatch_clock','clock_service','north'),principal('dispatch_catalog','catalog_service','north'),
   principal('dispatch_payment','payment_service','north'),principal('checkout_neighbor','buyer','south')],
 appointment:[principal('patient_fixture','patient','willow'),principal('clinic_fixture','clinic_staff','willow'),
   principal('patient_fixture','patient','other')]
};
const defs={shop:'references/eshopondapr/realtime',appointment:'references/appointment-availability'};
function compile(kind) {
  const source=join(repo,defs[kind]),out=join(work,kind);
  const built=spawnSync(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),join(source,'app.pac.json'),join(source,'scenarios.json'),out],
    {cwd:repo,encoding:'utf8',timeout:20_000});
  assert.equal(built.status,0,built.stderr);
  const plan=read(join(out,'artifact-manifest.json'));
  const outfiles=['pac-view.js','query-host.mjs','subscription-host.mjs','subscription-sqlite.mjs','server.mjs','command-sqlite.mjs'];
  evidence.contracts[kind]={root:plan.composition.rootSha256,imports:plan.composition.imports.length,subscriptions:plan.subscriptionProfile.sha256,
    compiled:outfiles.map(name=>[name,createHash('sha256').update(readFileSync(join(out,name))).digest('hex')])};
  return {kind,source,out,port:null,store:join(work,kind+'.sqlite'),revocations:join(work,kind+'.revoked.json'),
   users:principals[kind],appKey:token(32)};
}
async function init(f) {
  f.port=await port();f.base='http://127.0.0.1:'+f.port;
  const generated=await import(pathToFileURL(join(f.out,'command-sqlite.mjs')));
  const fixture=read(join(f.source,'fixtures/snapshot.json'));
  if(f.kind==='shop')for(let i=1;i<=5;i++)fixture.product.push({
    sku:'paging_'+i,store:'north',name:'Trail pack test '+i,brand_id:'trail',type_id:'wear',
    price:500+i,published:true,on_hand:2
  });
  generated.createSQLiteCommandFixture(read(join(f.out,'query-plan.json')),read(join(f.out,'command-plan.json')),
    fixture,f.store,read(join(f.out,'subscription-plan.json')));
  writeFileSync(f.revocations,'[]',{flag:'wx'});
}
function watermark(f){
 const db=new DatabaseSync(f.store,{readOnly:true});
 try{const {epoch,head,published}=db.prepare('SELECT epoch,head,published FROM pac_watch_signal').get();
   const n=db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n;
   return {epoch,head,published,receipts:n};
 }finally{db.close();}
}
async function host(f){
  const me=await start(f.kind+'-host',process.execPath,[join(f.out,'server.mjs')],{
    PAC_QUERY_DB:f.store,PAC_QUERY_PRINCIPALS:JSON.stringify(f.users),PAC_ENABLE_ENTITY_COMMANDS:'synthetic',
    PAC_QUERY_LISTEN_PORT:String(f.port),PAC_QUERY_REVOCATIONS:f.revocations,PAC_CURSOR_KEY:f.appKey,
    PAC_SUBSCRIPTION_PROFILE:mode,...(f.workerBindings?{PAC_COLLECTION_WORKERS:JSON.stringify(f.workerBindings)}:{}),...(mode==='dapr'?{PAC_DAPR_BROKER:brokerBase,PAC_DAPR_BROKER_TOKEN:brokerKey}:{})
  },out=>{try{return JSON.parse(out.split('\n')[0]).port;}catch{ return null; }});
  assert.equal(me.value,f.port);f.child=me.child;
}
async function post(f,path,user,body){
  const r=await fetch(f.base+path,{method:'POST',headers:headers(user.token),body:JSON.stringify(body),signal:AbortSignal.timeout(2500)});
  return {status:r.status,body:await r.json()};
}
async function openWatch(f,path,user,query,cursor,expected=200){
  const c=ctrl();callbacks.push(()=>c.abort());
  const response=await fetch(f.base+'/subscriptions/'+path,{method:'POST',headers:headers(user.token),
    signal:AbortSignal.any([c.signal,AbortSignal.timeout(45000)]),body:JSON.stringify({query,...(cursor?{cursor}:{})})});
  if(response.status!==expected){const detail=response.status!==200?await response.text():'';c.abort();assert.fail('Subscription returned '+response.status+' expected '+expected+' '+detail);}
  if(expected!==200){const result=await response.json();c.abort();return result;}
  let carry='';
  const frames=[];
  const loop=(async()=>{try{
    for await(const bytes of response.body.pipeThrough(new TextDecoderStream())){
      carry+=bytes;let i;
      while((i=carry.indexOf('\n\n'))>=0){
        const raw=carry.slice(0,i);carry=carry.slice(i+2);
        if(raw.startsWith(':'))continue;
        const id=raw.match(/^id: (.+)$/m)?.[1],event=raw.match(/^event: (.+)$/m)?.[1],data=JSON.parse(raw.match(/^data: (.+)$/m)[1]);
        frames.push({id,event,...data});
      }
    }
  }catch{}})();
  return {frames,first:()=>until(()=>frames[0]),close:async()=>{c.abort();await loop;}};
}
const {chromium}=await import(process.env.PAC_PLAYWRIGHT?pathToFileURL(process.env.PAC_PLAYWRIGHT):'playwright-core');
const browser=await chromium.launch({executablePath:process.env.PAC_CHROME,args:['--disable-background-networking','--disable-gpu']});
async function page(f,user,path,label,width){
  const ctx=await browser.newContext({viewport:{width,height:width<500?844:920},reducedMotion:'reduce'});
  const outside=[],errors=[],requests=[];
  await ctx.route('**/*',route=>{const url=route.request().url();if(url.startsWith(f.base+'/'))return route.continue();outside.push(url);return route.abort();});
  const p=await ctx.newPage();p.setDefaultTimeout(9000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(r.url().includes('/subscriptions/'))requests.push({path:new URL(r.url()).pathname,hasCursor:!!r.postDataJSON()?.cursor});});
  await p.goto(f.base+path,{waitUntil:'domcontentloaded'});
  await p.getByLabel('Workspace access key').fill(user.token);
  await p.getByRole('button',{name:label,exact:true}).click();
  await p.getByText('Live updates on',{exact:true}).first().waitFor();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  assert(!await p.evaluate(()=>localStorage.length||sessionStorage.length));
  return {ctx,p,outside,errors,requests};
}
async function screen(p,name){if(evidenceFolder)await p.screenshot({path:join(evidenceFolder,name),animations:'disabled'});}
async function keypress(locator,p){
  await locator.focus();await p.keyboard.press('Enter');
}
const buyer=r=>r.p.getByRole('region',{name:'My order requests',exact:true});
const row=(r,id)=>r.p.getByRole('row').filter({hasText:id});
const orderHistory=(r,id)=>buyer(r).getByRole('listitem').filter({hasText:id});
async function create(f,r){
  const selection=r.p.getByRole('button',{name:'Inspect Summit Field Jacket',exact:true});
  await keypress(selection,r.p);
  await r.p.waitForFunction(()=>document.activeElement.id==='detail-heading');
  const committed=r.p.waitForResponse(x=>x.url()===f.base+'/commands/create_stock_order');
  await keypress(r.p.getByRole('button',{name:'Create order request',exact:true}),r.p);
  const response=await committed;assert.equal(response.status(),202);
  const order=await response.json();
  await orderHistory(r,order.records.created.id).locator('.tracked-pill').filter({hasText:'Pending confirmation'}).waitFor();
  return order;
}
async function settle(f,order){
  const result=await post(f,'/commands/create_stock_order/resolve',f.users[2],{id:order.job.id,decision:'confirm'});
  assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.state,'paid');
  return result;
}
async function ship(f,r,id){
  await keypress(row(r,id).getByRole('button',{name:'Inspect Summit Field Jacket',exact:true}),r.p);
  const result=r.p.waitForResponse(x=>x.url()===f.base+'/commands/advance_paid_order');
  await keypress(r.p.getByRole('button',{name:'Mark shipped',exact:true}),r.p);
  const response=await result;assert.equal(response.status(),200);
  return {receipt:await response.json(),input:response.request().postDataJSON()};
}
async function clean(...contexts){for(const r of contexts){assert.deepEqual(r.outside,[]);assert.deepEqual(r.errors,[]);await r.ctx.close();}}
async function basketRun(f){
  const buyer=f.users[0], other=f.users[3], remote=f.users[4];
  const add=await page(f,buyer,'/views/basket_add','Browse gear for basket',390);
  const basket=await page(f,buyer,'/views/basket','Open my basket',390);
  const quantityURL=f.base+'/commands/basket_set_quantity';
  const lines=actor=>post(f,'/queries/buyer_basket_lines',actor,{filters:[{field:'quantity',op:'gt',value:0}]});
  const stock=async()=> (await post(f,'/queries/buyer_catalog',buyer,{limit:8})).body.items.map(x=>[x.id,x.stock]);
  const stockBefore=await stock();
  const create=async(name,quantity)=>{
    await keypress(add.p.getByRole('button',{name:'Inspect '+name,exact:true}),add.p);
    await add.p.getByLabel('Units to add').fill(String(quantity));
    const reply=add.p.waitForResponse(x=>x.url()===f.base+'/commands/basket_add_line');
    await keypress(add.p.getByRole('button',{name:'Add to basket',exact:true}),add.p);
    const response=await reply;assert.equal(response.status(),200);
    const data=await response.json();
    await add.p.getByRole('region',{name:'Saved basket line',exact:true}).waitFor();
    return {created:data.records.created.id,request:response.request().postDataJSON(),data};
  };
  const first=await create('Alpine Trail Cap',2);
  const second=await create('Boulder Sleep Mat',3);
  const exact=(rows,want)=>assert.deepEqual(rows.map(x=>[x.id,x.quantity]),want);
  const firstCard=basket.p.getByRole('button',{name:'Inspect Alpine Trail Cap',exact:true});
  const secondCard=basket.p.getByRole('button',{name:'Inspect Boulder Sleep Mat',exact:true});
  await firstCard.waitFor();await secondCard.waitFor();
  exact((await lines(buyer)).body.items,[[first.created,2],[second.created,3]]);
  for(const actor of [other,remote]){
    exact((await lines(actor)).body.items,[]);
    const result=await post(f,'/commands/basket_set_quantity',actor,{id:first.created,revision:0,key:'access_control',input:{quantity:7}});
    assert.equal(result.body.code,'COMMAND_DENIED');
  }
  const set=async(locator,value)=>{
    await keypress(locator,basket.p);
    await basket.p.getByLabel('New quantity').fill(String(value));
    const reply=basket.p.waitForResponse(x=>x.url()===quantityURL);
    await keypress(basket.p.getByRole('button',{name:'Save quantity',exact:true}),basket.p);
    const response=await reply;assert.equal(response.status(),200);
    return {request:response.request().postDataJSON(),data:await response.json()};
  };
  const update=await set(firstCard,4);
  exact((await lines(buyer)).body.items,[[first.created,4],[second.created,3]]);
  const stale=await post(f,'/commands/basket_set_quantity',buyer,{...update.request,key:'stale_update',input:{quantity:9}});
  assert.equal(stale.body.code,'COMMAND_STALE');
  const remove=await set(secondCard,0);
  await secondCard.waitFor({state:'hidden'});
  exact((await lines(buyer)).body.items,[[first.created,4]]);
  await screen(basket.p,'eshop-basket-390.png');
  await clean(add,basket);
  await stop(f.child);await host(f);
  const reopened=await page(f,buyer,'/views/basket','Open my basket',390);
  await reopened.p.getByRole('button',{name:'Inspect Alpine Trail Cap',exact:true}).waitFor();
  assert.equal(await reopened.p.getByRole('button',{name:'Inspect Boulder Sleep Mat',exact:true}).count(),0);
  exact((await lines(buyer)).body.items,[[first.created,4]]);
  assert.deepEqual((await post(f,'/commands/basket_add_line',buyer,first.request)).body,first.data);
  assert.deepEqual((await post(f,'/commands/basket_set_quantity',buyer,remove.request)).body,remove.data);
  exact((await lines(buyer)).body.items,[[first.created,4]]);
  assert.deepEqual(await stock(),stockBefore);
  await clean(reopened);
  return {addedTwoDistinctSkus:true,retainedFirstQuantity:4,removedSecondFromActiveView:true,
    recoveredAfterHostRestart:true,exactCreateAndRemovalReplay:true,buyerAndTenantScope:true,
    staleRevisionRejected:true,noStockReservation:true,phoneWidth:390};
}
async function checkoutRun(f){
  const buyer=f.users[3], other=f.users[4], route='/commands/submit_reviewed_basket';
  const db=new DatabaseSync(f.store);
  const enc=x=>Buffer.from(x,'utf16le').swap16(), tenant=enc('north');
  const target=db.prepare('SELECT sku,on_hand,_pac_revision FROM pac_q_data_product WHERE store=? AND name=? AND published=1')
    .get(tenant,enc('Alpine Trail Cap'));
  assert(target);
  const sku=Buffer.from(target.sku).swap16().toString('utf16le');
  const price=(amount,revision,after,name='Alpine Trail Cap')=>assert.equal(db.prepare('UPDATE pac_q_data_product SET price=?, name=?, _pac_revision=? WHERE store=? AND sku=? AND _pac_revision=?')
    .run(amount,enc(name),after,tenant,target.sku,revision).changes,1);
  const add=async(revision,key)=>{
    const response=await post(f,'/commands/basket_add_line',buyer,{records:{item:{id:sku,revision}},key,input:{quantity:1}});
    assert.equal(response.status,200,JSON.stringify(response.body));return response.body.records.created.id;
  };
  const counts=()=>['pac_q_collection_results','pac_q_collection_outbox','pac_q_decisions','pac_q_command_receipts','pac_q_data_checkout_shipping'].map(t=>db.prepare('SELECT count(*) n FROM '+t).get().n);
  const read=async who=>(await post(f,route+'/revision',who,{shipping_reference:'fixture_shipping'})).body;
  let context;
  try{
    price(799,target._pac_revision,target._pac_revision+1);
    await add(target._pac_revision+1,'checkout_price_first');
    price(999,target._pac_revision+1,target._pac_revision+2,'Alpine Trail Cap revised');
    await add(target._pac_revision+2,'checkout_price_second');
    const before=await read(buyer), beforeCounts=counts();
    assert.equal(before.total,1798);assert.equal(before.items.length,2);
    assert.deepEqual(before.items.map(i=>[i.unit_price,i.item_name]).sort((a,b)=>a[0]-b[0]),[[799,'Alpine Trail Cap'],[999,'Alpine Trail Cap revised']]);
    assert.equal((await read(other)).items.length,0);
    const addressUpdate=db.prepare('UPDATE pac_q_data_shipping_address SET street=?,_pac_revision=_pac_revision+1 WHERE id=? AND store=?');
    const setAddress=value=>assert.equal(addressUpdate.run(enc(value),enc('fixture_shipping'),tenant).changes,1);
    setAddress('PAC-ADDRESS-ONLY-B');
    const stale=await post(f,route,buyer,{snapshot:before.snapshot,key:'address_stale_review',
       input:{shipping_reference:'fixture_shipping',payment_fixture:'fixture_accept'}});
    assert.equal(stale.status,409);
    assert.deepEqual(counts(),beforeCounts);
    assert.deepEqual((await read(buyer)).items,before.items);
    assert.equal((await read(buyer)).reviewedRecord.street,'PAC-ADDRESS-ONLY-B');
    setAddress('PAC-ADDRESS-ONLY-A');
    const refreshed=await read(buyer);
    context=await page(f,buyer,'/views/basket','Open my basket',390);
    const ui=context.p.getByRole('region',{name:'Checkout',exact:true}), seen=[];
    let interceptedReceipt;
    await context.ctx.route('**'+route,async intercepted=>{
      seen.push(intercepted.request().postDataJSON());
      if(seen.length===1){await intercepted.abort();return;}
      if(seen.length===2){
        const result=await intercepted.fetch();assert.equal(result.status(),202);
        interceptedReceipt=await result.json();await intercepted.abort();return;
      }
      await intercepted.continue();
    });
    await keypress(ui.getByRole('button',{name:'Review full basket'}),context.p);
    await ui.getByText('Reviewed total: $17.98',{exact:true}).waitFor();
    await ui.getByRole('region',{name:'Shipping address at checkout'}).getByText('PAC-ADDRESS-ONLY-A',{exact:true}).waitFor();
    await keypress(ui.getByRole('button',{name:'Submit reviewed basket'}),context.p);
    const retry=ui.getByRole('button',{name:'Retry same checkout'});
    await retry.waitFor();
    assert.deepEqual(await read(buyer),refreshed);
    assert.deepEqual(counts(),beforeCounts);
    await until(()=>retry.isEnabled()); await keypress(retry,context.p);
    await until(()=>interceptedReceipt);
    await ui.getByRole('alert').waitFor();
    assert.equal((await read(buyer)).items.length,0);
    assert.deepEqual(counts(),[beforeCounts[0]+1,beforeCounts[1]+1,beforeCounts[2],beforeCounts[3]+1,beforeCounts[4]+1]);
    await stop(f.child);
    setAddress('PAC-ADDRESS-ONLY-B');
    await host(f);
    assert.equal((await post(f,'/queries/checkout_shipping',buyer,{filters:[{field:'id',op:'eq',value:interceptedReceipt.id}]})).body.items[0].street,'PAC-ADDRESS-ONLY-A');
    price(3999,target._pac_revision+2,target._pac_revision+3,'New current catalog label');
    const newer=await add(target._pac_revision+3,'checkout_newer_basket');
    const received=context.p.waitForResponse(r=>r.url()===f.base+route&&r.status()===202);
    await until(()=>retry.isEnabled()); await keypress(retry,context.p);
    assert.deepEqual(await (await received).json(),interceptedReceipt);
    await ui.getByText('Order submitted. Payment pending.',{exact:true}).waitFor();
    assert.equal(await ui.getByRole('link',{name:'View order history',exact:true}).getAttribute('href'),'/views/orders');
    assert.deepEqual(seen,[seen[0],seen[0],seen[0]]);
    assert.deepEqual((await read(buyer)).items.map(x=>x.id),[newer]);
    assert.equal((await read(other)).items.length,0);
    assert.equal(db.prepare('SELECT on_hand FROM pac_q_data_product WHERE store=? AND sku=?').get(tenant,target.sku).on_hand,target.on_hand);
    assert.deepEqual(counts(),[beforeCounts[0]+1,beforeCounts[1]+1,beforeCounts[2],beforeCounts[3]+2,beforeCounts[4]+1]);
    await screen(context.p,'eshop-checkout-submitted-390.png');
    const cancel=ui.getByRole('button',{name:'Cancel submitted order',exact:true});
    const payload={id:interceptedReceipt.id,decision:'buyer_cancel'};
    assert.equal((await post(f,route+'/resolve',other,payload)).status,403);
    const wrongOwner=f.users[7];
    assert.equal((await post(f,route+'/resolve',wrongOwner,payload)).status,403);
    let lostCancel, attempts=0;
    await context.ctx.route('**'+route+'/resolve',async intercepted=>{
      assert.deepEqual(intercepted.request().postDataJSON(),payload);
      if(++attempts===1){
        const result=await intercepted.fetch();assert.equal(result.status(),200);
        lostCancel=await result.json();await intercepted.abort();return;
      }
      await intercepted.continue();
    });
    await until(()=>cancel.isEnabled()); await keypress(cancel,context.p);
    await until(()=>lostCancel||context.errors.length); assert.ok(lostCancel,JSON.stringify(context.errors));
    await ui.getByText('Cancellation not confirmed. Retry to check the same order.',{exact:true}).waitFor();
    await stop(f.child);await host(f);
    const replay=context.p.waitForResponse(r=>r.url()===f.base+route+'/resolve'&&r.status()===200);
    await until(()=>cancel.isEnabled()); await keypress(cancel,context.p);
    assert.deepEqual(await (await replay).json(),lostCancel);
    await ui.getByRole('status').getByText('Order cancelled. No payment taken.',{exact:true}).waitFor();
    assert.equal(await cancel.count(),0);
    assert.equal(db.prepare('SELECT state FROM pac_q_collection_state WHERE id=?').get(payload.id).state,'cancelled');
    assert.equal(db.prepare('SELECT count(*) n FROM pac_q_collection_steps WHERE id=?').get(payload.id).n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM pac_q_collection_holds WHERE id=?').get(payload.id).n,0);
    await screen(context.p,'eshop-checkout-cancelled-390.png');
    return {browserFaultBeforeCommit:true,browserFaultAfterCommit:true,exactReplayAfterHostRestart:true,
      preservedNewerBasket:true,logicalOutboxRows:1,paymentCalls:0,stockUnchanged:true,reviewedTotalMinor:1798,
      sameSkuQuantities:[1,1],authoritativeNamesCapturedOnSeparateAdds:true,viewport:390,receiptCopy:'Order submitted. Payment pending.',
      cancellation:{buyerKeyboardFlow:true,sameTenantOtherBuyerDenied:true,otherTenantDenied:true,lostReplyReplayAfterRestart:true,
        durableSteps:1,holds:0,statusCopy:'Order cancelled. No payment taken.'}};
  } finally {db.close();if(context)await clean(context);}
}
async function automaticCheckoutRun(f){
  assert.equal(mode,'dapr');
  const route='/commands/submit_reviewed_basket',buyer=f.users[7],clock=f.users[8],catalog=f.users[9],pay=f.users[10];
  const db=new DatabaseSync(f.store),enc=x=>Buffer.from(x,'utf16le').swap16(),tenant=enc('north');
  const s1=enc('paging_1'),s2=enc('paging_2'),s3=enc('paging_3'),s4=enc('paging_4');
  const select=db.prepare('SELECT on_hand FROM pac_q_data_product WHERE store=? AND sku=?');
  const status=db.prepare('SELECT state FROM pac_q_collection_state WHERE id=?');
  const receipts=db.prepare('SELECT count(*) AS n FROM pac_q_collection_steps WHERE id=?');
  const holds=db.prepare('SELECT units,status FROM pac_q_collection_holds WHERE id=?');
  const settlement=db.prepare('SELECT status FROM pac_q_collection_payment WHERE id=?');
  const sessions=[];
  try {
    for(const [sku,n] of [[s1,1],[s2,2],[s3,2],[s4,2]]){
      assert.equal(db.prepare('UPDATE pac_q_data_product SET on_hand=? WHERE store=? AND sku=?').run(n,tenant,sku).changes,1);
    }
    for(const [label,sku,paymentFixture] of [
      ['cancelled',s2,'fixture_accept'],['short',s1,'fixture_accept'],
      ['paid',s2,'fixture_accept'],['declined',s3,'fixture_decline']
    ]){
      const lines=label==='paid'?[[s2,'Original woven cap',1099],[s2,'Original woven cap',1199],
        [s4,'Original camp mug',450],[s4,'Original camp mug',450]]:[[sku,'Named gear before checkout',799],[sku,'Named gear before checkout',999]];
      for(const [i,[item,name,price]] of lines.entries())
        db.prepare('INSERT INTO pac_q_data_basket_line (id,buyer_id,store,item_id,item_name,units,unit_price) VALUES (?,?,?,?,?,?,?)')
          .run(enc('automatic_'+label+i),enc(buyer.id),tenant,item,enc(name),1,price);
      const reviewed=await post(f,route+'/revision',buyer,{shipping_reference:'dispatch_shipping'});
      assert.equal(reviewed.body.total,label==='paid'?3198:1798);
      const checkout=await post(f,route,buyer,{snapshot:reviewed.body.snapshot,key:'auto_checkout_'+label,
        input:{shipping_reference:'dispatch_shipping',payment_fixture:paymentFixture}});
      assert.equal(checkout.status,202);
      sessions.push(checkout.body.id);
      if(label==='cancelled')assert.equal((await post(f,route+'/resolve',buyer,{id:checkout.body.id,decision:'buyer_cancel'})).status,200);
    }
    const [cancelled,short,paid,declined]=sessions;
    assert.deepEqual(sessions.map(id=>status.get(id).state),['cancelled','submitted','submitted','submitted']);
    await stop(f.child);
    for(const sku of [s2,s4])db.prepare('UPDATE pac_q_data_product SET name=?,price=8999 WHERE store=? AND sku=?')
      .run(enc('Repriced after checkout'),tenant,sku);
    // Advance only the synthetic fixture while the application is down; no manual service API runs.
    for(const id of sessions)assert.equal(db.prepare('UPDATE pac_q_collection_outbox SET due_at=? WHERE id=?').run(Date.now()-1,id).changes,1);
    const revoked=JSON.parse(readFileSync(f.revocations,'utf8'));
    const payHash=createHash('sha256').update(Buffer.from(pay.token,'hex')).digest('hex');
    writeFileSync(f.revocations,JSON.stringify([...revoked,payHash]));
    const binding={command:'submit_reviewed_basket',tenant:'north',workers:{expire:clock.id,reserve:catalog.id,payment:pay.id}};
    f.workerBindings=[{...binding,workers:{...binding.workers,expire:buyer.id}}];
    await assert.rejects(host(f),/Invalid Dapr collection worker binding/);
    f.workerBindings=[binding];
    await stop(dapr.child);
    await host(f);
    await sleep(5200);
    assert.deepEqual(sessions.map(id=>status.get(id).state),['cancelled','submitted','submitted','submitted']);
    await startDapr();
    await until(()=>status.get(short).state==='cancelled'&&status.get(paid).state==='validated'&&status.get(declined).state==='validated',14000);
    assert.deepEqual(sessions.map(id=>settlement.get(id)?.status),[undefined,undefined,'queued','queued']);
    assert.deepEqual(sessions.map(id=>receipts.get(id).n),[1,2,2,2]);
    assert.deepEqual(holds.all(short),[]);assert.deepEqual(holds.all(cancelled),[]);
    assert.deepEqual([s1,s2,s3,s4].map(sku=>select.get(tenant,sku).on_hand),[1,0,0,0]);
    await stop(f.child);
    // Original worker identity and durable state are reused after explicit synthetic unrevocation.
    writeFileSync(f.revocations,JSON.stringify(revoked));
    await host(f);
    await until(()=>status.get(paid).state==='paid'&&settlement.get(declined)?.status==='declined',14000);
    assert.deepEqual(sessions.map(id=>status.get(id).state),['cancelled','cancelled','paid','cancelled']);
    assert.deepEqual(sessions.map(id=>receipts.get(id).n),[1,2,3,3]);
    assert.deepEqual([s1,s2,s3,s4].map(sku=>select.get(tenant,sku).on_hand),[1,0,2,0]);
    assert.deepEqual(holds.all(paid).map(x=>({...x})),[{units:2,status:'committed'},{units:2,status:'committed'}]);
    assert.deepEqual(holds.all(declined).map(x=>({...x})),[{units:2,status:'released'}]);
    const head=watermark(f);
    await injectHint(head.epoch,head.head);await injectHint(head.epoch,head.head);
    await sleep(400);
    assert.deepEqual(sessions.map(id=>receipts.get(id).n),[1,2,3,3]);
    assert.deepEqual([s1,s2,s3,s4].map(sku=>select.get(tenant,sku).on_hand),[1,0,2,0]);
    const desk=f.users[1], otherBuyer=f.users[3], unassigned=f.users[5], wrongTenant=f.users[6];
    const command='/commands/ship_checkout_order';
    const fetchOrder=(who,id,query='checkout_history')=>post(f,'/queries/'+query,who,{filters:[{field:'id',op:'eq',value:id}],limit:1});
    const ownOrder=await fetchOrder(buyer,paid);
    for(const who of [buyer,desk]){
      const record=await fetchOrder(who,paid,'checkout_shipping');
      assert.equal(record.status,200);assert.equal(record.body.items[0].street,'PAC-ADDRESS-ONLY-A');
      assert.equal((await post(f,'/queries/checkout_shipping',who,{})).status,400);
    }
    for(const who of [otherBuyer,f.users[11],unassigned,wrongTenant])
      assert.deepEqual((await fetchOrder(who,paid,'checkout_shipping')).body.items,[]);
    assert.doesNotMatch(JSON.stringify(ownOrder.body),/PAC-ADDRESS-ONLY/);
    const stream=await openWatch(f,'checkout_history_live',buyer,{limit:8});
    const streamBase=await stream.first();
    assert.doesNotMatch(JSON.stringify(streamBase),/PAC-ADDRESS-ONLY/);
    await stream.close();
    assert.deepEqual(ownOrder.body.items,[{code:paid,id:paid,status:'paid',subtotal:3198}]);
    assert.deepEqual((await fetchOrder(otherBuyer,paid)).body.items,[]);
    assert.deepEqual((await fetchOrder(f.users[11],paid)).body.items,[]);
    assert.deepEqual((await fetchOrder(unassigned,paid,'checkout_desk')).body.items,[]);
    assert.deepEqual((await fetchOrder(wrongTenant,paid,'checkout_desk')).body.items,[]);
    const fetchLines=(who,kind)=>post(f,'/queries/checkout_'+kind+'_lines',who,{filters:[{field:'order_id',op:'eq',value:paid}],limit:100});
    const buyerLines=(await fetchLines(buyer,'buyer')).body.items;
    const staffLines=(await fetchLines(desk,'staff')).body.items;
    assert.deepEqual(buyerLines,staffLines);
    assert.deepEqual(buyerLines.map(x=>[x.item_name,x.units,x.unit_price]).sort((a,b)=>a[2]-b[2]),
      [['Original camp mug',1,450],['Original camp mug',1,450],['Original woven cap',1,1099],['Original woven cap',1,1199]]);
    assert(buyerLines.every(x=>x.order_id===paid));
    for(const [who,kind] of [[otherBuyer,'buyer'],[f.users[11],'buyer'],[unassigned,'staff'],[wrongTenant,'staff']])
      assert.deepEqual((await fetchLines(who,kind)).body.items,[]);
    assert.equal((await fetchLines(buyer,'staff')).status,403);
    for(const who of [buyer,unassigned,wrongTenant])
      assert.equal((await post(f,command+'/revision',who,{id:paid})).status,403);
    const revision=(await post(f,command+'/revision',desk,{id:paid})).body.revision;
    assert.equal((await post(f,command,desk,{id:paid,revision:revision-1,key:'stale_checkout_ship',input:{}})).status,409);
    for(const id of [cancelled,short,declined]){
      const use=(await post(f,command+'/revision',desk,{id})).body.revision;
      const blocked=await post(f,command,desk,{id,revision:use,key:'blocked_order_ship',input:{}});
      assert.equal(blocked.status,422);assert.equal(blocked.body.code,'RULE_TRANSITION_STATE');
    }
    const shopper=await page(f,buyer,'/views/orders','Open my orders',390);
    const worker=await page(f,desk,'/views/checkout_fulfillment','Open checkout desk',1365);
    let coldBuyerOrderLink;
    try{
      const shopperRow=row(shopper,paid), operatorRow=row(worker,paid);
      await shopperRow.getByText('Paid',{exact:true}).waitFor();
      await shopperRow.getByText('$31.98',{exact:true}).waitFor();
      const blocked=row(worker,declined);
      await keypress(blocked.getByRole('button',{name:'Inspect '+declined}),worker.p);
      assert.equal(await worker.p.getByRole('button',{name:'Mark shipped',exact:true}).isDisabled(),true);
      await keypress(operatorRow.getByRole('button',{name:'Inspect '+paid}),worker.p);
      await keypress(shopperRow.getByRole('button',{name:'Inspect '+paid}),shopper.p);
      for(const ui of [shopper,worker]){
        const address=ui.p.getByRole('region',{name:'Shipping address at checkout',exact:true});
        await address.getByText('PAC-ADDRESS-ONLY-A',{exact:true}).waitFor();
        assert.equal(await address.getByText('PAC-ADDRESS-ONLY-B',{exact:true}).count(),0);
        const detail=ui.p.getByRole('region',{name:'Items at checkout',exact:true});
        await detail.getByText('$10.99',{exact:true}).waitFor();
        await detail.getByText('$11.99',{exact:true}).waitFor();
        await until(async()=>await detail.getByText('Original camp mug',{exact:true}).count()===2);
        assert.equal(await detail.getByText('Repriced after checkout',{exact:true}).count(),0);
      }
      const apply=worker.p.getByRole('button',{name:'Mark shipped',exact:true});
      await until(()=>apply.isEnabled());
      const sent=worker.p.waitForRequest(r=>r.url()===f.base+command&&r.method()==='POST');
      await keypress(apply,worker.p);
      const body=(await sent).postDataJSON();
      assert.equal(body.id,paid);
      await shopperRow.getByText('Shipped',{exact:true}).waitFor();
      await shopper.p.getByRole('region',{name:'Items at checkout',exact:true}).scrollIntoViewIfNeeded();
      await screen(shopper.p,'checkout-order-lines-390.png');
      await screen(worker.p,'checkout-fulfillment-1365.png');
      const canonical=()=>db.prepare('SELECT state FROM pac_q_collection_state WHERE id=?').get(paid).state;
      assert.equal(canonical(),'shipped');
      assert.equal(receipts.get(paid).n,4);
      const copiedOrderUrl=await copyBuyerOrderLink(shopper.p,paid);
      await stop(f.child);await host(f);
      const resumed=await openWatch(f,'checkout_history_live',buyer,{limit:8},streamBase.id);
      const catchup=await resumed.first();
      assert.match(JSON.stringify(catchup),/shipped/);
      assert.doesNotMatch(JSON.stringify(resumed.frames),/PAC-ADDRESS-ONLY/);
      await resumed.close();
      coldBuyerOrderLink=await verifyBuyerOrderDeepLink({browser,base:f.base,copiedOrderUrl,orderId:paid,buyer,
        sameTenantOtherBuyer:otherBuyer,otherTenantSameBuyer:f.users[11]});
      const replay=await post(f,command,desk,body);
      assert.equal(replay.status,200);assert.equal(replay.body.record.status,'shipped');assert.equal(receipts.get(paid).n,4);
      await shopper.p.reload({waitUntil:'domcontentloaded'});
      await shopper.p.getByLabel('Workspace access key').fill(buyer.token);
      await shopper.p.getByRole('button',{name:'Open my orders',exact:true}).click();
      await row(shopper,paid).getByText('Shipped',{exact:true}).waitFor();
      assert.equal(canonical(),'shipped');
      assert.deepEqual((await fetchLines(buyer,'buyer')).body.items,buyerLines);
      await keypress(row(shopper,paid).getByRole('button',{name:'Inspect '+paid}),shopper.p);
      await shopper.p.getByRole('region',{name:'Items at checkout',exact:true}).getByText('$11.99',{exact:true}).waitFor();
      assert.equal((await fetchOrder(buyer,paid)).body.items[0].status,'shipped');
    }finally{await clean(shopper,worker);}
    return {automatic:true,fixtureDeadlineAdvancedWhileOffline:true,roleRevocationPreventedSettlement:true,
      unavailableBrokerFailedClosedThenRecovered:true,wrongRoleBindingRefused:true,
      resumedAcrossTwoGeneratedHostStarts:true,perOrderTransitionsBeforeFulfillment:[1,2,3,3],duplicateHintsDidNotRepeatHoldsOrPayment:true,
      cancelledAndShortOrdersNeverEnteredPayment:true,syntheticDeclineRestoredStock:true,realPayment:false,
      fulfilled:{sameCanonicalSubmittedId:true,paidOnly:true,wrongBuyerTenantDeskDenied:true,staleWriteRejected:true,
        buyerSawShippedLiveAndAfterRestart:true,shipmentReplayDidNotDuplicate:true,visibleReviewedTotalMinor:3198,immutableLinesAfterCatalogDrift:true,buyerAndStaffViewsMatch:true,scopedLineReads:true,lineRecordsStableAcrossRestart:true,reviewedAddressInBuyerAndStaffDetail:true,addressExcludedFromProjectionAndReplay:true,coldBuyerOrderLink}};
  }finally{db.close();}
}
async function shopRun(f){
  const [client,worker,,other,cross,wrongDesk,wrongTenant]=f.users;
  const patients=await page(f,client,'/','Open trail catalog',390);
  const staff=await page(f,worker,'/views/fulfillment','Open fulfillment desk',1365);
  // Independent source-derived browse journey. The 3000 ms ceiling is a
  // deterministic smoke budget for this fixture, not a percentile or SLO claim.
  const nav=patients.p.getByRole('navigation',{name:'Shop by brand',exact:true});
  const jacket=patients.p.getByRole('button',{name:'Inspect Summit Field Jacket',exact:true});
  const cap=patients.p.getByRole('button',{name:'Inspect Alpine Trail Cap',exact:true});
  const brand=name=>nav.getByRole('button',{name,exact:true});
  await brand('Trailworks').waitFor();
  await brand('Summit Outfitters').waitFor();
  assert.equal(await brand('Private release label').count(),0);
  assert.equal(await brand('South Outlet').count(),0);
  await jacket.waitFor();
  const started=performance.now();
  await keypress(brand('Trailworks'),patients.p);
  await cap.waitFor({timeout:3000});
  const filterMs=Math.round(performance.now()-started);
  assert.equal(await brand('Trailworks').getAttribute('aria-pressed'),'true');
  assert.equal(await jacket.count(),0);
  await patients.p.getByLabel('Sort products').selectOption({label:'Price: high to low'});
  await until(async()=>patients.p.getByRole('button',{name:/^Inspect /}).first().getAttribute('aria-label').then(x=>x==='Inspect Boulder Sleep Mat'),3000);
  await keypress(brand('All brands'),patients.p);
  await jacket.waitFor({timeout:3000});
  assert.equal(await brand('All brands').getAttribute('aria-pressed'),'true');
  const typeNav=patients.p.getByRole('navigation',{name:'Shop by product type',exact:true});
  const type=name=>typeNav.getByRole('button',{name,exact:true});
  const mat=patients.p.getByRole('button',{name:'Inspect Boulder Sleep Mat',exact:true});
  await type('Camp gear').waitFor();
  const pager=patients.p.getByRole('navigation',{name:'Collection pages'});
  await keypress(pager.getByRole('button',{name:'Next page',exact:true}),patients.p);
  await pager.getByText('9–9 of 9',{exact:true}).waitFor({timeout:3000});
  const resetPage=patients.p.waitForRequest(req=>{
    if(new URL(req.url()).pathname!=='/subscriptions/buyer_catalog_live')return false;
    const query=req.postDataJSON()?.query;
    return query?.offset===0&&query.filters.some(x=>x.field==='type_key'&&x.value==='camp');
  },{timeout:3000});
  await keypress(type('Camp gear'),patients.p);
  await resetPage;
  await mat.waitFor({timeout:3000});
  await keypress(brand('Summit Outfitters'),patients.p);
  await patients.p.getByText('No gear matches that search.',{exact:true}).waitFor({timeout:3000});
  await keypress(brand('Trailworks'),patients.p);
  await mat.waitFor({timeout:3000});
  assert.equal(await cap.count(),0);
  await keypress(brand('All brands'),patients.p);
  await mat.waitFor({timeout:3000});
  await keypress(brand('Trailworks'),patients.p);
  await keypress(type('All product types'),patients.p);
  await cap.waitFor({timeout:3000});
  assert.equal(await jacket.count(),0);
  await keypress(type('Camp gear'),patients.p);
  await mat.waitFor({timeout:3000});
  assert.deepEqual(await patients.p.getByRole('button',{name:/^Inspect /}).allTextContents(),[await mat.textContent()]);
  await keypress(type('All product types'),patients.p);
  await keypress(brand('All brands'),patients.p);
  await jacket.waitFor({timeout:3000});
  evidence.browser.eshopDualFacet={bothSelectionOrders:true,emptyIntersection:true,independentClear:true,keyboard:true,typedRequestResetOffset:true};
  const south=await page(f,cross,'/','Open trail catalog',390);
  await south.p.getByRole('button',{name:'South Outlet',exact:true}).waitFor();
  assert.equal(await south.p.getByRole('button',{name:'Trailworks',exact:true}).count(),0);
  await south.p.getByRole('button',{name:'Outlet clothing',exact:true}).waitFor();
  assert.equal(await south.p.getByRole('button',{name:'Camp gear',exact:true}).count(),0);
  const expected=await post(f,'/queries/buyer_brands',client,{});
  assert.equal(expected.status,200);
  assert.deepEqual(expected.body.items.map(x=>x.name),['Summit Outfitters','Trailworks']);
  assert.equal(await patients.p.evaluate(()=>document.documentElement.scrollWidth),390);
  await clean(south);
  evidence.browser.eshopBrandNavigation={brandMatches:true,privateAndOtherTenantExcluded:true,
    sortConfirmed:true,keyboardAndPressedState:true,viewport:390,filterMs,smokeBudgetMs:3000};
  const ownerWatch=await openWatch(f,'buyer_order_live',other,{limit:8});
  const tenantWatch=await openWatch(f,'buyer_order_live',cross,{limit:8});
  const realWatch=await openWatch(f,'buyer_order_live',client,{limit:8});
  const snapshot=await realWatch.first();
  assert.deepEqual((await ownerWatch.first()).data.items,[]);assert.deepEqual((await tenantWatch.first()).data.items,[]);
  assert.equal((await openWatch(f,'buyer_order_live',other,{limit:8},snapshot.id,400)).code,'SUBSCRIPTION_CURSOR');
  assert.equal((await openWatch(f,'buyer_order_live',client,{limit:4},snapshot.id,400)).code,'SUBSCRIPTION_CURSOR');
  assert.equal((await openWatch(f,'buyer_order_live',worker,{limit:8},undefined,403)).code,'SUBSCRIPTION_DENIED');
  const first=await create(f,patients),id=first.records.created.id;
  await row(staff,id).getByText('Awaiting decision',{exact:true}).waitFor();
  const before=watermark(f);
  const forged={id,revision:0,key:'before_payment',input:{}};
  assert.equal((await post(f,'/commands/advance_paid_order',worker,forged)).body.code,'RULE_TRANSITION_STATE');
  for(const denied of [client,wrongDesk,wrongTenant])
    assert.equal((await post(f,'/commands/advance_paid_order',denied,forged)).body.code,'COMMAND_DENIED');
  assert.equal(watermark(f).head,before.head);assert.equal(watermark(f).receipts,before.receipts);
  await settle(f,first);
  await row(staff,id).getByText('Paid',{exact:true}).waitFor();
  await orderHistory(patients,id).locator('.tracked-pill').filter({hasText:'Ready for fulfillment'}).waitFor();
  const sent=Date.now(),result=await ship(f,staff,id);
  assert.equal(result.receipt.record.status,'shipped');assert.equal(result.receipt.revision,2);
  await staff.p.getByRole('status',{name:'Shipment status recorded'}).waitFor();
  await orderHistory(patients,id).locator('.tracked-pill').filter({hasText:'Shipped'}).waitFor();
  assert.equal(await patients.p.getByRole('button',{name:'Check order status',exact:true}).count(),0);
  const liveMilliseconds=Date.now()-sent;
  await screen(patients.p,'eshop-buyer-live-390.png');await screen(staff.p,'eshop-fulfillment-1365.png');
  const ack=await until(()=>{const v=watermark(f);return v.head===v.published&&v;});
  const retry=await post(f,'/commands/advance_paid_order',worker,result.input);
  assert.deepEqual(retry.body,result.receipt);assert.equal(watermark(f).head,ack.head);assert.equal(watermark(f).receipts,ack.receipts);
  const delivered=await until(()=>realWatch.frames.findLast(x=>x.data?.items.some(y=>y.id===id&&y.status==='shipped')));
  const atLatest=realWatch.frames.length;
  if(mode==='dapr'){
    const old=await daprState(ack.epoch);
    assert.equal(old.state.head,ack.head);assert(old.daprDeliveries>=3);
    await injectHint(ack.epoch,ack.head);
    await injectHint(ack.epoch,ack.head-1);
    await until(async()=>{const s=await daprState(ack.epoch);return s.daprDeliveries>=old.daprDeliveries+2;});
    assert.equal(realWatch.frames.length,atLatest);
  }
  assert.equal(ownerWatch.frames.length,1);assert.equal(tenantWatch.frames.length,1);
  assert.deepEqual(Object.keys(delivered.data.items[0]).sort(),['id','product','quantity','status']);
  const second=await create(f,patients),secondId=second.records.created.id;
  await settle(f,second);
  await row(staff,secondId).getByText('Paid',{exact:true}).waitFor();
  await orderHistory(patients,secondId).locator('.tracked-pill').filter({hasText:'Ready for fulfillment'}).waitFor();
  await patients.ctx.setOffline(true);
  await patients.p.getByText('Reconnecting. Showing the last confirmed view.',{exact:true}).first().waitFor();
  const secondResult=await ship(f,staff,secondId);
  assert.equal(secondResult.receipt.record.status,'shipped');
  assert.equal(await orderHistory(patients,secondId).locator('.tracked-pill').filter({hasText:'Shipped'}).count(),0);
  await patients.ctx.setOffline(false);
  await orderHistory(patients,secondId).locator('.tracked-pill').filter({hasText:'Shipped'}).waitFor();
  assert(patients.requests.some(r=>r.path==='/subscriptions/buyer_order_live'&&r.hasCursor));
  assert(await patients.p.evaluate(()=>performance.getEntriesByType('navigation').length===1));
  const third=await create(f,patients), thirdId=third.records.created.id;
  await settle(f,third);
  await row(staff,thirdId).getByText('Paid',{exact:true}).waitFor();
  await orderHistory(patients,thirdId).locator('.tracked-pill').filter({hasText:'Ready for fulfillment'}).waitFor();
  let recovery;
  if(mode==='dapr')await stop(dapr.child);
  const recoveredInput={id:thirdId,revision:1,key:'recovery_third',input:{}};
  const thirdResult=await post(f,'/commands/advance_paid_order',worker,recoveredInput);
  assert.equal(thirdResult.status,200);assert.equal(thirdResult.body.record.status,'shipped');
  if(mode==='dapr'){
    const crash=watermark(f);assert(crash.head>crash.published);
    await stop(f.child);
    await startDapr();await host(f);
    recovery=await until(async()=>{const v=watermark(f);const s=await daprState(v.epoch);
      return v.head===v.published&&s.state.head===v.head&&s.daprDeliveries>=1&&{state:true,notification:true,recoveredWithoutOriginalProcess:true};});
  }else{
    await stop(f.child);await host(f);recovery={recoveredWithoutOriginalProcess:true};
  }
  assert.deepEqual((await post(f,'/commands/advance_paid_order',worker,recoveredInput)).body,thirdResult.body);
  await orderHistory(patients,thirdId).locator('.tracked-pill').filter({hasText:'Shipped'}).waitFor();
  const retained=await openWatch(f,'buyer_order_live',client,{limit:8},delivered.id);
  const resumed=await retained.first();
  assert(resumed.data.items.some(o=>o.id===thirdId&&o.status==='shipped'));
  assert(['resume','reset'].includes(resumed.mode));
  const fresh=await openWatch(f,'buyer_order_live',client,{limit:8},snapshot.id);
  assert.equal((await fresh.first()).mode,'reset');
  writeFileSync(f.revocations,JSON.stringify([createHash('sha256').update(Buffer.from(client.token,'hex')).digest('hex')]));
  await patients.p.getByRole('alert').getByText('Your access ended. Reconnect with an active workspace key.').waitFor();
  assert.equal(await buyer(patients).count(),0);
  await until(()=>retained.frames.some(x=>x.event==='revoked'));
  assert.equal((await openWatch(f,'buyer_order_live',client,{limit:8},undefined,401)).code,'AUTH_REQUIRED');
  assert.equal(retained.frames.filter(x=>x.event==='projection').length,1);
  await Promise.all([retained,ownerWatch,tenantWatch,realWatch,fresh].map(x=>x.close()));
  await clean(patients,staff);
  return {actualCreatedOrders:3,staffGuardedUi:true,staffBrowserAdvancedWhileBuyerDisconnected:true,liveMilliseconds,scopedOwners:true,wrongDesk:true,
    crossTenant:true,cursorReplayAndReset:true,noNavigationRefresh:true,duplicatesAndOutOfOrder:mode==='dapr',
    revokedClearedWithoutProjection:true,exactReceiptRetry:true,revision:2,recovery,
    buyerWidth:390,staffWidth:1365,freshCursorMode:resumed.mode};
}
async function appointmentRun(f){
  const patient=await page(f,f.users[0],'/','Open appointment availability',390);
  const desk=await page(f,f.users[1],'/views/scheduling','Open clinic scheduling',1365);
  const tenant=await page(f,f.users[2],'/','Open appointment availability',1365);
  const choice=patient.p.getByRole('button',{name:'Inspect Monday morning',exact:true});
  await choice.getByText('Yes',{exact:true}).waitFor();
  await keypress(choice,patient.p);
  await keypress(desk.p.getByRole('button',{name:'Inspect Monday morning',exact:true}),desk.p);
  const begin=Date.now();
  await keypress(desk.p.getByRole('button',{name:'Close intake',exact:true}),desk.p);
  await desk.p.getByRole('status',{name:'Session closed to new requests'}).waitFor();
  await choice.getByText('No',{exact:true}).waitFor();
  assert(await patient.p.getByRole('button',{name:'Send visit request',exact:true}).isDisabled());
  await tenant.p.getByRole('button',{name:'Inspect Different clinic',exact:true}).getByText('Yes',{exact:true}).waitFor();
  await screen(patient.p,'clinic-patient-live-390.png');await screen(desk.p,'clinic-scheduler-1365.png');
  const duration=Date.now()-begin;
  await clean(patient,desk,tenant);
  return {staffChangedAvailability:true,patientSawWithoutRefresh:true,closedSlotBlocksRequest:true,sameIdDifferentTenantUnchanged:true,duration};
}
try{
  evidence.browser.chromium=browser.version();evidence.profile=mode;
  await startDapr();
  const raceOnly=process.env.PAC_REALTIME_STOCK_RACE_ONLY==='1';
  const shop=compile('shop');
  if(!raceOnly){
    const app=compile('appointment');await init(shop);await init(app);
    assert.deepEqual(evidence.contracts.shop.compiled,evidence.contracts.appointment.compiled);
    evidence.compiledImplementationsIdentical=true;
    await host(shop);await host(app);
    evidence.browser.basket=await basketRun(shop);
    evidence.browser.shop=await shopRun(shop);
    evidence.browser.checkout=await checkoutRun(shop);
    if(mode==='dapr')evidence.checkoutDispatch=await automaticCheckoutRun(shop);
    evidence.browser.appointment=await appointmentRun(app);
    if(mode==='dapr')await Promise.all([shop.child,app.child].map(stop));
  } else assert.equal(mode,'dapr','stock-race-only requires Dapr');
  if(mode==='dapr'){
    const race={...shop,workerBindings:undefined,store:join(work,'stock-race.sqlite'),revocations:join(work,'stock-race.revoked.json')};
    await init(race);await host(race);
    const peerPort=await port(),peer={...race,kind:'stock-race-peer',port:peerPort,base:'http://127.0.0.1:'+peerPort};
    try{
      await host(peer);
      evidence.lastSkuRace=await verifyLastSkuRace({f:race,peer,post,stop,host});
      capture('checkout-stock-race-qualification.json',evidence.lastSkuRace);
    }
    finally{await Promise.all([race.child,peer.child].map(stop));}
  }
  if(!raceOnly)capture(mode+'-qualification.json',evidence);
  console.log(JSON.stringify(evidence,null,2));
}catch(error){
  if(dapr)console.error(dapr.readLog());
  console.error('Failed work directory:',work);
  throw error;
}finally{
  for(const cb of callbacks)cb();
  await browser.close();
  await Promise.all([...children].map(stop));
}
