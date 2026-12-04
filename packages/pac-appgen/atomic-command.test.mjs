import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const raw=file=>readFileSync(resolve(repo,file));
const source=file=>JSON.parse(raw(file));
const read=file=>JSON.parse(readFileSync(file));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const emit=(output,file)=>import(pathToFileURL(join(output,file)));
const profiles='packages/pac-compiler/query-fixtures/';
const atomic='packages/pac-appgen/atomic-fixtures/';
const upstream='references/eshopondapr/';
const crmWorkflow={
  schema:'pac.fragment/v1',roles:{representative:'Representative',manager:'Manager'},services:{pipeline:'CRM pipeline'},
  fields:{reviewed:{type:'boolean',initial:false,label:'Reviewed',owner:'pipeline'}},
  states:['draft','reviewed'],edges:[['draft','review','reviewed']],
  actions:{review:{label:'Review request',service:'pipeline',roles:['manager'],input:{},
    checks:[],set:{reviewed:true},emit:'pipeline_reviewed'}}
};
const permits={
  catalog:{
    reserve_order:{roles:['operator'],records:{
      item:{entity:'product',scope:{kind:'tenant'},fields:['on_hand']},
      order:{entity:'purchase_order',scope:{kind:'tenant'},fields:['status']}
    },bindings:[{from:'order',relation:'product',to:'item'}],data:'synthetic'},
    reserve_units:{entity:'product',roles:['operator'],scope:{kind:'tenant'},data:'synthetic'},
    restore_units:{entity:'product',roles:['operator'],scope:{kind:'tenant'},data:'synthetic'}
  },
  crm:{
    promote_engagement:{roles:['representative'],records:{
      account:{entity:'account',scope:{kind:'owner',field:'owner'},fields:['engaged']},
      opportunity:{entity:'opportunity',scope:{kind:'owner',field:'owner'},fields:['stage','summary']}
    },bindings:[{from:'opportunity',relation:'account',to:'account'}],data:'synthetic'}
  }
};
function fixtures(kind) {
  const profile=source(profiles+kind+'.profile.json');
  const snapshot=source(profiles+kind+'.snapshot.json');
  if(kind==='catalog'){
    profile.entities.purchase_order={
      id:'id',tenant:'store',
      fields:{id:{type:'id'},store:{type:'id'},product_id:{type:'id'},
        status:{type:'text',maxLength:40},units:{type:'int',min:1,max:100000},can_validate:{type:'bool'}},
      access:{operator:{read:['id','product_id','status','units'],where:[{field:'can_validate',value:true}]}},
      relations:{product:{using:'product_id',entity:'product'}}
    };
    profile.queries.pending_orders={
      entity:'purchase_order',roles:['operator'],select:{id:'id',status:'status',quantity:'units',product_id:'product_id'},
      maxPage:10
    };
    const order=(id,product_id,units,values={})=>({
      id,store:'north',product_id,status:'awaiting_stock_validation',units,can_validate:true,...values
    });
    snapshot.purchase_order=[
      order('order_1','h',2),order('order_2','h',1),order('order_buffer','h',4),
      order('order_denied','h',2,{can_validate:false}),order('order_other','a',2,{store:'south'}),
      order('order_final','h',2,{status:'validated'}),order('order_large','h',5)
    ];
  }else{
    profile.entities.account.fields.engaged={type:'bool'};
    for(const role of ['representative','manager'])profile.entities.account.access[role].read.push('engaged');
    profile.entities.opportunity.fields.stage={type:'text',maxLength:16};
    for(const role of ['representative','manager'])profile.entities.opportunity.access[role].read.push('stage','account_id');
    profile.queries.my_accounts.select.engaged='engaged';
    profile.queries.pipeline.select.stage='stage';
    for(const row of snapshot.account)row.engaged=false;
    for(const row of snapshot.opportunity)row.stage='qualified';
  }
  return {profile,snapshot};
}
function setup(kind,alter=()=>{}) {
  const dir=mkdtempSync(join(tmpdir(),'pac-atomic-test-'));
  mkdirSync(join(dir,'contracts'));
  const put=(file,value)=>{
    const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value,null,2)+'\n');
    writeFileSync(join(dir,file),bytes,{flag:'wx'});
    return {path:file,sha256:sha(bytes)};
  };
  const eShop=kind==='catalog';
  const root=eShop?source(upstream+'ordering.pac.json'):{schema:'pac.compose/v1',
    app:{id:'crm_engagement',title:'CRM engagement',description:'Independent synthetic lifecycle',initial:'draft',terminal:['reviewed']},imports:[]};
  const workflow=eShop?put('contracts/order-lifecycle.json',raw(upstream+'contracts/order-lifecycle.json')):
    put('contracts/crm-workflow.json',crmWorkflow);
  if(eShop)assert.deepEqual(root.imports,[workflow]);else root.imports.push(workflow);
  const release=eShop?source(upstream+'release-policy.json'):{
    profile:'synthetic_only',agentExecution:'off',effects:{review:{service:'pipeline',roles:['manager'],data:'synthetic'}}
  };
  release.commandEffects=structuredClone(permits[kind]);
  const state={...fixtures(kind),release,
    command:source(atomic+kind+'.atomic.json')};
  alter(state);
  const readLeaf=put('contracts/read.json',state.profile);
  const writeLeaf=put('contracts/atomic.json',state.command);
  const imports=[{...readLeaf,path:'read.json'},{...writeLeaf,path:'atomic.json',...(state.badPin?{sha256:'0'.repeat(64)}:{})}];
  if(eShop){
    const old=put('contracts/legacy.json',raw('packages/pac-appgen/command-fixtures/catalog.commands.json'));
    imports.push({...old,path:'legacy.json'});
  }
  root.imports.push(put('contracts/link.json',{schema:'pac.fragment/v1',imports,
    ...(eShop?{roles:{operator:'Stock operator',visitor:'Visitor'}}:{})}));
  put('app.pac.json',root);
  put('release-policy.json',state.release);
  put('scenarios.json',eShop?raw(upstream+'scenarios.json'):[
    {name:'review stage independent',steps:[['manager','review']],state:'reviewed',fields:{reviewed:true}}
  ]);
  const output=join(dir,'out');
  const build=()=>spawnSync(process.execPath,[resolve(repo,'packages/pac-appgen/build.mjs'),
    join(dir,'app.pac.json'),join(dir,'scenarios.json'),output],{cwd:repo,encoding:'utf8',timeout:15000});
  return {dir,output,build,writeLeaf,snapshot:state.snapshot};
}
function built(kind,alter){
  const fx=setup(kind,alter), result=fx.build();
  assert.equal(result.status,0,result.stderr);
  return fx;
}
async function fixture(kind,fx=built(kind)){
  const db=join(fx.dir,'atomic-fixture.db');
  const readPlan=read(join(fx.output,'query-plan.json'));
  const commandPlan=read(join(fx.output,'command-plan.json'));
  const native=await emit(fx.output,'command-sqlite.mjs');
  native.createSQLiteCommandFixture(readPlan,commandPlan,fx.snapshot,db);
  return {...fx,db,native,readPlan,commandPlan};
}
const operator={id:'fixture_op',tenant:'north',role:'operator'};
const buyer={...operator,role:'buyer'};
const rep={id:'ana',tenant:'alpha',role:'representative'};
const manager={...rep,role:'manager'};
const deny=code=>({ok:false,code});
const stock=(order='order_1',qty=2,opts={})=>({records:{
  item:{id:opts.item??'h',revision:opts.itemRev??0},order:{id:order,revision:opts.orderRev??0}
},key:opts.key??'initial_atomic',input:{qty}});
const crm=(opportunity='o1',account='shared',memo='Qualified pilot',key='crm_atomic_1')=>({
  records:{account:{id:account,revision:0},opportunity:{id:opportunity,revision:0}},key,input:{memo}
});
const ids=cmd=>({records:Object.fromEntries(Object.entries(cmd.records).map(([alias,val])=>[alias,{id:val.id}]))});
const stockReceipt={ok:true,records:{
  item:{id:'h',revision:1,record:{on_hand:2,sku:'h'}},
  order:{id:'order_1',revision:1,record:{id:'order_1',status:'validated',units:2}}
}};
const stageReceipt={ok:true,records:{
  account:{id:'shared',revision:1,record:{engaged:true,id:'shared'}},
  opportunity:{id:'o1',revision:1,record:{id:'o1',stage:'active',summary:'Qualified pilot'}}
}};
function dbFacts(dbPath,kind='catalog'){
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    const tables=kind==='catalog'?['product','purchase_order']:['account','opportunity'];
    return {receipts:db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n,
      revs:tables.map(t=>db.prepare('SELECT sum("_pac_revision") AS n FROM pac_q_data_'+t).get().n)};
  }finally{db.close();}
}

test('one pinned appgen entry emits both domain-neutral atomic plans, exact schemas, roles, binding and changed-field receipts',()=>{
  for(const [kind,command] of [['catalog','reserve_order'],['crm','promote_engagement']]){
    const fx=built(kind);
    const manifest=read(join(fx.output,'artifact-manifest.json')), plan=read(join(fx.output,'command-plan.json'));
    assert.equal(manifest.commandProfile.sha256,sha(readFileSync(join(fx.output,'command-plan.json'))));
    assert.equal(plan.readPlanSha256,manifest.queryProfile.sha256);
    assert(manifest.composition.commandProfiles.some(p=>p.path===fx.writeLeaf.path&&p.sha256===fx.writeLeaf.sha256));
    assert.deepEqual(read(join(fx.output,'policy-receipt.json')).commandEffects,permits[kind]);
    const op=plan.commands.find(c=>c.name===command);
    assert.equal(op.records.length,2);
    assert.equal(op.bindings.length,1);
    const api=read(join(fx.output,'openapi.json'));
    const route=api.paths['/commands/'+command].post,meta=api.paths['/commands/'+command+'/revision'].post;
    assert.deepEqual(route['x-pac-atomic-records'],permits[kind][command].records);
    assert.deepEqual(route.requestBody.content['application/json'].schema.properties.records.required,Object.keys(permits[kind][command].records));
    assert.deepEqual(meta.responses[200].content['application/json'].schema.properties.records.required,Object.keys(permits[kind][command].records));
  }
});

test('unsupported/dangling/unauthorized bindings and broader independently reviewed authority fail closed before artifact writes',()=>{
  const type=s=>s.command.commands.reserve_order;
  const rule=s=>s.release.commandEffects.reserve_order;
  for(const [expect,edit] of [
    ['import hash mismatch',s=>{s.badPin=true}],
    ['bindings',s=>{type(s).bindings=[]}],
    ['duplicate binding',s=>{type(s).bindings.push({to:'item',relation:'product',from:'order'})}],
    ['missing, mismatched or unreadable typed binding',s=>{type(s).bindings[0].relation='nonexistent'}],
    ['missing, mismatched or unreadable typed binding',s=>{s.profile.entities.purchase_order.access.operator.read=['id','status','units'];delete s.profile.queries.pending_orders.select.product_id}],
    ['participant count',s=>{const {item}=type(s).records;type(s).records={item}}],
    ['disconnected participants',s=>{type(s).records.extra=type(s).records.item;type(s).set.extra=type(s).set.item;type(s).returns.extra=type(s).returns.item}],
    ['role or ID grant missing',s=>{delete s.profile.queries.pending_orders;s.profile.entities.purchase_order.access.operator.read=['product_id','status','units']}],
    ['incompatible field reference',s=>{type(s).set.item.on_hand.rhs={record:'order',field:'status'}}],
    ['not writable',s=>{type(s).set.order.product_id={op:'assign',rhs:{value:'h'}}}],
    ['not writable',s=>{type(s).set.item.sku={op:'assign',rhs:{value:'h'}}}],
    ['Atomic entity command release authority mismatch',s=>{rule(s).records.order.fields.push('units')}],
    ['Atomic entity command release authority mismatch',s=>{rule(s).bindings[0].to='order'}],
    ['Atomic entity command release authority mismatch',s=>{rule(s).roles.push('buyer')}],
    ['shape',s=>{type(s).outbox={topic:'unsupported'}}]
  ]){
    const fx=setup('catalog',edit), run=fx.build();
    assert.notEqual(run.status,0,expect);
    assert(run.stderr.includes(expect),run.stderr);
    assert(!existsSync(fx.output),expect);
  }
});

test('all eShop participants are authorized and bound before any guard, state transition or receipt',async()=>{
  const fx=await fixture('catalog');
  const engine=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  try{
    assert.deepEqual(engine.revision(operator,'reserve_order',ids(stock())),{ok:true,records:{
      item:{id:'h',revision:0},order:{id:'order_1',revision:0}
    }});
    for(const [caller,payload,want] of [
      [buyer,stock(),'COMMAND_DENIED'],
      [operator,stock('order_denied'),'COMMAND_DENIED'],
      [operator,stock('order_other'),'COMMAND_DENIED'],
      [operator,stock('order_1',2,{item:'a'}),'COMMAND_TARGET_MISMATCH'],
      [operator,stock('order_final'),'RULE_ORDER_NOT_ELIGIBLE'],
      [operator,stock('order_1',1),'RULE_ORDER_QUANTITY_MISMATCH'],
      [operator,stock('order_large',5),'RULE_INSUFFICIENT_STOCK'],
      [operator,stock('order_buffer',4),'RULE_SAFETY_BUFFER'],
      [operator,stock('order_1',2,{orderRev:1}),'COMMAND_STALE'],
      [operator,{...stock(),records:{...stock().records,extra:{id:'a',revision:0}}},'COMMAND_INPUT']
    ])assert.deepEqual(engine.run(caller,'reserve_order',payload),deny(want));
    assert.deepEqual(engine.revision(operator,'reserve_order',ids(stock('order_denied'))),deny('COMMAND_DENIED'));
    assert.deepEqual(engine.revision(operator,'reserve_order',ids(stock('order_1',2,{item:'a'}))),deny('COMMAND_TARGET_MISMATCH'));
    assert.deepEqual(dbFacts(fx.db),{receipts:0,revs:[0,0]});
    assert.deepEqual(engine.run(operator,'reserve_order',stock()),stockReceipt);
    assert.deepEqual(engine.run(operator,'reserve_order',stock()),stockReceipt);
    assert.deepEqual(engine.run(operator,'reserve_order',stock('order_2',1)),deny('COMMAND_KEY_REUSED'));
    assert.deepEqual(engine.run(operator,'restore_units',{id:'h',revision:1,key:stock().key,input:{units:1}}),deny('COMMAND_KEY_REUSED'));
    assert.deepEqual(dbFacts(fx.db),{receipts:1,revs:[1,1]});
  }finally{engine.close();}
});

test('CRM matches existing opportunity to existing account and applies owner-scoped transitions together',async()=>{
  const fx=await fixture('crm');
  const engine=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  try{
    for(const [caller,input,fail] of [
      [manager,crm(),'COMMAND_DENIED'],
      [rep,crm('o2','second'),'COMMAND_DENIED'],
      [rep,crm('o3','shared'),'COMMAND_DENIED'],
      [rep,crm('o2','shared'),'COMMAND_TARGET_MISMATCH'],
      [rep,crm('o1','shared',''),'RULE_NONEMPTY_MEMO']
    ])assert.deepEqual(engine.run(caller,'promote_engagement',input),deny(fail));
    assert.deepEqual(dbFacts(fx.db,'crm'),{receipts:0,revs:[0,0]});
    assert.deepEqual(engine.run(rep,'promote_engagement',crm()),stageReceipt);
    const {records:r}=crm();
    assert.deepEqual(engine.run(rep,'promote_engagement',{...crm(),records:{opportunity:r.opportunity,account:r.account}}),stageReceipt);
    assert.deepEqual(engine.run(rep,'promote_engagement',crm('o1','shared','Different')),deny('COMMAND_KEY_REUSED'));
    assert.deepEqual(dbFacts(fx.db,'crm'),{receipts:1,revs:[1,1]});
  }finally{engine.close();}
});

test('a real abort on the second SQL write rolls back the earlier record, late state transition and any receipt',async()=>{
  const fx=await fixture('catalog');
  const injector=new DatabaseSync(fx.db);
  try{
    injector.exec("CREATE TRIGGER atomic_probe BEFORE UPDATE ON pac_q_data_purchase_order "+
      "WHEN NEW._pac_revision=1 BEGIN SELECT CASE "+
      "WHEN (SELECT _pac_revision FROM pac_q_data_product WHERE sku=OLD.product_id AND store=OLD.store)=1 "+
      "THEN RAISE(ABORT,'detected first update then forced second failure') "+
      "ELSE RAISE(ABORT,'unexpected write ordering') END; END");
  }finally{injector.close();}
  const engine=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  const {createSQLiteQueryEngine}=await emit(fx.output,'query-sqlite.mjs');
  const view=createSQLiteQueryEngine(fx.readPlan,fx.db);
  try{
    assert.throws(()=>engine.run(operator,'reserve_order',stock()),/detected first update then forced second failure/);
    assert.deepEqual(dbFacts(fx.db),{receipts:0,revs:[0,0]});
    assert.equal(view.run(operator,'inventory',{}).items.find(r=>r.id==='h').quantity,4);
    assert.equal(view.run(operator,'pending_orders',{}).items.find(r=>r.id==='order_1').status,'awaiting_stock_validation');
  }finally{engine.close();view.close();}
});

const auth=actor=>({...actor,token:randomBytes(24).toString('hex')});
function launch(fx,actors){
  const tokens=Object.keys(read(join(fx.output,'app.generated.json')).roles);
  return spawn(process.execPath,[join(fx.output,'server.mjs')],{stdio:['ignore','pipe','pipe'],env:{
    PATH:process.env.PATH,PAC_QUERY_DB:fx.db,PAC_ENABLE_ENTITY_COMMANDS:'synthetic',
    PAC_QUERY_PRINCIPALS:JSON.stringify(actors),
    PAC_APP_TOKENS:JSON.stringify(Object.fromEntries(tokens.map(r=>[r,randomBytes(24).toString('hex')])))
  }});
}
function portOf(child) {
  return new Promise((resolve,reject)=>{
    let stdout='',stderr='';
    const timer=setTimeout(()=>reject(Error('loopback startup timed out')),9000);
    const finish=(fn,value)=>{clearTimeout(timer);fn(value);};
    child.stderr.on('data',buf=>{stderr+=buf});
    child.stdout.on('data',buf=>{
      stdout+=buf;
      if(stdout.includes('\n')){
        try{finish(resolve,JSON.parse(stdout.split('\n')[0]).port);}
        catch(e){finish(reject,e);}
      }
    });
    child.once('exit',()=>finish(reject,Error(stderr)));
    child.once('error',e=>finish(reject,e));
  });
}
async function stop(child){
  if(child.exitCode!==null||child.signalCode!==null)return;
  await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});
}
async function post(port,path,body,actor){
  const result=await fetch('http://127.0.0.1:'+port+path,{
    method:'POST',headers:{'Content-Type':'application/json',...(actor?{authorization:'Bearer '+actor.token}:{})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(3500)
  });
  return {status:result.status,bytes:await result.text()};
}
const value=r=>JSON.parse(r.bytes);

test('both generated hosts recover exact atomic receipts after restart, checking authority and observable readback',async()=>{
  for(const [kind,alice,blocked,input,response,command] of [
    ['catalog',operator,buyer,stock(),stockReceipt,'reserve_order'],
    ['crm',rep,manager,crm(),stageReceipt,'promote_engagement']
  ]){
    const fx=await fixture(kind),allow=auth(alice),denyUser=auth(blocked), path='/commands/'+command;
    let server=launch(fx,[allow,denyUser]),receipt;
    try{
      const port=await portOf(server);
      assert.equal((await post(port,path,input,null)).status,401);
      assert.equal((await post(port,path,input,denyUser)).status,403);
      const rev=await post(port,path+'/revision',ids(input),allow);
      assert.equal(rev.status,200);
      assert(Object.values(value(rev).records).every(r=>r.revision===0));
      receipt=await post(port,path,input,allow);
      assert.equal(receipt.status,200,receipt.bytes);
      assert.deepEqual(value(receipt),response);
    }finally{await stop(server);}
    server=launch(fx,[allow,denyUser]);
    try{
      const port=await portOf(server);
      assert.deepEqual(await post(port,path,input,allow),receipt);
      assert.equal((await post(port,path,input,denyUser)).status,403);
      const rev=await post(port,path+'/revision',ids(input),allow);
      assert(Object.values(value(rev).records).every(r=>r.revision===1));
      const query=kind==='catalog'?'pending_orders':'pipeline';
      const readback=await post(port,'/queries/'+query,{},allow);
      assert.equal(readback.status,200);
      const row=value(readback).items.find(r=>r.id===(kind==='catalog'?'order_1':'o1'));
      assert.equal(kind==='catalog'?row.status:row.stage,kind==='catalog'?'validated':'active');
      assert.deepEqual(dbFacts(fx.db,kind),{receipts:1,revs:[1,1]});
    }finally{await stop(server);}
  }
});

test('two generated writer processes can replay one key or compete for shared stock without a double effect',async()=>{
  for(const mode of ['same','competitive']){
    const fx=await fixture('catalog'), user=auth(operator), path='/commands/reserve_order';
    const one=launch(fx,[user]),two=launch(fx,[user]);
    try{
      const [a,b]=await Promise.all([portOf(one),portOf(two)]);
      const first=stock(), second=mode==='same'?first:stock('order_2',1,{key:'competitor'});
      const writes=await Promise.all([post(a,path,first,user),post(b,path,second,user)]);
      if(mode==='same'){
        assert.equal(writes[0].status,200);
        assert.deepEqual(writes[0],writes[1]);
      }else{
        assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
        assert.deepEqual(value(writes.find(r=>r.status===409)),deny('COMMAND_STALE'));
      }
      assert.deepEqual(dbFacts(fx.db),{receipts:1,revs:[1,1]});
    }finally{await Promise.all([stop(one),stop(two)]);}
  }
});

test('abrupt unacknowledged exit persists both rows and one replay body; revoking the second row denies replay',async()=>{
  const fx=await fixture('catalog');
  const runtime=pathToFileURL(join(fx.output,'command-sqlite.mjs')).href;
  const argv=[fx.readPlan,fx.commandPlan,fx.db].map(v=>JSON.stringify(v)).join(',');
  const encoded=JSON.stringify(stock()), caller=JSON.stringify(operator);
  const code=[
    'import {createSQLiteCommandEngine as engine} from '+JSON.stringify(runtime)+';',
    'const result=engine('+argv+').run('+caller+',"reserve_order",'+encoded+');',
    "if(!result.ok)process.exit(2);process.kill(process.pid,'SIGKILL');"
  ].join('\n');
  const crashed=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',timeout:9000});
  assert.equal(crashed.signal,'SIGKILL',crashed.stderr);
  assert.equal(crashed.stdout,'');
  assert.deepEqual(dbFacts(fx.db),{receipts:1,revs:[1,1]});
  const replay=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  try{assert.deepEqual(replay.run(operator,'reserve_order',stock()),stockReceipt);}
  finally{replay.close();}
  const trusted=new DatabaseSync(fx.db);
  try{
    const u=value=>Buffer.from(value,'utf16le').swap16();
    trusted.prepare('UPDATE pac_q_data_purchase_order SET can_validate=0 WHERE id=? AND store=?').run(u('order_1'),u('north'));
  }finally{trusted.close();}
  const revoked=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  try{
    assert.deepEqual(revoked.run(operator,'reserve_order',stock()),deny('COMMAND_DENIED'));
    assert.deepEqual(revoked.revision(operator,'reserve_order',ids(stock())),deny('COMMAND_DENIED'));
    assert.deepEqual(dbFacts(fx.db),{receipts:1,revs:[1,1]});
  }finally{revoked.close();}
});

test('finite generated TLC abstractions pass and planted partial write violates AtomicRows', {skip:!process.env.TLA_TOOLS_JAR},async t=>{
  const {atomicModel}=await import('./atomic-command-formal.mjs');
  const jail=process.env.TLA_TOOLS_JAR;
  function tlc(out,model,metadir) {
    return spawnSync('java',['-Xmx256m','-cp',jail,'tlc2.TLC','-workers','1','-metadir',metadir,
      '-config',model+'.cfg',model+'.tla'],{cwd:out,encoding:'utf8',timeout:20000});
  }
  for(const [kind,cmd] of [['catalog','reserve_order'],['crm','promote_engagement']]){
    const {output,dir}=built(kind);
    const plan=read(join(output,'command-plan.json'));
    const model='PacAtomic_'+cmd;
    const manifest=read(join(output,'artifact-manifest.json'));
    assert(manifest.outputs.includes(model+'.tla')&&manifest.outputs.includes(model+'.cfg'));
    const checked=tlc(output,model,join(dir,'tlc-positive'));
    assert.equal(checked.status,0,checked.stdout+checked.stderr);
    assert.match(checked.stdout,/No error has been found/);
    const stateCount=/(\d+) distinct states found/.exec(checked.stdout);
    assert(stateCount&&Number(stateCount[1])>3,checked.stdout);
    t.diagnostic(JSON.stringify({checker:'TLC',kind,model,stateCount:Number(stateCount[1]),invariants:'passed'}));
    if(kind==='catalog'){
      const mutant=atomicModel(plan.commands.find(c=>c.name===cmd),{partialFault:true});
      const out=join(dir,'planted-negative');
      mkdirSync(out);
      for(const [name,bytes] of Object.entries(mutant.artifacts))writeFileSync(join(out,name),bytes,{flag:'wx'});
      const rejected=tlc(out,model,join(dir,'tlc-negative'));
      assert.notEqual(rejected.status,0,rejected.stdout);
      assert.match(rejected.stdout,/Invariant AtomicRows is violated/);
      assert.match(rejected.stdout,/PartialWrite/);
      const trace=rejected.stdout.split('\n').filter(line=>/Invariant AtomicRows|State [12]:|^\/\\ rev =/.test(line));
      t.diagnostic(JSON.stringify({checker:'TLC',model,plantedPartialWrite:'rejected',exit:rejected.status,trace}));
    }
  }
});

test('actual Chromium runs generated multi-record revision/apply/replay/read flow in both domains', {skip:!process.env.PAC_CHROME},async t=>{
  const {PAC_CHROME,PAC_PLAYWRIGHT}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  const browser=await chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:12000,args:['--disable-gpu','--disable-background-networking']});
  try{
    for(const [kind,principal,blocked,command,body,receipt] of [
      ['catalog',operator,buyer,'reserve_order',stock(),stockReceipt],
      ['crm',rep,manager,'promote_engagement',crm(),stageReceipt]
    ]){
      const fx=await fixture(kind),allow=auth(principal),denyUser=auth(blocked), server=launch(fx,[allow,denyUser]);
      try{
        const port=await portOf(server), origin='http://127.0.0.1:'+port;
        const ctx=await browser.newContext();
        try{
          const outside=[];
          await ctx.route('**/*',route=>{
            const url=route.request().url();
            if(url.startsWith(origin+'/'))return route.continue();
            outside.push(url);return route.abort();
          });
          const page=await ctx.newPage(), route='/commands/'+command;
          assert.equal((await page.goto(origin+route)).status(),405);
          const lookup=ids(body);
          const data=await page.evaluate(async({route,body,lookup,allow,blocked,queries})=>{
            const send=async(path,value,token)=>{
              const r=await fetch(path,{method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(value)});
              return [r.status,await r.text()];
            };
            const before=await send(route+'/revision',lookup,allow);
            const seen=JSON.parse(before[1]).records;
            for(const [alias,value] of Object.entries(seen))body.records[alias].revision=value.revision;
            return {
              before,applied:await send(route,body,allow),duplicate:await send(route,body,allow),
              deny:await send(route,body,blocked),after:await send(route+'/revision',lookup,allow),
              readbacks:await Promise.all(queries.map(name=>send('/queries/'+name,{},allow)))
            };
          },{route,body,lookup,allow:allow.token,blocked:denyUser.token,
            queries:kind==='catalog'?['inventory','pending_orders']:['my_accounts','pipeline']});
          assert.equal(data.applied[0],200);
          assert.deepEqual(JSON.parse(data.applied[1]),receipt);
          assert.deepEqual(data.applied,data.duplicate);
          assert.equal(data.deny[0],403);
          assert(Object.values(JSON.parse(data.after[1]).records).every(r=>r.revision===1));
          const pages=data.readbacks.map(([status,bytes])=>{assert.equal(status,200);return JSON.parse(bytes).items;});
          if(kind==='catalog'){
            assert.equal(pages[0].find(r=>r.id==='h').quantity,2);
            assert.equal(pages[1].find(r=>r.id==='order_1').status,'validated');
          }else{
            assert.equal(pages[0].find(r=>r.id==='shared').engaged,true);
            assert.equal(pages[1].find(r=>r.id==='o1').stage,'active');
          }
          assert.deepEqual(outside,[]);
          t.diagnostic(JSON.stringify({browser:browser.version(),kind,command,committedRows:2,exactReplay:true,denied:true,nonLoopbackRequests:0}));
        }finally{await ctx.close();}
      }finally{await stop(server);}
    }
  }finally{await browser.close();}
});

test('three declared participants commit once, and duplicate addresses under different aliases are rejected',async()=>{
  const provided=built('catalog',source=>{
    const command=source.command.commands.reserve_order;
    command.records.related_order={entity:'purchase_order',scope:{kind:'tenant'}};
    command.bindings.push({from:'related_order',relation:'product',to:'item'});
    command.before.push({ref:{record:'related_order',field:'status'},op:'eq',
      rhs:{value:'awaiting_stock_validation'},code:'RULE_RELATED_ORDER_NOT_PENDING'});
    command.set.related_order={status:{op:'assign',rhs:{value:'held_after_allocation'}}};
    command.returns.related_order=['id','status'];
    const rule=source.release.commandEffects.reserve_order;
    rule.records.related_order={entity:'purchase_order',scope:{kind:'tenant'},fields:['status']};
    rule.bindings.push({from:'related_order',relation:'product',to:'item'});
  });
  const fx=await fixture('catalog',provided);
  const engine=fx.native.createSQLiteCommandEngine(fx.readPlan,fx.commandPlan,fx.db);
  try{
    const input=stock();
    input.records.related_order={id:'order_1',revision:0};
    assert.deepEqual(engine.run(operator,'reserve_order',input),deny('COMMAND_INPUT'));
    assert.deepEqual(dbFacts(fx.db),{receipts:0,revs:[0,0]});
    input.records.related_order.id='order_2';
    const result=engine.run(operator,'reserve_order',input);
    assert.deepEqual(result,{...stockReceipt,records:{...stockReceipt.records,
      related_order:{id:'order_2',revision:1,record:{id:'order_2',status:'held_after_allocation'}}}});
    assert.deepEqual(dbFacts(fx.db),{receipts:1,revs:[1,2]});
  }finally{engine.close();}
});
