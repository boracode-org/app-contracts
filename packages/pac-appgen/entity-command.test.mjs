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
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const raw=relative=>readFileSync(resolve(repo,relative));
const json=relative=>JSON.parse(raw(relative));
const read=path=>JSON.parse(readFileSync(path));
const emitted=(dir,file)=>import(pathToFileURL(join(dir,file)));
const fixtures='packages/pac-compiler/query-fixtures/';
const commandsPath='packages/pac-appgen/command-fixtures/';
const upstream='references/eshopondapr/';
const shopRoles={operator:'Inventory operator',visitor:'Visitor'};
const crmRoles={manager:'Manager',representative:'Representative'};
const crmWorkflow={
  schema:'pac.fragment/v1',roles:crmRoles,services:{pipeline:'Pipeline'},
  fields:{followups:{type:'integer',min:0,max:9,initial:0,label:'Engagement count',owner:'pipeline'}},
  states:['draft','reviewed'],edges:[['draft','review','reviewed']],
  actions:{review:{label:'Review pipeline stage',service:'pipeline',roles:['manager'],
    input:{},checks:[],set:{followups:1},emit:'pipeline_reviewed'}}
};
const expectedRoles={
  catalog:{
    reserve_units:{entity:'product',roles:['operator'],scope:{kind:'tenant'},data:'synthetic'},
    restore_units:{entity:'product',roles:['operator'],scope:{kind:'tenant'},data:'synthetic'}
  },
  crm:{
    revise_opportunity:{entity:'opportunity',roles:['representative'],scope:{kind:'owner',field:'owner'},data:'synthetic'}
  }
};
function setup(kind,alter=()=>{}) {
  const dir=mkdtempSync(join(tmpdir(),'pac-entity-command-test-'));
  mkdirSync(join(dir,'contracts'));
  function put(relative,object) {
    const bytes=Buffer.isBuffer(object)?object:Buffer.from(JSON.stringify(object,null,2)+'\n');
    writeFileSync(join(dir,relative),bytes,{flag:'wx'});
    return {path:relative,sha256:sha(bytes)};
  }
  const catalog=kind==='catalog';
  const root=catalog?json(upstream+'ordering.pac.json'):{schema:'pac.compose/v1',
    app:{title:'CRM opportunity workflow',description:'Synthetic CRM workflow',id:'crm_pipeline',initial:'draft',terminal:['reviewed']},imports:[]};
  const workflow=catalog?put('contracts/order-lifecycle.json',raw(upstream+'contracts/order-lifecycle.json')):put('contracts/crm-workflow.json',crmWorkflow);
  if(catalog)assert.deepEqual(root.imports,[workflow]);
  else root.imports.push(workflow);
  const scenarios=catalog?raw(upstream+'scenarios.json'):
    [{name:'typed CRM lifecycle',steps:[['manager','review']],state:'reviewed',fields:{followups:1}}];
  const release=catalog?json(upstream+'release-policy.json'):
    {profile:'synthetic_only',agentExecution:'off',effects:{review:{service:'pipeline',roles:['manager'],data:'synthetic'}}};
  release.commandEffects=structuredClone(expectedRoles[kind]);
  const cmd=json(commandsPath+kind+'.commands.json');
  const state={catalog,root,cmd,release,importRead:true};
  alter(state);
  const applied={
    schema:'pac.fragment/v1',imports:[],...(catalog?{roles:shopRoles}:{})
  };
  if(state.importRead){
    const readPin=put('contracts/read.json',raw(fixtures+kind+'.profile.json'));
    applied.imports.push({...readPin,path:'read.json'});
  }
  const commandPin=put('contracts/write.json',state.cmd);
  applied.imports.push({...commandPin,path:'write.json',...(state.wrongPin?{sha256:'0'.repeat(64)}:{})});
  root.imports.push(put('contracts/composed.json',applied));
  put('app.pac.json',root);
  put('scenarios.json',scenarios);
  put('release-policy.json',state.release);
  const output=join(dir,'out');
  function build(){
    return spawnSync(process.execPath,[resolve(repo,'packages/pac-appgen/build.mjs'),
      join(dir,'app.pac.json'),join(dir,'scenarios.json'),output],{cwd:repo,encoding:'utf8',timeout:15000});
  }
  return {dir,output,build,commandPin};
}
function built(kind,alter) {
  const result=setup(kind,alter);
  const proc=result.build();
  assert.equal(proc.status,0,proc.stderr);
  return result;
}
async function fixture(kind,base=built(kind),snapshot=json(fixtures+kind+'.snapshot.json')) {
  const plan=read(join(base.output,'query-plan.json'));
  const commands=read(join(base.output,'command-plan.json'));
  const sqlite=await emitted(base.output,'command-sqlite.mjs');
  const db=join(base.dir,'synthetic.db');
  sqlite.createSQLiteCommandFixture(plan,commands,snapshot,db);
  return {...base,plan,commands,db,sqlite};
}
const actor={id:'nora',tenant:'north',role:'operator'};
const buyer={...actor,role:'buyer'};
const south={...actor,tenant:'south'};
const rep={id:'ana',tenant:'alpha',role:'representative'};
const manager={...rep,role:'manager'};
const req=(id,revision,key,input)=>({id,revision,key,input});
const stock=(id='h',revision=0,key='first_reserve',units=1)=>req(id,revision,key,{units});
const crm=(id='o1',revision=0,key='review_memo',new_summary='Field trial',new_amount=225000)=>req(id,revision,key,{new_summary,new_amount});
const bad=code=>({ok:false,code});
const credentials=(...actors)=>actors.map(actor=>({...actor,token:randomBytes(24).toString('hex')}));
function dbFacts(path,entity){
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    const table=entity==='product'?'pac_q_data_product':'pac_q_data_opportunity';
    return {receipts:db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n,
      revs:db.prepare('SELECT "_pac_revision" AS revision FROM '+table+' ORDER BY "_pac_revision"').all().map(x=>x.revision)};
  }finally{db.close();}
}
function launch(fx,principals,enabled='synthetic') {
  const roles=Object.keys(read(join(fx.output,'app.generated.json')).roles);
  return spawn(process.execPath,[join(fx.output,'server.mjs')],{stdio:['ignore','pipe','pipe'],env:{
    PATH:process.env.PATH,
    PAC_APP_TOKENS:JSON.stringify(Object.fromEntries(roles.map(role=>[role,randomBytes(24).toString('hex')]))),
    PAC_QUERY_DB:fx.db,
    PAC_QUERY_PRINCIPALS:JSON.stringify(principals),
    ...(enabled!==null?{PAC_ENABLE_ENTITY_COMMANDS:enabled}:{})
  }});
}
function portOf(child) {
  return new Promise((resolve,reject)=>{
    let out='',error='';
    const timeout=setTimeout(()=>reject(Error('loopback startup timed out')),7000);
    const settle=(callback,value)=>{clearTimeout(timeout);callback(value);};
    child.stderr.on('data',data=>{error+=data});
    child.stdout.on('data',data=>{
      out+=data;
      if(out.includes('\n')){
        try{settle(resolve,JSON.parse(out.split('\n')[0]).port);}
        catch(e){settle(reject,e);}
      }
    });
    child.once('exit',()=>settle(reject,Error(error)));
    child.once('error',e=>settle(reject,e));
  });
}
async function stop(child){
  if(child.exitCode!==null||child.signalCode!==null)return;
  await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});
}
async function send(port,path,body,token,headers={}){
  const r=await fetch('http://127.0.0.1:'+port+path,{
    method:'POST',headers:{'Content-Type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...headers},
    body:JSON.stringify(body),signal:AbortSignal.timeout(2500)
  });
  return {status:r.status,bytes:await r.text()};
}
const result=r=>JSON.parse(r.bytes);

test('normal appgen composes pinned read/workflow/write contracts and emits generic authority receipts for two domains',()=>{
  for(const kind of ['catalog','crm']){
    const fx=built(kind);
    const manifest=read(join(fx.output,'artifact-manifest.json'));
    const plan=read(join(fx.output,'command-plan.json'));
    const policy=read(join(fx.output,'policy-receipt.json'));
    const api=read(join(fx.output,'openapi.json'));
    assert.equal(manifest.commandProfile.sha256,sha(readFileSync(join(fx.output,'command-plan.json'))));
    assert.equal(plan.readPlanSha256,manifest.queryProfile.sha256);
    assert.deepEqual(policy.commandEffects,expectedRoles[kind]);
    assert(manifest.outputs.includes('command-sqlite.mjs'));
    assert.deepEqual(manifest.composition.commandProfiles,[{id:kind+'_commands',path:fx.commandPin.path,sha256:fx.commandPin.sha256}]);
    for(const [name,expected] of Object.entries(expectedRoles[kind])){
      assert.deepEqual(api.paths['/commands/'+name].post['x-pac-scope'],expected.scope);
      assert.deepEqual(api.paths['/commands/'+name].post.security,[{queryToken:[]}]);
      assert.deepEqual(api.paths['/commands/'+name+'/revision'].post['x-pac-scope'],expected.scope);
      const response=api.paths['/commands/'+name].post.responses[200].content['application/json'].schema;
      assert.equal(response.properties.record.additionalProperties,false);
      assert(response.properties.record.required.includes(kind==='catalog'?'on_hand':'summary'));
    }
  }
});

test('command profiles fail closed for changed pins, unknown roles, schema foreign payloads and broader policy',()=>{
  for(const [match,edit] of [
    ['import hash mismatch',s=>{s.wrongPin=true}],
    ['require a pinned typed query',s=>{s.importRead=false}],
    ['release authority mismatch',s=>{s.release.commandEffects.reserve_units.roles.push('buyer')}],
    ['release authority mismatch',s=>{s.release.commandEffects.reserve_units.scope={kind:'owner',field:'sku'}}],
    ['Incomplete entity command release policy',s=>{s.release.commandEffects={}}],
    ['unauthorized role',s=>{s.cmd.commands.reserve_units.roles=['visitor']}],
    ['shape',s=>{s.cmd.commands.reserve_units.run='unsupported'}],
    ['shape',s=>{s.cmd.commands.reserve_units.outbox={event:'unsupported'}}],
    ['not writable',s=>{s.cmd.commands.reserve_units.set.sku={op:'assign',rhs:{value:'changed'}}}],
    ['not writable',s=>{s.cmd.commands.reserve_units.set.brand_id={op:'assign',rhs:{value:'changed'}}}],
    ['not readable',s=>{s.cmd.commands.reserve_units.before[0].field='store'}],
    ['unsupported operator',s=>{s.cmd.commands.reserve_units.before[0].op='eval'}],
    ['incompatible argument',s=>{s.cmd.commands.reserve_units.input.units={type:'money',currency:'USD'}}],
    ['Entity command API collision',s=>{
      s.cmd.commands.submit_order=s.cmd.commands.reserve_units;
      const {reserve_units,...rest}=s.cmd.commands;s.cmd.commands=rest;
      const {reserve_units:rule,...rules}=s.release.commandEffects;s.release.commandEffects={...rules,submit_order:rule};
    }]
  ]) {
    const fx=setup('catalog',edit), r=fx.build();
    assert.notEqual(r.status,0,match);
    assert(r.stderr.includes(match),r.stderr);
    assert.equal(existsSync(fx.output),false);
  }
});

test('stock command enforces immutable scope, bounds, before/after guards, scoped keys and revisions',async()=>{
  const fx=await fixture('catalog');
  const {sqlite,plan,commands,db}=fx;
  const engine=sqlite.createSQLiteCommandEngine(plan,commands,db);
  try {
    assert.deepEqual(engine.run(buyer,'reserve_units',stock()),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(south,'reserve_units',stock()),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(actor,'reserve_units',stock('h',0,'default_invalid',0)),bad('COMMAND_INPUT'));
    assert.deepEqual(engine.run(actor,'reserve_units',stock('h',0,'first_reserve',5)),bad('RULE_INSUFFICIENT_STOCK'));
    assert.deepEqual(engine.run(actor,'reserve_units',stock('h',0,'first_reserve',4)),bad('RULE_SAFETY_BUFFER'));
    assert.equal(dbFacts(db,'product').receipts,0);
    const saved={ok:true,id:'h',revision:1,record:{on_hand:3,sku:'h'}};
    assert.deepEqual(engine.run(actor,'reserve_units',stock()),saved);
    assert.deepEqual(engine.run(buyer,'reserve_units',stock()),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(actor,'reserve_units',stock()),saved);
    assert.deepEqual(engine.run(actor,'reserve_units',stock('h',0,'first_reserve',2)),bad('COMMAND_KEY_REUSED'));
    assert.deepEqual(engine.run(actor,'reserve_units',stock('b')),bad('COMMAND_KEY_REUSED'));
    assert.deepEqual(engine.run(actor,'restore_units',stock()),bad('COMMAND_KEY_REUSED'));
    assert.deepEqual(engine.run(actor,'restore_units',stock('h',0,'second_reserve')),bad('COMMAND_STALE'));
    assert.deepEqual(engine.run(actor,'restore_units',stock('h',1,'second_reserve')),{ok:true,id:'h',revision:2,record:{on_hand:4,sku:'h'}});
    assert.deepEqual(engine.run(actor,'reserve_units',stock()),saved);
    assert.equal(engine.run(south,'restore_units',stock('a',0,'first_reserve')).ok,true);
    assert.equal(engine.run({...actor,id:'lee'},'restore_units',stock('h',2,'first_reserve')).ok,true);
    assert.deepEqual(dbFacts(db,'product'),{receipts:4,revs:[0,0,0,0,1,3]});
  }finally{engine.close();}
});

test('unrelated CRM uses same transactional pipeline with owner scope, role gate and multi-field after validation',async()=>{
  const {sqlite,plan,commands,db}=await fixture('crm');
  const engine=sqlite.createSQLiteCommandEngine(plan,commands,db);
  try{
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm('o3')),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm('o4')),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(manager,'revise_opportunity',crm()),bad('COMMAND_DENIED'));
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm('o1',0,'review_memo','',65000)),bad('RULE_NONEMPTY_TITLE'));
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm('o1',0,'review_memo','New',99)),bad('RULE_MINIMUM_AMOUNT'));
    assert.deepEqual(dbFacts(db,'opportunity'),{receipts:0,revs:[0,0,0,0,0]});
    const applied={ok:true,id:'o1',revision:1,record:{id:'o1',summary:'Field trial',value:225000}};
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm()),applied);
    const reordered=req('o1',0,'review_memo',{new_amount:225000,new_summary:'Field trial'});
    assert.deepEqual(engine.run(rep,'revise_opportunity',reordered),applied);
    assert.deepEqual(engine.run(rep,'revise_opportunity',crm('o1',0,'review_memo','Try another')),bad('COMMAND_KEY_REUSED'));
    assert.equal(engine.run({...rep,tenant:'beta'},'revise_opportunity',crm()).ok,true);
    assert.deepEqual(dbFacts(db,'opportunity'),{receipts:2,revs:[0,0,0,1,1]});
  }finally{engine.close();}
});

test('generated host rejects client authority overrides and retains identical receipt bytes across a process restart',async()=>{
  for(const kind of ['catalog','crm']){
    const fx=await fixture(kind);
    const write=kind==='catalog'?'/commands/reserve_units':'/commands/revise_opportunity';
    const query=kind==='catalog'?'/queries/inventory':'/queries/pipeline';
    const input=kind==='catalog'?stock():crm();
    const [permitted,blocked]=kind==='catalog'?credentials(actor,buyer):credentials(rep,manager);
    let child=launch(fx,[permitted,blocked]);
    let retained;
    try{
      const port=await portOf(child);
      assert.equal((await send(port,write,input,null)).status,401);
      assert.deepEqual(result(await send(port,write+'/revision',{id:input.id},permitted.token)),{ok:true,id:input.id,revision:0});
      assert.deepEqual(result(await send(port,write+'/revision',{id:input.id},blocked.token)),bad('COMMAND_DENIED'));
      assert.deepEqual(result(await send(port,write+'/revision',{id:input.id,role:permitted.role},permitted.token)),bad('COMMAND_INPUT'));
      assert.deepEqual(result(await send(port,write,input,blocked.token,{'X-Role':permitted.role,'X-Tenant':permitted.tenant})),bad('COMMAND_DENIED'));
      assert.deepEqual(result(await send(port,write,{...input,actor:permitted},permitted.token)),bad('COMMAND_INPUT'));
      assert.deepEqual(result(await send(port,write+'?role='+permitted.role,input,permitted.token)),bad('COMMAND_INPUT'));
      assert.deepEqual(result(await send(port,'/commands/unknown',input,permitted.token)),bad('COMMAND_DENIED'));
      retained=await send(port,write,input,permitted.token);
      assert.equal(retained.status,200,retained.bytes);
      assert.equal(result(retained).revision,1);
      assert.equal(dbFacts(fx.db,kind==='catalog'?'product':'opportunity').receipts,1);
    }finally{await stop(child);}
    child=launch(fx,[permitted,blocked]);
    try{
      const port=await portOf(child);
      assert.deepEqual(await send(port,write,input,permitted.token),retained);
      assert.deepEqual(result(await send(port,write+'/revision',{id:input.id},permitted.token)),{ok:true,id:input.id,revision:1});
      assert.equal((await send(port,write,{...input,revision:1},permitted.token)).status,409);
      const view=await send(port,query,{},permitted.token);
      assert.equal(view.status,200);
      const record=result(view).items.find(item=>item.id===input.id);
      if(kind==='catalog')assert.equal(record.quantity,3);
      else assert.equal(record.label,'Field trial');
      assert.equal(dbFacts(fx.db,kind==='catalog'?'product':'opportunity').receipts,1);
    }finally{await stop(child);}
  }
});

test('two writer processes coordinate exact retries and competing optimistic transactions',async()=>{
  const fx=await fixture('catalog');
  const principal=credentials(actor)[0];
  const first=launch(fx,[principal]),second=launch(fx,[principal]);
  try{
    const [a,b]=await Promise.all([portOf(first),portOf(second)]);
    const path='/commands/reserve_units';
    const retry=await Promise.all([send(a,path,stock(),principal.token),send(b,path,stock(),principal.token)]);
    assert.equal(retry[0].status,200);
    assert.deepEqual(retry[0],retry[1]);
    const compete=await Promise.all([
      send(a,path,stock('h',1,'different_first'),principal.token),
      send(b,path,stock('h',1,'different_second'),principal.token)
    ]);
    assert.deepEqual(compete.map(x=>x.status).sort(),[200,409]);
    assert.equal(result(compete.find(x=>x.status===409)).code,'COMMAND_STALE');
    assert.equal(result(compete.find(x=>x.status===200)).record.on_hand,2);
    assert.deepEqual(dbFacts(fx.db,'product'),{receipts:2,revs:[0,0,0,0,0,2]});
  }finally{await Promise.all([stop(first),stop(second)]);}
});

test('a real fault inserting a durable receipt rolls back the exact same record update and revision',async()=>{
  const fx=await fixture('catalog');
  const fault=new DatabaseSync(fx.db);
  try{
    fault.exec("CREATE TRIGGER fail_commit_probe BEFORE INSERT ON pac_q_command_receipts BEGIN SELECT RAISE(ABORT,'forced synthetic receipt failure'); END");
  }finally{fault.close();}
  const engine=fx.sqlite.createSQLiteCommandEngine(fx.plan,fx.commands,fx.db);
  const {createSQLiteQueryEngine}=await emitted(fx.output,'query-sqlite.mjs');
  const view=createSQLiteQueryEngine(fx.plan,fx.db);
  try {
    assert.throws(()=>engine.run(actor,'reserve_units',stock()),/forced synthetic receipt failure/);
    assert.deepEqual(dbFacts(fx.db,'product'),{receipts:0,revs:[0,0,0,0,0,0]});
    assert.equal(view.run(actor,'inventory',{}).items.find(row=>row.id==='h').quantity,4);
  }finally{engine.close();view.close();}
});

test('compiled commands require opt-in, exact plan binding and a command-enabled SQLite store',async()=>{
  const fx=await fixture('catalog');
  const user=credentials(actor)[0];
  const readOnly=launch(fx,[user],null);
  try {
    const port=await portOf(readOnly);
    assert.equal((await send(port,'/queries/inventory',{},user.token)).status,200);
    assert.deepEqual(result(await send(port,'/commands/reserve_units',stock(),user.token)),bad('COMMAND_UNAVAILABLE'));
  }finally{await stop(readOnly);}
  const invalid=launch(fx,[user],'on');
  try{await assert.rejects(portOf(invalid),/explicit synthetic enablement/);}
  finally{await stop(invalid);}
  const {createSQLiteQueryFixture}=await emitted(fx.output,'query-sqlite.mjs');
  const db=join(fx.dir,'read-only-profile.db');
  createSQLiteQueryFixture(fx.plan,json(fixtures+'catalog.snapshot.json'),db);
  const noWriteStore=launch({...fx,db},[user]);
  try{await assert.rejects(portOf(noWriteStore),/pac_q_command_manifest/);}
  finally{await stop(noWriteStore);}
  assert.throws(()=>fx.sqlite.createSQLiteCommandEngine(fx.plan,{...fx.commands,commands:[]},fx.db),/store plan binding mismatch/);
  assert.throws(()=>fx.sqlite.createSQLiteCommandEngine({...fx.plan,id:'unbound'},fx.commands,fx.db),/Command\/read-plan binding mismatch/);
});

test('abrupt writer exit after durable commit and before acknowledgement still replays the exact response once',async()=>{
  const fx=await fixture('catalog');
  const runtime=pathToFileURL(join(fx.output,'command-sqlite.mjs')).href;
  const code=[
    'import {createSQLiteCommandEngine} from '+JSON.stringify(runtime)+';',
    'const engine=createSQLiteCommandEngine('+[fx.plan,fx.commands,fx.db].map(value=>JSON.stringify(value)).join(',')+');',
    'const result=engine.run('+[actor,'reserve_units',stock()].map(value=>JSON.stringify(value)).join(',')+');',
    'if (!result.ok) process.exit(2);',
    "process.kill(process.pid,'SIGKILL');",
  ].join('\n');
  const crashed=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',timeout:7000});
  assert.equal(crashed.signal,'SIGKILL',crashed.stderr);
  assert.equal(crashed.stdout,'');
  assert.deepEqual(dbFacts(fx.db,'product'),{receipts:1,revs:[0,0,0,0,0,1]});
  const user=credentials(actor)[0], server=launch(fx,[user]);
  try{
    const port=await portOf(server);
    const retry=await send(port,'/commands/reserve_units',stock(),user.token);
    assert.deepEqual(retry,{status:200,bytes:'{"ok":true,"id":"h","revision":1,"record":{"on_hand":3,"sku":"h"}}'});
    assert.deepEqual(dbFacts(fx.db,'product'),{receipts:1,revs:[0,0,0,0,0,1]});
  }finally{await stop(server);}
});

test('current authority precedes a retained receipt even after a trusted synthetic ownership change',async()=>{
  const fx=await fixture('crm');
  const old=fx.sqlite.createSQLiteCommandEngine(fx.plan,fx.commands,fx.db);
  try {assert.equal(old.run(rep,'revise_opportunity',crm()).ok,true);}
  finally {old.close();}
  const db=new DatabaseSync(fx.db);
  const storage=value=>Buffer.from(value,'utf16le').swap16();
  try{
    const changed=db.prepare('UPDATE "pac_q_data_opportunity" SET "owner"=? WHERE "workspace"=? AND "id"=?')
      .run(storage('mira'),storage('alpha'),storage('o1'));
    assert.equal(changed.changes,1);
  }finally{db.close();}
  const reopened=fx.sqlite.createSQLiteCommandEngine(fx.plan,fx.commands,fx.db);
  try{
    assert.deepEqual(reopened.run(rep,'revise_opportunity',crm()),bad('COMMAND_DENIED'));
    assert.deepEqual(reopened.revision(rep,'revise_opportunity',{id:'o1'}),bad('COMMAND_DENIED'));
    assert.deepEqual(reopened.revision({...rep,id:'mira'},'revise_opportunity',{id:'o1'}),{ok:true,id:'o1',revision:1});
    assert.equal(dbFacts(fx.db,'opportunity').receipts,1);
  }finally{reopened.close();}
});

test('real Chromium drives both generated scoped-revision/write/read paths via live loopback', {skip:!process.env.PAC_CHROME},async t=>{
  const {PAC_CHROME,PAC_PLAYWRIGHT}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  const browser=await chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15000,args:['--disable-gpu','--disable-background-networking']});
  try {
    for(const kind of ['catalog','crm']){
      const fx=await fixture(kind);
      const [writeAuthority,denied]=kind==='catalog'?credentials(actor,buyer):credentials(rep,manager);
      const child=launch(fx,[writeAuthority,denied]);
      try{
        const port=await portOf(child),origin='http://127.0.0.1:'+port;
        const route=kind==='catalog'?'/commands/reserve_units':'/commands/revise_opportunity';
        const view=kind==='catalog'?'/queries/inventory':'/queries/pipeline';
        const payload=kind==='catalog'?stock():crm();
        const context=await browser.newContext();
        try{
          const unexpected=[];
          await context.route('**/*',r=>{
            if(r.request().url().startsWith(origin+'/'))return r.continue();
            unexpected.push(r.request().url());return r.abort();
          });
          const page=await context.newPage();
          assert.equal((await page.goto(origin+route)).status(),405); // document is on the real generated app origin
          const flow=await page.evaluate(async({route,view,payload,allow,deny})=>{
            async function call(path,body,token){
              const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)});
              return {status:res.status,bytes:await res.text()};
            }
            const before=await call(route+'/revision',{id:payload.id},allow);
            payload.revision=JSON.parse(before.bytes).revision;
            const applied=await call(route,payload,allow);
            const replay=await call(route,payload,allow);
            const unauthorized=await call(route,payload,deny);
            const after=await call(route+'/revision',{id:payload.id},allow);
            const readback=await call(view,{},allow);
            return {before,applied,replay,unauthorized,after,readback};
          },{route,view,payload,allow:writeAuthority.token,deny:denied.token});
          assert.equal(flow.applied.status,200);
          assert.deepEqual(flow.replay,flow.applied);
          assert.equal(flow.unauthorized.status,403);
          assert.equal(result(flow.before).revision,0);
          assert.equal(result(flow.after).revision,1);
          const row=result(flow.readback).items.find(item=>item.id===payload.id);
          assert.equal(kind==='catalog'?row.quantity:row.label,kind==='catalog'?3:'Field trial');
          assert.deepEqual(unexpected,[]);
          t.diagnostic(JSON.stringify({browser:browser.version(),domain:kind,revision:true,
            liveLoopbackCommand:true,scopedDenial:true,exactReplay:true,queryReadback:true,nonLoopbackRequests:0}));
        }finally{await context.close();}
      }finally{await stop(child);}
    }
  }finally{await browser.close();}
});
