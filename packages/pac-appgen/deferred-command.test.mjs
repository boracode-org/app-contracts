import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {deferredModel} from './deferred-formal.mjs';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {launchCreate,builtCreate} from './create-fixture-helpers.mjs';
import {builtDeferred,cases,setupDeferred} from './deferred-fixture-helpers.mjs';
import {read,sha} from './view-fixture-helpers.mjs';

const path=c=>'/commands/'+c.command;
const fail=code=>({ok:false,code});
const blob=s=>Buffer.from(s,'utf16le').swap16();
const text=b=>Buffer.from(b).swap16().toString('utf16le');
const pending={limit:5};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const worker=(kind,fixture,buyer,actor=cases[kind].actor,token)=>
  launchCreate(kind,fixture,{actor,store:buyer.store,token});
async function post(host,route,data,token=host.token){
  const res=await fetch(host.base+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});
  const bytes=await res.text();
  return {status:res.status,bytes,value:JSON.parse(bytes)};
}
function storage(host,kind) {
  const c=cases[kind],db=new DatabaseSync(host.store,{readOnly:true});
  try{
    const records=db.prepare('SELECT id,status,_pac_revision AS revision FROM pac_q_data_'+c.entity).all().map(row=>
      ({id:text(row.id),status:text(row.status),revision:row.revision}));
    const jobs=db.prepare('SELECT id,target,outcome,response FROM pac_q_decisions').all().map(row=>
      ({id:row.id,target:text(row.target),outcome:row.outcome,response:row.response}));
    const receipts=db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n;
    const stock=kind==='catalog'?db.prepare('SELECT on_hand AS units,_pac_revision AS revision FROM pac_q_data_product WHERE store=? AND sku=?')
      .get(blob('north'),blob('h')):null;
    return {records,jobs,receipts,stock:stock?{...stock}:null};
  }finally{db.close();}
}
async function created(host,c){
  const response=await post(host,path(c),c.input);
  assert.equal(response.status,202,response.bytes);
  assert.equal(response.value.job.status,'pending');
  assert.match(response.value.job.id,uuid);
  assert.match(response.value.records.created.id,uuid);
  assert.notEqual(response.value.job.id,response.value.records.created.id);
  assert.equal(response.value.records.created.record.status,c.pending);
  return response;
}
const query=(host,c,id)=>post(host,c.route,{filters:[{field:'id',op:'eq',value:id}]});

test('composed eShop and CRM contracts generate the scoped 202, pending and resolve API without touching renderer bytes',()=>{
  const generated=[];
  for(const kind of ['catalog','crm']){
    const c=cases[kind],{output}=builtDeferred(kind),before=builtCreate(kind).output;
    const a=read(join(output,'openapi.json')).paths, m=read(join(output,'artifact-manifest.json'));
    const cmd=read(join(output,'command-plan.json')).commands[0];
    const policy=read(join(output,'policy-receipt.json')).commandEffects[c.command];
    assert(readFileSync(join(output,'pac-view.js')).equals(readFileSync(join(before,'pac-view.js'))));
    generated.push(output);
    assert.equal(m.commandProfile.sha256,sha(readFileSync(join(output,'command-plan.json'))));
    assert.equal(m.viewProfile.commandPlanSha256,m.commandProfile.sha256);
    assert.deepEqual(policy.defer.roles,[c.actor.role]);
    assert.deepEqual(policy.defer.decisions,{[c.decision]:c.settled,[c.deny]:c.opposite});
    assert.equal(cmd.defer.pending,c.pending);
    assert.equal(a[path(c)].post.responses[200],undefined);
    assert.equal(a[path(c)].post.responses[202].content['application/json'].schema.properties.job.properties.status.const,'pending');
    assert.deepEqual(a[path(c)+'/pending'].post['x-pac-roles'],[c.actor.role]);
    assert.deepEqual(a[path(c)+'/resolve'].post.requestBody.content['application/json'].schema.required,['id','decision']);
  }
  assert(readFileSync(join(generated[0],'command-sqlite.mjs')).equals(readFileSync(join(generated[1],'command-sqlite.mjs'))));
});

test('invalid transition, inherited creator privilege, mutable policy and stale authority fail closed',()=>{
  const cmd=s=>s.command.commands[cases.catalog.command];
  const rules=s=>s.release.commandEffects[cases.catalog.command].defer;
  for(const [expected,change] of [
    ['initial state must be',s=>{cmd(s).create.fields.status.value='already_confirmed';}],
    ['state must be a typed text field',s=>{cmd(s).defer.field='units';}],
    ['distinct typed states',s=>{cmd(s).defer.decisions.decline=cmd(s).defer.pending;}],
    ['distinct typed states',s=>{cmd(s).defer.decisions.decline=cmd(s).defer.decisions.confirm;}],
    ['decision principals must be separate',s=>{cmd(s).defer.roles=['buyer'];}],
    ['decision principals must be separate',s=>{s.typed.entities.purchase_order.access.payment_service.read=['id'];}],
    ['state cannot supply row authorization',s=>{s.typed.entities.purchase_order.access.payment_service.where.push({field:'status',value:'awaiting_decision'});}],
    ['Create entity command release authority mismatch',s=>{rules(s).decisions.confirm='approved';}],
    ['Create entity command release authority mismatch',s=>{rules(s).reverse.field='price';}],
    ['inverse requires a positive typed integer decrement',s=>{cmd(s).input.quantity.min=0;}],
    ['inverse requires a positive typed integer decrement',s=>{cmd(s).set.item.on_hand.op='assign';}],
    ['inverse requires readable related row',s=>{s.typed.entities.product.access.payment_service.read=['sku'];}],
    ['lifecycle state only writable by decision',s=>{
      s.command.commands.bypass={entity:'purchase_order',roles:['buyer'],scope:{kind:'owner',field:'buyer_id'},
        input:{},before:[],after:[],set:{status:{op:'assign',rhs:{value:'confirmed'}}},returns:['status']};
    }]
  ]){
    const f=setupDeferred('catalog',change),r=f.build();
    assert.notEqual(r.status,0,expected);
    assert(r.stderr.includes(expected),r.stderr);
    assert.equal(existsSync(f.output),false);
  }
});

for(const kind of ['catalog','crm'])test(kind+' creates pending real row, restricts scoped worker, resolves and replays after restart',async()=>{
  const c=cases[kind],f=builtDeferred(kind);
  let buyer=await launchCreate(kind,f),service,accepted,job,target,resolved;
  try{
    assert.deepEqual(storage(buyer,kind).records,[]);
    assert.deepEqual(storage(buyer,kind).jobs,[]);
    accepted=await created(buyer,c);
    job=accepted.value.job.id;target=accepted.value.records.created.id;
    assert.deepEqual(storage(buyer,kind).jobs,[{id:job,target,outcome:null,response:null}]);
    assert.equal((await query(buyer,c,target)).value.items[0].status,c.pending);
    assert.equal((await post(buyer,path(c)+'/pending',pending)).status,403);
    assert.equal((await post(buyer,path(c)+'/resolve',{id:job,decision:c.decision})).status,403);
    if(kind==='catalog')assert.deepEqual(storage(buyer,kind).stock,{units:1,revision:1});
  }finally{await buyer.close();}
  buyer=await launchCreate(kind,f,{store:buyer.store,token:buyer.token});
  service=await worker(kind,f,buyer);
  try{
    assert.deepEqual(await post(buyer,path(c),c.input),accepted);
    assert.deepEqual((await post(service,path(c)+'/pending',pending)).value,{ok:true,items:[{id:job,target}]});
    assert.equal((await post(service,path(c)+'/pending',{limit:26})).status,400);
    assert.equal((await post(service,path(c)+'/pending',pending,'0'.repeat(48))).status,401);
    assert.equal((await post(service,path(c)+'/resolve',{id:target,decision:c.decision})).status,403);
    assert.equal((await post(service,path(c)+'/resolve',{id:job,decision:'bogus'})).status,400);
    assert.equal((await post(service,path(c)+'/resolve',{id:job,decision:c.decision,target:'forged'})).status,400);
    for(const actor of [{...c.actor,tenant:c.otherTenant},{...c.actor,id:'other_desk'}]){
      const prohibited=await worker(kind,f,buyer,actor);
      try{
        assert.equal((await post(prohibited,path(c)+'/resolve',{id:job,decision:c.decision})).status,403);
        assert.deepEqual((await post(prohibited,path(c)+'/pending',pending)).value,{ok:true,items:[]});
      }finally{await prohibited.close();}
    }
    resolved=await post(service,path(c)+'/resolve',{id:job,decision:c.decision});
    assert.equal(resolved.status,200,resolved.bytes);
    assert.deepEqual(resolved.value,{ok:true,id:job,target,decision:c.decision,state:c.settled,revision:1});
    assert.equal((await query(buyer,c,target)).value.items[0].status,c.settled);
    assert.deepEqual((await post(service,path(c)+'/pending',pending)).value,{ok:true,items:[]});
  }finally{await service.close();await buyer.close();}
  service=await worker(kind,f,buyer);
  try{
    assert.deepEqual(await post(service,path(c)+'/resolve',{id:job,decision:c.decision}),resolved);
    const conflict=await post(service,path(c)+'/resolve',{id:job,decision:c.deny});
    assert.equal(conflict.status,409);
    assert.deepEqual(conflict.value,fail('COMMAND_KEY_REUSED'));
    assert.deepEqual(storage(service,kind).records,[{id:target,status:c.settled,revision:1}]);
    assert.equal(storage(service,kind).receipts,1);
  }finally{await service.close();}
});

test('competing decision processes cannot overwrite terminal outcomes or duplicate the committed revision',async()=>{
  for(const same of [false,true]){
    const kind='catalog',c=cases[kind],f=builtDeferred(kind),buyer=await launchCreate(kind,f);
    const a=await worker(kind,f,buyer),b=await worker(kind,f,buyer);
    try{
      const order=await created(buyer,c),job=order.value.job.id;
      const args={id:job,decision:c.decision}, other={id:job,decision:same?c.decision:c.deny};
      const [x,y]=await Promise.all([post(a,path(c)+'/resolve',args),post(b,path(c)+'/resolve',other)]);
      if(same){assert.equal(x.status,200);assert.deepEqual(x,y);}
      else assert.deepEqual([x.status,y.status].sort(),[200,409]);
      const saved=storage(buyer,kind),winner=x.status===200?x:y;
      assert.equal(saved.records[0].revision,1);
      assert.equal(saved.records[0].status,winner.value.state);
      assert.equal(saved.jobs[0].response,winner.bytes);
      assert.equal(saved.receipts,1);
    }finally{await Promise.all([a.close(),b.close(),buyer.close()]);}
  }
});

test('outbox and decision receipt failures cannot leave inventory/row/ledger or row/decision partially committed',async()=>{
  const kind='catalog',c=cases[kind],f=builtDeferred(kind),buyer=await launchCreate(kind,f),service=await worker(kind,f,buyer);
  const fault=new DatabaseSync(buyer.store);
  try{
    const initial=storage(buyer,kind);
    fault.exec("CREATE TRIGGER fail_enqueue BEFORE INSERT ON pac_q_decisions BEGIN SELECT RAISE(ABORT,'enqueue failure'); END");
    assert.equal((await post(buyer,path(c),c.input)).status,503);
    assert.deepEqual(storage(buyer,kind),initial);
    const f2=builtDeferred(kind),other=await launchCreate(kind,f2),w=await worker(kind,f2,other),db2=new DatabaseSync(other.store);
    try{
      const order=await created(other,c),before=storage(other,kind);
      db2.exec("CREATE TRIGGER fail_resolve BEFORE UPDATE ON pac_q_decisions BEGIN SELECT CASE WHEN "+
        "(SELECT count(*) FROM pac_q_data_purchase_order WHERE _pac_revision=1)=1 AND "+
        "(SELECT count(*) FROM pac_q_data_product WHERE _pac_revision=2 AND on_hand=3)=1 "+
        "THEN RAISE(ABORT,'observed decision and compensation before receipt failure') "+
        "ELSE RAISE(ABORT,'unexpected resolution transaction phase') END; END");
      const runtime=await import(pathToFileURL(join(f2.output,'command-sqlite.mjs')));
      const engine=runtime.createSQLiteCommandEngine(read(join(f2.output,'query-plan.json')),read(join(f2.output,'command-plan.json')),other.store);
      try{assert.throws(()=>engine.resolve(c.actor,c.command,{id:order.value.job.id,decision:c.deny}),
        /observed decision and compensation before receipt failure/);}
      finally{engine.close();}
      assert.equal((await post(w,path(c)+'/resolve',{id:order.value.job.id,decision:c.deny})).status,503);
      assert.deepEqual(storage(other,kind),before);
      assert.equal((await post(w,path(c)+'/pending',pending)).value.items.length,1);
    }finally{db2.close();await w.close();await other.close();}
  }finally{fault.close();await service.close();await buyer.close();}
});

test('job constructed from the wrong record state is not applied, and crash after resolution commit replays exact bytes',async()=>{
  const kind='crm',c=cases[kind],f=builtDeferred(kind),buyer=await launchCreate(kind,f),s=await worker(kind,f,buyer);
  try{
    const order=await created(buyer,c),id=order.value.job.id,target=order.value.records.created.id;
    const direct=new DatabaseSync(buyer.store),change=direct.prepare('UPDATE pac_q_data_contact SET status=? WHERE id=?');
    try{
      // A planted impossible prestate, not an available user operation.
      change.run(blob(c.opposite),blob(target));
      assert.deepEqual((await post(s,path(c)+'/pending',pending)).value,{ok:true,items:[]});
      assert.equal((await post(s,path(c)+'/resolve',{id,decision:c.decision})).status,409);
      assert.equal(storage(buyer,kind).jobs[0].outcome,null);
      change.run(blob(c.pending),blob(target));
    }finally{direct.close();}
    const module=pathToFileURL(join(f.output,'command-sqlite.mjs')).href;
    const plan=JSON.stringify(read(join(f.output,'query-plan.json'))),commands=JSON.stringify(read(join(f.output,'command-plan.json')));
    await s.close();
    const crash=spawnSync(process.execPath,['--input-type=module','-e',
      `import {createSQLiteCommandEngine} from ${JSON.stringify(module)};const e=createSQLiteCommandEngine(${plan},${commands},${JSON.stringify(buyer.store)});const result=e.resolve(${JSON.stringify(c.actor)},${JSON.stringify(c.command)},${JSON.stringify({id,decision:c.decision})});if(!result.ok)process.exit(23);process.kill(process.pid,'SIGKILL');`
    ],{encoding:'utf8',timeout:8000});
    assert.equal(crash.signal,'SIGKILL',crash.stderr);
    assert.equal(crash.stdout,'');
    const resumed=await worker(kind,f,buyer);
    try{
      const result=await post(resumed,path(c)+'/resolve',{id,decision:c.decision});
      assert.equal(result.status,200,result.bytes);
      assert.equal(result.bytes,storage(buyer,kind).jobs[0].response);
      assert.equal(storage(buyer,kind).records[0].revision,1);
    }finally{await resumed.close();}
  }finally{await s.close();await buyer.close();}
});

test('decline returns exactly the original reservation once and only for a still-authorized related row',async()=>{
  const kind='catalog',c=cases[kind],f=builtDeferred(kind),buyer=await launchCreate(kind,f),s=await worker(kind,f,buyer);
  try{
    const order=await created(buyer,c),id=order.value.job.id,target=order.value.records.created.id;
    assert.deepEqual(storage(buyer,kind).stock,{units:1,revision:1});
    const attempt={id,decision:c.deny}, original=storage(buyer,kind);
    const db=new DatabaseSync(buyer.store);
    try{
      const visibility=db.prepare('UPDATE pac_q_data_product SET published=? WHERE store=? AND sku=?');
      visibility.run(0,blob('north'),blob('h'));
      assert.equal((await post(s,path(c)+'/resolve',attempt)).status,403);
      assert.deepEqual(storage(buyer,kind),original);
      visibility.run(1,blob('north'),blob('h'));
    }finally{db.close();}
    const declined=await post(s,path(c)+'/resolve',attempt);
    assert.equal(declined.status,200,declined.bytes);
    assert.equal(declined.value.state,c.opposite);
    assert.deepEqual(storage(buyer,kind).stock,{units:3,revision:2});
    assert.equal((await query(buyer,c,target)).value.items[0].status,c.opposite);
    assert.deepEqual(await post(s,path(c)+'/resolve',attempt),declined);
    assert.deepEqual(storage(buyer,kind).stock,{units:3,revision:2});
    assert.equal((await post(s,path(c)+'/resolve',{id,decision:c.decision})).status,409);
  }finally{await s.close();await buyer.close();}
});

test('browser accepts a real 202 and reads the later decision through the generated same-origin backend', {skip:!process.env.PAC_CHROME}, async t=>{
  const {PAC_CHROME,PAC_PLAYWRIGHT,PAC_DEFERRED_SCREENS}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  const browser=await chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15000,args:['--disable-gpu','--disable-background-networking']});
  try{
    for(const kind of ['catalog','crm'])for(const viewport of [{width:1365,height:930},{width:390,height:844}]){
      const c=cases[kind],f=builtDeferred(kind),buyer=await launchCreate(kind,f),s=await worker(kind,f,buyer);
      const context=await browser.newContext({viewport,reducedMotion:'reduce'});
      try{
        const excluded=[],errors=[];
        await context.route('**/*',route=>{
          if(route.request().url().startsWith(buyer.base+'/'))return route.continue();
          excluded.push(route.request().url());return route.abort();
        });
        const page=await context.newPage();page.setDefaultTimeout(9000);
        page.on('pageerror',error=>errors.push(error.message));
        await page.goto(buyer.base);
        await page.getByLabel('Workspace access key').fill(buyer.token);
        await page.getByRole('button',{name:c.login,exact:true}).click();
        assert.deepEqual(storage(buyer,kind).records,[]);
        await page.getByRole('button',{name:'Inspect '+c.inspect,exact:true}).focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.activeElement.id==='detail-heading');
        if(kind==='catalog')await page.getByLabel('Quantity',{exact:true}).fill('2');
        else{
          await page.getByLabel('Contact name',{exact:true}).fill('Riley Sample');
          await page.getByLabel('Relationship note',{exact:true}).fill('Implementation lead');
        }
        await page.getByRole('button',{name:c.submit,exact:true}).focus();
        const result=page.waitForResponse(r=>r.url()===buyer.base+path(c)&&r.request().method()==='POST');
        await page.keyboard.press('Enter');
        const accepted=await result;
        assert.equal(accepted.status(),202);
        const response=await accepted.json(), id=response.records.created.id;
        const receipt=page.getByRole('status',{name:c.title,exact:true});
        await receipt.getByRole('heading',{name:c.focus,exact:true}).waitFor();
        const displayed=kind==='catalog'?'Awaiting decision':'Awaiting review';
        await receipt.getByText(displayed,{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('receipt')),true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),viewport.width);
        if(PAC_DEFERRED_SCREENS)await page.screenshot({path:join(PAC_DEFERRED_SCREENS,kind+'-'+viewport.width+'-queued.png'),
          fullPage:viewport.width>500,animations:'disabled'});
        const decision=kind==='catalog'&&viewport.width<500?c.deny:c.decision;
        assert.equal((await post(s,path(c)+'/resolve',{id:response.job.id,decision})).status,200);
        const fromPage=await page.evaluate(async ({route,token,id})=>
          (await fetch(route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
            body:JSON.stringify({filters:[{field:'id',op:'eq',value:id}]})})).json(),
          {route:c.route,token:buyer.token,id});
        assert.equal(fromPage.items[0].status,decision===c.deny?c.opposite:c.settled);
        assert.equal(storage(buyer,kind).records[0].revision,1);
        assert.deepEqual(excluded,[]);assert.deepEqual(errors,[]);
        t.diagnostic(JSON.stringify({browser:browser.version(),kind,width:viewport.width,status:202,keyboard:true,
          shownPending:true,terminalSameOriginReadback:true,decision,nonLoopbackRequests:0}));
      }finally{await context.close();await s.close();await buyer.close();}
    }
  }finally{await browser.close();}
});

test('generated bounded TLC model accepts both domains and rejects planted partial enqueue and settlement', {skip:!process.env.TLA_TOOLS_JAR},t=>{
  const check=(cwd,name)=>spawnSync('java',['-Xmx256m','-cp',process.env.TLA_TOOLS_JAR,'tlc2.TLC','-workers','1','-nowarning',name+'.tla'],
    {cwd,encoding:'utf8',timeout:15000});
  for(const kind of ['catalog','crm']){
    const c=cases[kind],{output}=builtDeferred(kind),compiled=read(join(output,'command-plan.json')).commands.find(x=>x.name===c.command);
    const base=deferredModel(compiled),pass=check(output,base.name);
    assert.equal(pass.status,0,pass.stderr+pass.stdout);
    assert.match(pass.stdout,/Model checking completed. No error has been found/);
    t.diagnostic(kind+' '+pass.stdout.match(/([0-9]+) distinct states found/)?.[0]);
    if(kind!=='catalog')continue;
    for(const fault of ['enqueue','settle']){
      const folder=mkdtempSync(join(tmpdir(),'pac-deferred-mutant-')),bad=deferredModel(compiled,{fault});
      for(const [path,bytes] of Object.entries(bad.artifacts))writeFileSync(join(folder,path),bytes,{flag:'wx'});
      const result=check(folder,bad.name);
      assert.notEqual(result.status,0);
      assert.match(result.stdout,/Invariant RecordJobParity is violated/);
      t.diagnostic(fault+' mutant: RecordJobParity violated');
    }
  }
});
