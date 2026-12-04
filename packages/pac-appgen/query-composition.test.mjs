import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const raw=relative=>readFileSync(resolve(repo,relative));
const read=path=>JSON.parse(readFileSync(path));
const emitted=(dir,...parts)=>import(pathToFileURL(resolve(dir,...parts)));
const fixtures='packages/pac-compiler/query-fixtures/';
const catalog=JSON.parse(raw(fixtures+'catalog.profile.json'));
const crm=JSON.parse(raw(fixtures+'crm.profile.json'));
const fragment='pac.fragment/v1';
const crmWorkflow={
  schema:fragment,roles:{representative:'Representative',manager:'Manager'},services:{pipeline:'Pipeline'},
  fields:{followups:{type:'integer',min:0,max:10,initial:0,label:'Follow-up count',owner:'pipeline'}},
  states:['draft','accepted','archived'],
  edges:[['draft','accept','accepted'],['draft','archive','archived'],['accepted','archive','archived']],
  actions:{
    accept:{label:'Accept opportunity',service:'pipeline',roles:['representative'],input:{},checks:[],set:{followups:1},emit:'opportunity_accepted'},
    archive:{label:'Archive opportunity',service:'pipeline',roles:['manager'],input:{},checks:[],set:{},emit:'opportunity_archived'}
  }
};
const crmVectors=[
  {name:'authorized opportunity follow-up',steps:[['representative','accept'],['manager','archive']],state:'archived',fields:{followups:1}},
  {name:'manager archive without follow-up',steps:[['manager','archive']],state:'archived',fields:{followups:0}}
];
const crmApp={id:'crm_pipeline',title:'CRM opportunity workflow',description:'Independent synthetic CRM workflow proof.',initial:'draft',terminal:['archived']};
const eShopRoles={operator:'Inventory read operator',visitor:'Visitor without a query allowance'};
function setup(kind,configure=()=>{}) {
  const folder=mkdtempSync(join(tmpdir(),'pac-compose-query-test-'));
  mkdirSync(join(folder,'contracts'));
  function put(rel,data) {
    const bytes=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data,null,2)+'\n');
    writeFileSync(join(folder,rel),bytes,{flag:'wx'});
    return {path:rel,sha256:sha(bytes)};
  }
  const shop='references/eshopondapr/';
  const root=kind==='catalog'?JSON.parse(raw(shop+'ordering.pac.json')):{schema:'pac.compose/v1',app:crmApp,imports:[]};
  let profile;
  if(kind==='catalog') {
    const pin=put('contracts/order-lifecycle.json',raw(shop+'contracts/order-lifecycle.json'));
    assert.deepEqual(root.imports,[pin]); // keep the exact source-pinned app core
    profile=put('contracts/read-profile.json',raw(fixtures+'catalog.profile.json'));
    put('release-policy.json',raw(shop+'release-policy.json'));
    put('scenarios.json',raw(shop+'scenarios.json'));
  }else{
    root.imports.push(put('contracts/workflow.json',crmWorkflow));
    profile=put('contracts/read-profile.json',raw(fixtures+'crm.profile.json'));
    put('scenarios.json',crmVectors);
    put('release-policy.json',{profile:'synthetic_only',agentExecution:'off',effects:
      Object.fromEntries(Object.entries(crmWorkflow.actions).map(([name,val])=>[name,{service:val.service,roles:val.roles,data:'synthetic'}]))});
  }
  const shell={schema:fragment,imports:[{...profile,path:'read-profile.json'}],...(kind==='catalog'?{roles:{...eShopRoles}}:{})};
  configure({root,shell,put,profile});
  root.imports.push(put('contracts/composed-read.json',shell));
  put('app.pac.json',root);
  const output=join(folder,'output');
  const build=()=>spawnSync(process.execPath,[
    resolve(repo,'packages/pac-appgen/build.mjs'),
    join(folder,'app.pac.json'),join(folder,'scenarios.json'),output
  ],{encoding:'utf8',cwd:repo,timeout:15000});
  return {folder,output,build,profile};
}
function verifiedBuild(kind,configure) {
  const fixture=setup(kind,configure);
  const result=fixture.build();
  assert.equal(result.status,0,result.stderr);
  return fixture;
}
const buyer={id:'nora',tenant:'north',role:'buyer'};
const operator={...buyer,role:'operator'};
const rep={id:'ana',tenant:'alpha',role:'representative'};
const manager={...rep,role:'manager'};
const error=(r,code)=>assert.deepEqual(r,{ok:false,code});
const keys=r=>r.items.map(item=>item.id);
function outputTest(dir) {
  const {NODE_TEST_CONTEXT:parentTestContext,...env}=process.env;
  const result=spawnSync(process.execPath,['--test','--test-reporter=tap',join(dir,'machine.test.mjs'),join(dir,'app.test.mjs')],
    {encoding:'utf8',timeout:15000,env});
  assert.equal(result.status,0,result.stdout+result.stderr);
  return Number(/tests (\d+)/.exec(result.stdout)[1]);
}
async function provide(fixture,kind,snapshot) {
  const {output,folder}=fixture;
  const db=join(folder,'queries.db');
  const plan=read(join(output,'query-plan.json'));
  const sqlite=await emitted(output,'query-sqlite.mjs');
  const portable=await emitted(output,'query-runtime.mjs');
  if(!snapshot)snapshot=JSON.parse(raw(fixtures+kind+'.snapshot.json'));
  sqlite.createSQLiteQueryFixture(plan,snapshot,db);
  return {sqlite,portable,db,plan,snapshot};
}

test('eShop and CRM compile through the identical pinned appgen entry point and emit unified query artifacts',()=>{
  const results=[];
  for(const kind of ['catalog','crm']) {
    const {output,profile}=verifiedBuild(kind);
    const apps=read(join(output,'app.generated.json'));
    const provenance=read(join(output,'composition.json'));
    const manifest=read(join(output,'artifact-manifest.json'));
    const queryApi=read(join(output,'query-openapi.json'));
    const fullApi=read(join(output,'openapi.json'));
    const plan=read(join(output,'query-plan.json'));
    assert.equal(plan.id,apps.machine.id);
    assert.equal(plan.entities.length,2);
    assert.equal(plan.queries.length,2);
    assert.equal(provenance.queryProfiles[0].sha256,profile.sha256);
    assert.equal(provenance.queryProfiles[0].path,profile.path);
    assert(provenance.imports.some(p=>p.path===profile.path&&p.sha256===profile.sha256));
    assert.deepEqual(manifest.composition,provenance);
    assert.equal(manifest.queryProfile.sha256,sha(readFileSync(join(output,'query-plan.json'))));
    assert.equal(fullApi.components.securitySchemes.queryToken.scheme,'bearer');
    for(const path of Object.keys(queryApi.paths)) {
      assert.deepEqual(fullApi.paths[path].post.security,[{queryToken:[]}]);
      assert.deepEqual(queryApi.paths[path].post.requestBody,fullApi.paths[path].post.requestBody);
    }
    assert(fullApi.paths['/api/state']);
    for(const name of ['query-plan.json','query-openapi.json','query-runtime.mjs','query-http.mjs','query-sqlite.mjs','query-host.mjs'])
      assert(manifest.outputs.includes(name)&&existsSync(join(output,name)));
    results.push(outputTest(output));
  }
  assert.deepEqual(results,[75,13]);
});

test('multi-profile composition has explicit combined roles and no duplicate authored references',()=>{
  const fixture=verifiedBuild('catalog',({shell,put})=>{
    const pin=put('contracts/additional-read.json',raw(fixtures+'crm.profile.json'));
    shell.imports.push({...pin,path:'additional-read.json'});
    shell.roles={...shell.roles,representative:'Representative',manager:'Manager'};
  });
  const manifest=read(join(fixture.output,'artifact-manifest.json'));
  assert.deepEqual(manifest.queryProfile.entities,['account','brand','opportunity','product']);
  assert.deepEqual(manifest.queryProfile.queries,['browse','inventory','my_accounts','pipeline']);
  assert.deepEqual(manifest.composition.queryProfiles.map(x=>x.id),['reference_catalog','reference_crm']);
});

test('stale pins, undeclared roles, duplicate profile/entity/query IDs and API operation collisions fail before output',()=>{
  const append=(shell,put,data)=>{
    const pin=put('contracts/extra.json',data);
    shell.imports.push({...pin,path:'extra.json'});
  };
  for (const [expected,configure] of [
    ['import hash mismatch',({shell})=>{shell.imports[0].sha256='a'.repeat(64)}],
    ['Query role not declared',({shell})=>{delete shell.roles.visitor}],
    ['Duplicate query profile',({shell,put})=>{append(shell,put,catalog)}],
    ['Duplicate imported entities.brand',({shell,put})=>{append(shell,put,{...catalog,id:'new_read'})}],
    ['Duplicate imported queries.browse',({shell,put})=>{
      shell.roles={...shell.roles,representative:'Representative',manager:'Manager'};
      append(shell,put,{...crm,queries:{browse:crm.queries.pipeline,my_accounts:crm.queries.my_accounts}});
    }],
    ['Query API operation collision: submit_order',({shell,put})=>{
      shell.imports=[];
      append(shell,put,{...catalog,queries:{submit_order:catalog.queries.browse,inventory:catalog.queries.inventory}});
    }],
    ['Invalid query profile',({shell,put})=>{
      shell.imports=[];
      append(shell,put,{...catalog,graphql:{permissions:'unimplemented'}});
    }],
    ['Invalid query profile',({shell,put})=>{
      shell.imports=[];
      append(shell,put,{...catalog,imports:[]});
    }]
  ]) {
    const fixture=setup('catalog',configure);
    const result=fixture.build();
    assert.notEqual(result.status,0,expected);
    assert(result.stderr.includes(expected),result.stderr);
    assert.equal(existsSync(fixture.output),false,expected);
  }
});

test('SQLite and portable plans match for both app contracts across policy, denial, selection, count and page',async()=>{
  const roster={
    catalog:[buyer,operator,{...buyer,tenant:'south'},{...buyer,tenant:'missing'},
      {...buyer,role:'visitor'},{...operator,tenant:'south'},{...buyer,role:'manager'}],
    crm:[rep,manager,{...rep,id:'ben'},{...rep,tenant:'beta'},{...rep,tenant:'missing'},{...rep,role:'buyer'}]
  };
  const shared=[undefined,{},null,{limit:0},{limit:1},{limit:2,offset:1},{offset:10},{sort:[]},
    {sort:[{field:'id',direction:'asc'}]},{filters:[{field:'hidden',op:'eq',value:true}]},
    {filters:[{field:'amount',op:'gte',value:1500}]},{filters:[{field:'amount',op:'gte',value:'1500'}]},
    {filters:[{field:'amount',op:'gte',value:1500.01}]},{filters:[{field:'amount',op:'gte',value:0}]},
    {filters:[{field:'amount',op:'gte',value:0},{field:'amount',op:'lt',value:3000}]},
    {sort:[{field:'amount',direction:'desc'}]},{sort:[{field:'amount',direction:'asc'}]},
    {actor:manager},{offset:-1},{filters:[{field:'amount',op:'unsupported',value:0}]}];
  const specific={
    catalog:[
      {filters:[{field:'title',op:'prefix',value:'Cap'}]},{filters:[{field:'title',op:'prefix',value:"C' literal text"}]},
      {filters:[{field:'brand_name',op:'eq',value:'Private release label'}]},
      {sort:[{field:'brand_name',direction:'asc'}]},{sort:[{field:'brand_name',direction:'desc'}]},
      {filters:[{field:'publish_state',op:'eq',value:false}]},{sort:[{field:'quantity',direction:'desc'}]},
    ],
    crm:[
      {filters:[{field:'customer',op:'prefix',value:'Cedar'}]},
      {filters:[{field:'customer',op:'prefix',value:'Orbit'}]},
      {filters:[{field:'customer',op:'prefix',value:'South'}]},
      {sort:[{field:'customer',direction:'asc'}]},{sort:[{field:'customer',direction:'desc'}]},
      {filters:[{field:'company',op:'prefix',value:'Cedar'}]},
    ]
  };
  let comparisons=0;
  for(const kind of ['catalog','crm']) {
    const fixture=verifiedBuild(kind);
    const {sqlite,portable,db,plan,snapshot}=await provide(fixture,kind);
    const embedded=portable.createQueryEngine(plan,snapshot);
    const stored=sqlite.createSQLiteQueryEngine(plan,db);
    try {
      for(const actor of roster[kind]) for (const name of [...plan.queries.map(q=>q.name),'missing'])
        for (const input of [...shared,...specific[kind]]) {
          assert.deepEqual(stored.run(actor,name,input),embedded.run(actor,name,input),
            JSON.stringify({kind,actor,name,input}));
          comparisons++;
        }
      if(kind==='catalog') {
        assert.deepEqual(keys(stored.run(buyer,'browse')),['s','a','b']);
        assert.equal(stored.run(buyer,'browse').count,4);
        assert.equal(stored.run(buyer,'browse',{offset:3}).items[0].brand_name,null);
        error(stored.run(buyer,'inventory'),'QUERY_DENIED');
      } else {
        assert.deepEqual(stored.run(rep,'pipeline').items.map(x=>[x.id,x.customer]),[['o2',null],['o1','Orbit Works']]);
        assert.deepEqual(keys(stored.run(manager,'pipeline')),['o4','o3','o2']);
        assert.equal(stored.run(manager,'pipeline').count,4);
      }
    } finally { stored.close(); }
    const reopened=sqlite.createSQLiteQueryEngine(plan,db);
    try {assert.deepEqual(reopened.run(roster[kind][0],plan.queries[0].name),embedded.run(roster[kind][0],plan.queries[0].name));}
    finally {reopened.close();}
    assert.throws(()=>sqlite.createSQLiteQueryFixture(plan,snapshot,db),/EEXIST/);
    assert.throws(()=>sqlite.createSQLiteQueryEngine({...plan,id:'other'},db),/binding mismatch/);
  }
  assert.equal(comparisons,1035);
});

test('SQLite and portable text matching preserve JS code units, including a NUL and a lone surrogate',async()=>{
  const fixture=verifiedBuild('catalog');
  const snapshot=JSON.parse(raw(fixtures+'catalog.snapshot.json'));
  const names=['\u0000pilot','\uD800x','🍊','\uFFFDp'];
  for(const [index,name] of names.entries())snapshot.product[index].name=name;
  const {sqlite,portable,db,plan}=await provide(fixture,'catalog',snapshot);
  const embedded=portable.createQueryEngine(plan,snapshot);
  const stored=sqlite.createSQLiteQueryEngine(plan,db);
  try {
    for(const name of names)for(const op of ['prefix']) {
      const input={filters:[{field:'title',op,value:name.slice(0,1)}]};
      assert.deepEqual(stored.run(buyer,'browse',input),embedded.run(buyer,'browse',input));
      assert.equal(stored.run(buyer,'browse',input).count,1);
    }
    for(const direction of ['asc','desc']) {
      const input={sort:[{field:'title',direction}]};
      assert.deepEqual(stored.run(buyer,'browse',input),embedded.run(buyer,'browse',input));
    }
  } finally { stored.close(); }
});

function getPort(child) {
  return new Promise((resolvePort,reject)=>{
    let output='',messages='';
    const timer=setTimeout(()=>reject(Error('Generated server did not start')),10000);
    const done=(callback,data)=>{clearTimeout(timer);callback(data);};
    child.stderr.on('data',part=>{messages+=part});
    child.stdout.on('data',part=>{
      output+=part;
      const line=output.split('\n')[0];
      if(output.includes('\n')) {
        try {done(resolvePort,JSON.parse(line).port);}catch(error){done(reject,error);}
      }
    });
    child.once('error',error=>done(reject,error));
    child.once('exit',()=>done(reject,Error(messages)));
  });
}
function launch(dir,environment) {
  return spawn(process.execPath,[join(dir,'server.mjs')],{
    env:{PATH:process.env.PATH,PAC_APP_TOKENS:JSON.stringify(Object.fromEntries(
      Object.keys(read(join(dir,'app.generated.json')).roles).map(role=>[role,randomBytes(24).toString('hex')]),
    )),...environment},stdio:['ignore','pipe','pipe']
  });
}
async function close(child){
  if(child.exitCode!==null)return;
  const ended=new Promise(res=>child.once('exit',res));
  child.kill('SIGTERM');
  await ended;
}
const fixtureToken=actor=>({...actor,token:randomBytes(24).toString('hex')});
async function request(port,path,body,credential,extra={}) {
  const response=await fetch('http://127.0.0.1:'+port+path,{
    method:'POST',headers:{'Content-Type':'application/json',...(credential?{authorization:'Bearer '+credential.token}:{}),...extra},
    body:JSON.stringify(body),signal:AbortSignal.timeout(3000)
  });
  return [response.status,await response.json()];
}

test('generated loopback app servers really serve both SQL profiles behind bound credentials and tenant isolation',async()=>{
  for(const kind of ['catalog','crm']) {
    const fixture=verifiedBuild(kind);
    const {db}=await provide(fixture,kind);
    const dbBefore=sha(readFileSync(db));
    const [baseActor,staffActor,otherActor]=kind==='catalog'?[buyer,operator,{...buyer,tenant:'south'}]:[rep,manager,{...rep,tenant:'beta'}];
    const [base,staff,other]=[baseActor,staffActor,otherActor].map(fixtureToken);
    const credentials=[base,staff,other];
    const child=launch(fixture.output,{PAC_QUERY_DB:db,PAC_QUERY_PRINCIPALS:JSON.stringify(credentials)});
    try {
      const port=await getPort(child);
      const path=kind==='catalog'?'/queries/browse':'/queries/pipeline';
      assert.deepEqual(await request(port,path,{},null),[401,{ok:false,code:'AUTH_REQUIRED'}]);
      const [ok,result]=await request(port,path,{limit:2},base);
      assert.equal(ok,200);
      assert.equal(result.count,kind==='catalog'?4:2);
      assert.deepEqual(keys(result),kind==='catalog'?['s','a']:['o2','o1']);
      const [crossStatus,cross]=await request(port,path,{limit:2},other);
      assert.equal(crossStatus,200);
      assert.equal(cross.count,1);
      assert.deepEqual(keys(cross),kind==='catalog'?['a']:['o1']);
      assert.deepEqual(await request(port,path,{role:staff.role,tenant:other.tenant},base),
        [400,{ok:false,code:'QUERY_INPUT'}]);
      assert.deepEqual(await request(port,path,{limit:2},base,{'X-Role':staff.role,'X-Tenant':other.tenant}),[ok,result]);
      assert.deepEqual(await request(port,path+'?tenant='+other.tenant,{},base),[400,{ok:false,code:'QUERY_INPUT'}]);
      assert.deepEqual(await request(port,'/queries/missing',{},base),[403,{ok:false,code:'QUERY_DENIED'}]);
      if(kind==='catalog') {
        assert.deepEqual(await request(port,'/queries/inventory',{},base),[403,{ok:false,code:'QUERY_DENIED'}]);
        const [status,privatePage]=await request(port,'/queries/inventory',{},staff);
        assert.equal(status,200); assert.equal(privatePage.count,5);
      } else {
        const [status,privatePage]=await request(port,path,{},staff);
        assert.equal(status,200);assert.equal(privatePage.count,4);
      }
    }finally{await close(child);}
    assert.equal(sha(readFileSync(db)),dbBefore);
  }
});

test('unbound generated query routes deny service; plan integrity mismatches prevent startup',async()=>{
  const fixture=verifiedBuild('crm');
  const child=launch(fixture.output,{});
  try{
    const port=await getPort(child);
    assert.deepEqual(await request(port,'/queries/pipeline',{},null),[503,{ok:false,code:'QUERY_STORE_UNAVAILABLE'}]);
  } finally { await close(child); }
  const manifestFile=join(fixture.output,'artifact-manifest.json');
  const manifest=read(manifestFile);
  manifest.queryProfile.sha256='b'.repeat(64);
  writeFileSync(manifestFile,JSON.stringify(manifest));
  const bad=launch(fixture.output,{});
  try {await assert.rejects(getPort(bad),/Generated query-plan integrity mismatch/);}
  finally {await close(bad);}
});

test('changing hidden source and related data cannot change any buyer SQLite page, count or sort',async()=>{
  const fixture=verifiedBuild('catalog');
  const {sqlite,db,plan,snapshot}=await provide(fixture,'catalog');
  const edited=structuredClone(snapshot);
  edited.brand.find(brand=>brand.id==='atelier').name='AAA new private label';
  edited.product.find(product=>product.sku==='draft').name='AAA draft';
  const changed=join(fixture.folder,'changed.db');
  sqlite.createSQLiteQueryFixture(plan,edited,changed);
  const before=sqlite.createSQLiteQueryEngine(plan,db),after=sqlite.createSQLiteQueryEngine(plan,changed);
  try{
    for(const input of [
      {limit:1},{offset:2},
      {filters:[{field:'brand_name',op:'eq',value:'AAA new private label'}]},
      {filters:[{field:'title',op:'prefix',value:'AAA'}]},
      {sort:[{field:'brand_name',direction:'asc'}],limit:2},
      {sort:[{field:'title',direction:'desc'}],limit:2}
    ]) assert.deepEqual(before.run(buyer,'browse',input),after.run(buyer,'browse',input));
    const filter={filters:[{field:'brand_name',op:'eq',value:'AAA new private label'}]};
    assert.equal(before.run(operator,'browse',filter).count,0);
    assert.equal(after.run(operator,'browse',filter).count,1);
  }finally{before.close();after.close();}
});

test('read credentials require a bound database and do not give roles absent from the app',async()=>{
  const fixture=verifiedBuild('crm');
  const {db}=await provide(fixture,'crm');
  for(const [settings,expected] of [
    [{PAC_QUERY_DB:db},/requires a compiled plan, database, and explicit principals/],
    [{PAC_QUERY_DB:db,PAC_QUERY_PRINCIPALS:JSON.stringify([fixtureToken({...rep,role:'buyer'})])},/Invalid query principals/],
    [{PAC_QUERY_DB:db,PAC_QUERY_PRINCIPALS:JSON.stringify([fixtureToken(rep),fixtureToken(rep)])},/Invalid query principals/]
  ]) {
    const child=launch(fixture.output,settings);
    try {await assert.rejects(getPort(child),expected);}
    finally {await close(child);}
  }
});

test('stale query artifacts cannot leave a query endpoint active after rebuilding without imports',async()=>{
  const fixture=verifiedBuild('catalog');
  assert(existsSync(join(fixture.output,'query-plan.json')));
  const shop=resolve(repo,'references/eshopondapr');
  const baseline=spawnSync(process.execPath,[resolve(repo,'packages/pac-appgen/build.mjs'),
    join(shop,'ordering.pac.json'),join(shop,'scenarios.json'),fixture.output],{encoding:'utf8',timeout:15000});
  assert.equal(baseline.status,0,baseline.stderr);
  assert(existsSync(join(fixture.output,'query-plan.json'))); // stale files are deliberately not removed
  assert(!read(join(fixture.output,'artifact-manifest.json')).queryProfile);
  const tokens=Object.fromEntries(Object.keys(read(join(fixture.output,'app.generated.json')).roles)
    .map(role=>[role,randomBytes(24).toString('hex')]));
  const child=launch(fixture.output,{PAC_APP_TOKENS:JSON.stringify(tokens)});
  try {
    const port=await getPort(child);
    assert.deepEqual(await request(port,'/queries/browse',{},{token:tokens.buyer}),[404,{ok:false,code:'NOT_FOUND'}]);
  }finally{await close(child);}
});

test('real offline Chromium imports both composed app runtime artifacts', {skip:!process.env.PAC_CHROME}, t=>{
  const catalogBuild=verifiedBuild('catalog'),crmBuild=verifiedBuild('crm');
  const result=spawnSync(process.execPath,[resolve(repo,'packages/pac-compiler/query-browser-smoke.mjs'),
    catalogBuild.output,crmBuild.output],{encoding:'utf8',timeout:20000});
  assert.equal(result.status,0,result.stderr);
  const receipt=JSON.parse(result.stdout);
  assert.equal(receipt.ok,true);
  assert.equal(receipt.cases.length,8);
  t.diagnostic(JSON.stringify(receipt));
});
