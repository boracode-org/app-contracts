// Test-side authored document composition/fixture materialization only; not installed in a generated app.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
export const repo=fileURLToPath(new URL('../../',import.meta.url));
const raw=file=>readFileSync(resolve(repo,file));
export const read=file=>JSON.parse(readFileSync(file));
const decode=file=>JSON.parse(raw(file));
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fixtures='packages/pac-appgen/view-fixtures/';
const prior='packages/pac-compiler/query-fixtures/';
const eshop='references/eshopondapr/';
const stageOrder='awaiting_stock_validation';
export const actors={
  catalog:{id:'fixture_op',tenant:'north',role:'operator'},
  crm:{id:'ana',tenant:'alpha',role:'representative'}
};
const policy={
  catalog:{reserve_order:{roles:['operator'],data:'synthetic',
    records:{
      item:{entity:'product',scope:{kind:'tenant'},fields:['on_hand']},
      order:{entity:'purchase_order',scope:{kind:'tenant'},fields:['status']}
    },bindings:[{from:'order',relation:'product',to:'item'}]}},
  crm:{promote_engagement:{roles:['representative'],data:'synthetic',
    records:{
      account:{entity:'account',scope:{kind:'owner',field:'owner'},fields:['engaged']},
      opportunity:{entity:'opportunity',scope:{kind:'owner',field:'owner'},fields:['stage','summary']}
    },bindings:[{from:'opportunity',relation:'account',to:'account'}]}}
};
function fixtureData(kind){
  const query=decode(prior+kind+'.profile.json'), snapshot=decode(prior+kind+'.snapshot.json');
  if(kind==='catalog'){
    query.entities.purchase_order={
      id:'id',tenant:'store',
      fields:{id:{type:'id'},store:{type:'id'},product_id:{type:'id'},status:{type:'text',maxLength:40},
        units:{type:'int',min:1,max:100000},can_validate:{type:'bool'}},
      access:{operator:{read:['id','product_id','status','units'],where:[{field:'can_validate',value:true}]}},
      relations:{product:{using:'product_id',entity:'product'}}
    };
    query.queries.trade_catalog={entity:'product',roles:['operator'],
      select:{id:'sku',name:'name',brand:'brand.name',price:'price',stock:'on_hand'},
      filter:{name:['prefix']},sort:['name'],order:[{field:'name',direction:'asc'}],maxPage:8};
    query.queries.reservable_orders={entity:'purchase_order',roles:['operator'],
      select:{id:'id',item:'product_id',quantity:'units',status:'status'},filter:{item:['eq']},maxPage:8};
    const names={h:'Summit Field Jacket',b:'Ridgeline Merino Cap',a:'Alpine Trail Cap',s:'Boulder Sleep Mat',draft:'Canyon Trail Quilt'};
    const prices={h:14500,b:3400,a:2800,s:6900,draft:9900};
    for(const row of snapshot.product)if(row.store==='north'){row.name=names[row.sku];row.price=prices[row.sku];}
    for(const row of snapshot.brand)if(row.id==='atelier')row.name='Juniper Works';
    snapshot.purchase_order=[
      {id:'SO-1042',store:'north',product_id:'h',status:stageOrder,units:2,can_validate:true},
      {id:'SO-1049',store:'north',product_id:'h',status:stageOrder,units:1,can_validate:true},
      {id:'SO-1091',store:'north',product_id:'h',status:stageOrder,units:1,can_validate:false}
    ];
  }else{
    query.entities.account.fields.engaged={type:'bool'};
    query.entities.account.access.representative.read.push('engaged');
    query.entities.opportunity.fields.stage={type:'text',maxLength:16};
    query.entities.opportunity.access.representative.read.push('stage','account_id');
    query.queries.engagement_pipeline={entity:'opportunity',roles:['representative'],
      select:{id:'id',label:'summary',amount:'value',stage:'stage',account:'account_id'},filter:{label:['prefix']},
      sort:['label'],order:[{field:'label',direction:'asc'}],maxPage:8};
    query.queries.engagement_accounts={entity:'account',roles:['representative'],
      select:{id:'id',company:'label',engaged:'engaged'},filter:{id:['eq']},maxPage:8};
    for(const row of snapshot.account){row.engaged=false;if(row.id==='shared'&&row.workspace==='alpha')row.label='Aster Energy';}
    const names={o1:'Aster Grid expansion',o2:'Cedar billing refresh',o3:'West field rollout',o4:'Archived pilot'};
    for(const row of snapshot.opportunity){row.stage='qualified';if(row.workspace==='alpha')row.summary=names[row.id];}
    snapshot.opportunity.push(...[
      ['o5','Dune site assessment',220000],
      ['o6','Hearth pilot renewal',150000],
      ['o7','Juniper rollout',420000],
      ['o8','Mosaic network upgrade',575000]
    ].map(([id,summary,value])=>({id,summary,value,owner:'ana',workspace:'alpha',active:true,account_id:'shared',stage:'qualified'})));
  }
  return {query,snapshot};
}
export function setup(kind,alter=()=>{}){
  const files=fixtures+kind+'/';
  const folder=mkdtempSync(join(tmpdir(),'pac-view-test-'));
  mkdirSync(join(folder,'contracts'));
  function pin(name,value){
    const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value,null,2)+'\n');
    writeFileSync(join(folder,name),bytes,{flag:'wx'});
    return {path:name,sha256:sha(bytes)};
  }
  const catalog=kind==='catalog';
  const root=catalog?decode(eshop+'ordering.pac.json'):{schema:'pac.compose/v1',
    app:{id:'crm_engagement',title:'Sales engagement',description:'Independent synthetic CRM engagement workflow',
      initial:'draft',terminal:['reviewed']},imports:[]};
  const crm={schema:'pac.fragment/v1',roles:{representative:'Representative',manager:'Manager'},
    services:{pipeline:'Pipeline'},fields:{reviewed:{type:'boolean',initial:false,label:'Reviewed',owner:'pipeline'}},
    states:['draft','reviewed'],edges:[['draft','review','reviewed']],
    actions:{review:{label:'Review',service:'pipeline',roles:['manager'],input:{},checks:[],set:{reviewed:true},emit:'pipeline_reviewed'}}};
  if(catalog)assert.deepEqual(root.imports,[pin('contracts/order-lifecycle.json',raw(eshop+'contracts/order-lifecycle.json'))]);
  else root.imports.push(pin('contracts/workflow.json',crm));
  const release=catalog?decode(eshop+'release-policy.json'):{profile:'synthetic_only',agentExecution:'off',
    effects:{review:{service:'pipeline',roles:['manager'],data:'synthetic'}}};
  release.commandEffects=policy[kind];
  const state={...fixtureData(kind),view:decode(files+kind+'.view.json'),design:raw(files+'DESIGN.md')};
  alter(state);
  const nested=[pin('contracts/read.json',state.query),pin('contracts/atomic.json',raw('packages/pac-appgen/atomic-fixtures/'+kind+'.atomic.json')),
    pin('contracts/view.json',state.view),pin('contracts/DESIGN.md',state.design)].map(entry=>({...entry,path:entry.path.split('/').at(-1)}));
  if(state.badPin)nested[3].sha256='0'.repeat(64);
  root.imports.push(pin('contracts/composed.json',{schema:'pac.fragment/v1',imports:nested,
    ...(catalog?{roles:{operator:'Inventory operator',visitor:'Visitor'}}:{})}));
  pin('app.pac.json',root);
  pin('release-policy.json',release);
  pin('scenarios.json',catalog?raw(eshop+'scenarios.json'):[{name:'workflow compatibility',steps:[['manager','review']],state:'reviewed',fields:{reviewed:true}}]);
  const output=join(folder,'out');
  return {folder,output,snapshot:state.snapshot,build:()=>spawnSync(process.execPath,[resolve(repo,'packages/pac-appgen/build.mjs'),
    join(folder,'app.pac.json'),join(folder,'scenarios.json'),output],{cwd:repo,encoding:'utf8',timeout:20000})};
}
export function built(kind,alter){
  const fixture=setup(kind,alter),result=fixture.build();
  assert.equal(result.status,0,result.stderr);
  return fixture;
}
export async function launch(kind,setup=built(kind),options={}){
  const store=options.store??join(setup.folder,'fixture.sqlite');
  const runtime=await import(pathToFileURL(join(setup.output,'command-sqlite.mjs')));
  if(!options.store)runtime.createSQLiteCommandFixture(read(join(setup.output,'query-plan.json')),read(join(setup.output,'command-plan.json')),setup.snapshot,store);
  const roles=Object.keys(read(join(setup.output,'app.generated.json')).roles);
  const token=options.token??randomBytes(24).toString('hex');
  const child=spawn(process.execPath,[join(setup.output,'server.mjs')],{env:{
    PATH:process.env.PATH,PAC_ENABLE_ENTITY_COMMANDS:'synthetic',PAC_QUERY_DB:store,
    PAC_QUERY_PRINCIPALS:JSON.stringify([{...(options.actor??actors[kind]),token},...(options.extraPrincipals??[])]),
    PAC_APP_TOKENS:JSON.stringify(Object.fromEntries(roles.map(role=>[role,randomBytes(24).toString('hex')])))
  },stdio:['ignore','pipe','pipe']});
  const port=await new Promise((resolve,reject)=>{
    let out='',err='';
    const timer=setTimeout(()=>reject(Error('Host timeout: '+err)),8000);
    const done=(fn,data)=>{clearTimeout(timer);fn(data);};
    child.stdout.on('data',chunk=>{
      out+=chunk;
      if(out.includes('\n'))try{done(resolve,JSON.parse(out.split('\n')[0]).port);}catch(e){done(reject,e);}
    });
    child.stderr.on('data',chunk=>{err+=chunk;});
    child.once('exit',()=>done(reject,Error(err)));
    child.once('error',e=>done(reject,e));
  });
  return {token,store,base:'http://127.0.0.1:'+port,async close(){
    if(child.exitCode!==null||child.signalCode!==null)return;
    await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});
  }};
}
