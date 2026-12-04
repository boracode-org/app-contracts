import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {builtCreate,setupCreate,launchCreate,actor} from './create-fixture-helpers.mjs';
import {read,sha} from './view-fixture-helpers.mjs';

const kinds={
  catalog:{command:'create_stock_order',query:'my_created_order',existingQuery:'buyer_catalog',title:'Gear up for the trail.',
    inspect:'Summit Field Jacket',login:'Open trail catalog',action:'Create order request',success:'Order request created',
    target:'Your saved order',kind:'catalog',alias:'item',id:'h',entity:'purchase_order'},
  crm:{command:'create_account_contact',query:'my_created_contact',existingQuery:'accounts_for_contacts',title:'Keep every relationship in view.',
    inspect:'Aster Energy',login:'Open accounts',action:'Save contact',success:'Contact saved',
    target:'Saved contact',kind:'crm',alias:'account',id:'shared',entity:'contact'}
};
const body=(kind,{id=kinds[kind].id,revision=0,key='create_first',quantity=2,name='Riley Sample'}={})=>({
  records:{[kinds[kind].alias]:{id,revision}},key,input:kind==='catalog'?{quantity}:{name,note:'Implementation lead'}
});
const path=s=>'/commands/'+s.command;
const value=r=>JSON.parse(r.bytes);
const fail=code=>({ok:false,code});
const blob=s=>Buffer.from(s,'utf16le').swap16();
const decode=s=>Buffer.from(s).swap16().toString('utf16le');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function state(host,kind) {
  const db=new DatabaseSync(host.store,{readOnly:true});
  try{
    const entity=kinds[kind].entity;
    const order=kind==='catalog';
    const rows=db.prepare('SELECT id, '+(order?'buyer_id AS owner,item_id AS related,store AS tenant,units':'owner,account_id AS related,workspace AS tenant')+
      ', "_pac_revision" AS revision FROM pac_q_data_'+entity).all().map(row=>({
      ...row,id:decode(row.id),owner:decode(row.owner),related:decode(row.related),tenant:decode(row.tenant)
    }));
    const changes=order?db.prepare('SELECT on_hand,"_pac_revision" AS revision FROM pac_q_data_product WHERE store=? AND sku=?')
      .get(blob('north'),blob('h')):db.prepare('SELECT "_pac_revision" AS revision FROM pac_q_data_account WHERE workspace=? AND id=?')
      .get(blob('alpha'),blob('shared'));
    return {rows,changes:{...changes},receipts:db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n};
  }finally{db.close();}
}
async function post(host,route,data,token=host.token){
  const res=await fetch(host.base+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});
  return {status:res.status,bytes:await res.text()};
}
function verifySaved(s,actual,c){
  assert.equal(actual.ok,true);
  assert.match(actual.records.created.id,uuid);
  assert.equal(actual.records.created.revision,0);
  assert.equal(actual.records[s.alias].revision,s.kind==='catalog'?1:0);
  assert.equal(actual.records[s.alias].id,s.id);
  assert.equal(actual.records.created.id,c.rows[0].id);
  assert.deepEqual(c.rows[0],{id:c.rows[0].id,owner:actor[s.kind].id,related:s.id,tenant:actor[s.kind].tenant,revision:0,
    ...(s.kind==='catalog'?{units:2}:{})});
  assert.equal(c.receipts,1);
}

test('generic appgen compiles two create contracts and associated generated view/readback schemas',()=>{
  const out=['catalog','crm'].map(kind=>builtCreate(kind).output);
  assert(readFileSync(join(out[0],'pac-view.js')).equals(readFileSync(join(out[1],'pac-view.js'))));
  for(const [index,kind] of ['catalog','crm'].entries()){
    const s=kinds[kind], root=out[index];
    const bundle=read(join(root,'artifact-manifest.json'));
    const api=read(join(root,'openapi.json')).paths[path(s)].post;
    const command=read(join(root,'command-plan.json')).commands[0];
    const view=read(join(root,'pac.view.json'));
    assert.equal(bundle.commandProfile.sha256,sha(readFileSync(join(root,'command-plan.json'))));
    assert.equal(bundle.viewProfile.commandPlanSha256,bundle.commandProfile.sha256);
    assert.equal(command.creation,true);
    assert.equal(command.records.length,1);
    assert.equal(api['x-pac-create'].entity,s.entity);
    assert.deepEqual(api.requestBody.content['application/json'].schema.required,['records','key','input']);
    assert(api.responses[200].content['application/json'].schema.properties.records.required.includes('created'));
    assert.equal(view.action.followup.route,'/queries/'+s.query);
    assert.equal(view.action.records.length,1);
  }
});
test('compile fails closed for forged host fields, direct relation IDs, mutable authority and unreviewed creation scope',()=>{
  const command=s=>s.command.commands.create_stock_order;
  const authorize=s=>s.release.commandEffects.create_stock_order;
  for(const [expected,change] of [
    ['import hash mismatch',s=>{s.stale=true}],
    ['never identity',s=>{command(s).create.fields.buyer_id={value:'another'};}],
    ['never identity',s=>{command(s).create.fields.id={value:'stolen-id'};}],
    ['never identity',s=>{command(s).create.fields.store={value:'south'};}],
    ['relation requires scoped primary ID',s=>{command(s).create.fields.item_id={value:'h'};}],
    ['relation requires scoped primary ID',s=>{command(s).create.fields.item_id={arg:'quantity'};}],
    ['invalid host-authorized owner',s=>{command(s).create.owner='store';}],
    ['creator read policy must be scoped to the host owner',s=>{s.typed.entities.purchase_order.access.buyer.where=[];}],
    ['not writable',s=>{command(s).set.item.sku={op:'assign',rhs:{value:'h'}};}],
    ['authorization attributes need fixed literals',s=>{
      s.typed.entities.purchase_order.access.buyer.where.push({field:'status',value:'reserved'});
      command(s).input.status={type:'text',maxLength:24};command(s).create.fields.status={arg:'status'};
    }],
    ['Create entity command release authority mismatch',s=>{authorize(s).create.owner='store';}],
    ['Create entity command release authority mismatch',s=>{authorize(s).records.item.fields.push('price');}],
    ['Create entity command release authority mismatch',s=>{authorize(s).links[0].key='name';}],
    ['create result readback requires',s=>{s.view.action.followup.query='buyer_catalog';}]
  ]){
    const fx=setupCreate('catalog',change),result=fx.build();
    assert.notEqual(result.status,0,expected);
    assert(result.stderr.includes(expected),result.stderr);
    assert.equal(existsSync(fx.output),false);
  }
});
test('live order creation binds ownership and relation, starts empty, rejects forged owner, and replays exact ID after restart',async()=>{
  const kind='catalog',s=kinds[kind],fx=builtCreate(kind);
  let host=await launchCreate(kind,fx),saved;
  const input=body(kind);
  const initial={rows:[],changes:{on_hand:3,revision:0},receipts:0};
  try{
    assert.deepEqual(state(host,kind),initial);
    assert.deepEqual(value(await post(host,'/queries/'+s.query,{})).items,[]);
    for(const attempt of [
      {...input,owner:'other'},
      {...input,input:{...input.input,buyer_id:'other'}},
      {...input,input:{...input.input,item_id:'a'}},
      {...input,records:{item:{id:'h',revision:0,tenant:'south'}}},
      {...input,input:{quantity:1.5}}
    ])assert.deepEqual(value(await post(host,path(s),attempt)),fail('COMMAND_INPUT'));
    assert.deepEqual(value(await post(host,path(s),body(kind,{id:'draft'}))),fail('COMMAND_DENIED'));
    assert.equal((await post(host,path(s),input,'0'.repeat(48))).status,401);
    assert.deepEqual(state(host,kind),initial);
    assert.deepEqual(value(await post(host,path(s)+'/revision',{records:{item:{id:'h'}}})),{ok:true,records:{item:{id:'h',revision:0}}});
    saved=await post(host,path(s),input);
    assert.equal(saved.status,200,saved.bytes);
    verifySaved(s,value(saved),state(host,kind));
    assert.deepEqual(state(host,kind).changes,{on_hand:1,revision:1});
  }finally{await host.close();}
  host=await launchCreate(kind,fx,{store:host.store,token:host.token});
  try{
    assert.deepEqual(await post(host,path(s),input),saved);
    assert.deepEqual(value(await post(host,path(s),body(kind,{quantity:1}))),fail('COMMAND_KEY_REUSED'));
    const id=value(saved).records.created.id;
    const scoped=value(await post(host,'/queries/'+s.query,{filters:[{field:'id',op:'eq',value:id}]}));
    assert.deepEqual(scoped.items,[{id,quantity:2,status:'reserved'}]);
    verifySaved(s,value(saved),state(host,kind));
    const denied=await launchCreate(kind,fx,{store:host.store,actor:{...actor.catalog,tenant:'south'}});
    try{
      assert.deepEqual(value(await post(denied,path(s),input)),fail('COMMAND_DENIED'));
      assert.deepEqual(value(await post(denied,'/queries/'+s.query,{filters:[{field:'id',op:'eq',value:id}]})).items,[]);
    }finally{await denied.close();}
  }finally{await host.close();}
});
test('same contract-produced CRM path creates a scoped linked contact without modifying the existing account',async()=>{
  const kind='crm',s=kinds[kind],fx=builtCreate(kind);
  let host=await launchCreate(kind,fx),saved;
  const input=body(kind);
  try{
    assert.deepEqual(state(host,kind),{rows:[],changes:{revision:0},receipts:0});
    assert.deepEqual(value(await post(host,path(s),body(kind,{id:'second'}))),fail('COMMAND_DENIED'));
    assert.deepEqual(value(await post(host,path(s),body(kind,{name:'  '}))),fail('COMMAND_CONSTRAINT'));
    saved=await post(host,path(s),input);
    assert.equal(saved.status,200,saved.bytes);
    verifySaved(s,value(saved),state(host,kind));
    assert.deepEqual(state(host,kind).changes,{revision:0});
    assert.deepEqual(value(await post(host,path(s),body(kind,{id:'third'}))),fail('COMMAND_KEY_REUSED'));
  }finally{await host.close();}
  host=await launchCreate(kind,fx,{store:host.store,token:host.token});
  try{
    assert.deepEqual(await post(host,path(s),input),saved);
    const id=value(saved).records.created.id;
    assert.deepEqual(value(await post(host,'/queries/'+s.query,{filters:[{field:'id',op:'eq',value:id}]})).items,
      [{id,name:'Riley Sample',note:'Implementation lead',status:'new'}]);
    const trust=new DatabaseSync(host.store);
    try{trust.prepare('UPDATE pac_q_data_contact SET owner=? WHERE id=?').run(blob('ben'),blob(id));}
    finally{trust.close();}
    assert.deepEqual(value(await post(host,path(s),input)),fail('COMMAND_DENIED'));
    assert.equal(state(host,kind).receipts,1);
  }finally{await host.close();}
});
test('racing buyers with same or competing keys never create duplicate orders or oversell',async()=>{
  const kind='catalog',s=kinds[kind];
  for(const mode of ['replay','race']){
    const fx=builtCreate(kind),one=await launchCreate(kind,fx),two=await launchCreate(kind,fx,{
      store:one.store,...(mode==='replay'?{token:one.token}:{actor:{...actor.catalog,id:'competing_buyer'}})
    });
    try{
      const [a,b]=await Promise.all([post(one,path(s),body(kind)),post(two,path(s),body(kind,{key:mode==='race'?'competing_order':'create_first'}))]);
      if(mode==='replay'){assert.equal(a.status,200);assert.deepEqual(a,b);}
      else{
        assert.deepEqual([a.status,b.status].sort(),[200,409]);
        assert.deepEqual(value(a.status===409?a:b),fail('COMMAND_STALE'));
        const rejected=await post(two,path(s),body(kind,{revision:1,key:'after_refresh'}));
        assert.equal(rejected.status,422);
        assert.deepEqual(value(rejected),fail('RULE_INSUFFICIENT_STOCK'));
      }
      const settled=state(one,kind);
      assert.equal(settled.rows.length,1);
      assert.equal(settled.receipts,1);
      assert.deepEqual(settled.changes,{on_hand:1,revision:1});
    }finally{await Promise.all([one.close(),two.close()]);}
  }
});
test('a late durable-ledger write fault rolls back both generated order row and stock decrement',async()=>{
  const kind='catalog',s=kinds[kind],fx=builtCreate(kind),host=await launchCreate(kind,fx);
  const fault=new DatabaseSync(host.store);
  try{
    fault.exec("CREATE TRIGGER creation_fault BEFORE INSERT ON pac_q_command_receipts "+
      "BEGIN SELECT CASE WHEN (SELECT count(*) FROM pac_q_data_purchase_order)=1 AND "+
      "(SELECT sum(_pac_revision) FROM pac_q_data_product)=1 "+
      "THEN RAISE(ABORT,'detected row insert and stock update before receipt failure') "+
      "ELSE RAISE(ABORT,'unexpected late failure position') END; END");
  }finally{fault.close();}
  try{
    const runtime=await import(pathToFileURL(join(fx.output,'command-sqlite.mjs')));
    const engine=runtime.createSQLiteCommandEngine(read(join(fx.output,'query-plan.json')),read(join(fx.output,'command-plan.json')),host.store);
    try{assert.throws(()=>engine.run(actor.catalog,s.command,body(kind)),/detected row insert and stock update before receipt failure/);}
    finally{engine.close();}
    const http=await post(host,path(s),body(kind));
    assert.equal(http.status,503);
    assert.deepEqual(state(host,kind),{rows:[],changes:{on_hand:3,revision:0},receipts:0});
  }finally{await host.close();}
});

test('a writer killed after the create commit but before any acknowledgement leaves exactly one stable generated ID',async()=>{
  const kind='catalog',s=kinds[kind],fx=builtCreate(kind);
  let host=await launchCreate(kind,fx);
  const url=pathToFileURL(join(fx.output,'command-sqlite.mjs')).href;
  const args=[read(join(fx.output,'query-plan.json')),read(join(fx.output,'command-plan.json')),host.store].map(x=>JSON.stringify(x)).join(',');
  const code=[
    'import {createSQLiteCommandEngine as engine} from '+JSON.stringify(url)+';',
    'const res=engine('+args+').run('+[actor.catalog,s.command,body(kind)].map(x=>JSON.stringify(x)).join(',')+');',
    "if(!res.ok)process.exit(2);process.kill(process.pid,'SIGKILL');"
  ].join('\n');
  const crashed=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',timeout:9000});
  try{
    assert.equal(crashed.signal,'SIGKILL',crashed.stderr);
    assert.equal(crashed.stdout,'');
    const data=state(host,kind);
    assert.equal(data.rows.length,1);
    assert.equal(data.receipts,1);
    assert.deepEqual(data.changes,{on_hand:1,revision:1});
    const id=data.rows[0].id,store=host.store,token=host.token;
    await host.close();
    host=await launchCreate(kind,fx,{store,token});
    const replay=await post(host,path(s),body(kind));
    verifySaved(s,value(replay),state(host,kind));
    assert.equal(value(replay).records.created.id,id);
    const same=await post(host,path(s),body(kind));
    assert.deepEqual(replay,same);
  }finally{await host.close();}
});

const browserEnabled=!!process.env.PAC_CHROME;
test('generated browser view creates a real new order/contact and reads it back on desktop and phone', {skip:!browserEnabled},async t=>{
  const {PAC_CHROME,PAC_PLAYWRIGHT,PAC_CREATE_SCREENS}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  const browser=await chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15000,args:['--disable-gpu','--disable-background-networking']});
  try{
    for(const kind of ['catalog','crm'])for(const viewport of [{width:1365,height:930},{width:390,height:844}]){
      const s=kinds[kind],host=await launchCreate(kind);
      const context=await browser.newContext({viewport,reducedMotion:'reduce'});
      try{
        const outside=[],errs=[],attempts=[],readbacks=[];
        await context.route('**/*',r=>{
          if(r.request().url().startsWith(host.base+'/'))return r.continue();
          outside.push(r.request().url());return r.abort();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(9000);
        page.on('pageerror',e=>errs.push(e.message));
        const loss=kind==='catalog'&&viewport.width>500;
        await page.route('**'+path(s),async r=>{
          attempts.push(r.request().postDataJSON());
          if(loss&&attempts.length===1){
            const accepted=await r.fetch();assert.equal(accepted.status(),200);
            return r.abort();
          }
          await r.continue();
        });
        await page.route('**/queries/'+s.query,async r=>{readbacks.push(r.request().postDataJSON());await r.continue();});
        await page.goto(host.base);
        await page.getByRole('heading',{name:s.title,exact:true}).waitFor();
        await page.getByLabel('Workspace access key').fill(host.token);
        await page.getByRole('button',{name:s.login,exact:true}).click();
        assert.equal(state(host,kind).rows.length,0);
        assert.equal(state(host,kind).receipts,0);
        const selection=page.getByRole('button',{name:'Inspect '+s.inspect});
        await selection.focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.activeElement.id==='detail-heading');
        if(kind==='catalog')await page.getByLabel('Quantity',{exact:true}).fill('2');
        else{
          await page.getByLabel('Contact name',{exact:true}).fill('Riley Sample');
          await page.getByLabel('Relationship note',{exact:true}).fill('Implementation lead');
        }
        const submit=page.getByRole('button',{name:s.action,exact:true});
        await submit.focus();
        await page.keyboard.press('Enter');
        if(loss){
          const retry=page.getByRole('button',{name:'Retry same request'});
          await retry.waitFor();
          assert.equal(state(host,kind).rows.length,1);
          assert.equal(state(host,kind).receipts,1);
          await retry.focus();
          await page.keyboard.press('Enter');
        }
        const receipt=page.getByRole('status',{name:s.success});
        await receipt.waitFor();
        const actual=state(host,kind);
        assert.equal(actual.rows.length,1);
        assert.equal(actual.rows[0].owner,actor[kind].id);
        assert.equal(actual.rows[0].related,s.id);
        assert.equal(actual.receipts,1);
        const generated=actual.rows[0].id;
        assert.match(generated,uuid);
        await receipt.getByRole('heading',{name:s.target,exact:true}).waitFor();
        await receipt.getByText(kind==='catalog'?'Reserved':'Riley Sample',{exact:true}).waitFor();
        const visibleReceipt=await receipt.textContent();
        if(kind==='catalog')assert.match(visibleReceipt,new RegExp(generated));
        else assert(!visibleReceipt.includes(generated),'no undeclared technical identifiers');
        assert(!visibleReceipt.includes('revision'),'no storage details in the visible receipt');
        assert.equal(readbacks[0].filters[0].value,generated);
        assert.equal(attempts.length,loss?2:1);
        if(loss)assert.deepEqual(attempts[0],attempts[1]);
        assert(!Object.hasOwn(attempts[0].input,'owner')&&!Object.hasOwn(attempts[0].input,'tenant'));
        assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('receipt')),true);
        await page.waitForFunction(()=>!document.querySelector('section.collection').ariaBusy||document.querySelector('section.collection').ariaBusy==='false');
        const width=await page.evaluate(()=>document.documentElement.scrollWidth);
        assert.equal(width,viewport.width);
        assert.deepEqual(outside,[]);assert.deepEqual(errs,[]);
        if(kind==='catalog'){
          assert.deepEqual(actual.changes,{on_hand:1,revision:1});
          await selection.getByText('1',{exact:true}).waitFor();
        }else assert.deepEqual(actual.changes,{revision:0});
        if(PAC_CREATE_SCREENS)await page.screenshot({path:join(PAC_CREATE_SCREENS,kind+'-'+viewport.width+'-created.png'),
          fullPage:viewport.width>500,animations:'disabled'});
        t.diagnostic(JSON.stringify({browser:browser.version(),kind,width,keyboard:true,noPreseed:true,createdRows:1,
          exactLostAckRetry:loss,generatedIdReadBack:true,stockRemaining:actual.changes.on_hand,nonLoopbackRequests:0}));
      }finally{await context.close();await host.close();}
    }
  }finally{await browser.close();}
});
