// Authored synthetic fixtures and build proof only; none of this module ships in generated servers.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {repo,sha,launch} from './view-fixture-helpers.mjs';
const raw=path=>readFileSync(resolve(repo,path));
const read=path=>JSON.parse(raw(path));
const layer='packages/pac-appgen/create-fixtures/';
const profile='packages/pac-compiler/query-fixtures/';
const eshop='references/eshopondapr/';
const rid='packages/pac-appgen/view-fixtures/';
const noOrder='purchase_order', contact='contact';
export const actor={
  catalog:{id:'mina_fixture',role:'buyer',tenant:'north'},
  crm:{id:'ana',role:'representative',tenant:'alpha'}
};
const permits={
  catalog:{create_stock_order:{
    roles:['buyer'],records:{item:{entity:'product',scope:{kind:'tenant'},fields:['on_hand']}},
    create:{entity:noOrder,owner:'buyer_id',fields:['item_id','status','units']},
    links:[{field:'item_id',record:'item',key:'sku'}],data:'synthetic'
  }},
  crm:{create_account_contact:{
    roles:['representative'],records:{account:{entity:'account',scope:{kind:'owner',field:'owner'},fields:[]}},
    create:{entity:contact,owner:'owner',fields:['account_id','name','note','status']},
    links:[{field:'account_id',record:'account',key:'id'}],data:'synthetic'
  }}
};
function configure(kind) {
  const typed=read(profile+kind+'.profile.json'), snapshot=read(profile+kind+'.snapshot.json');
  if(kind==='catalog'){
    typed.entities.product.access.buyer.read.push('on_hand');
    typed.entities.purchase_order={
      id:'id',tenant:'store',fields:{
        id:{type:'id'},store:{type:'id'},buyer_id:{type:'id'},item_id:{type:'id'},
        units:{type:'int',min:1,max:20},status:{type:'text',maxLength:24}
      },
      access:{buyer:{read:['id','item_id','units','status'],where:[{field:'buyer_id',actor:'id'}]}},
      relations:{item:{using:'item_id',entity:'product'}}
    };
    typed.queries.buyer_catalog={entity:'product',roles:['buyer'],
      select:{id:'sku',name:'name',price:'price',stock:'on_hand'},filter:{name:['prefix']},
      sort:['name'],order:[{field:'name',direction:'asc'}],maxPage:8};
    typed.queries.my_created_order={entity:noOrder,roles:['buyer'],
      select:{id:'id',quantity:'units',status:'status'},filter:{id:['eq']},maxPage:8};
    const names={h:'Summit Field Jacket',a:'Alpine Trail Cap',b:'Ridgeline Merino Cap',s:'Boulder Sleep Mat'};
    for(const row of snapshot.product)if(row.store==='north'){
      row.name=names[row.sku]??row.name;
      if(row.sku==='h'){row.on_hand=3;row.price=14500;}
    }
    snapshot.purchase_order=[];
  }else{
    typed.entities.account.fields.region={type:'text',maxLength:30};
    typed.entities.account.access.representative.read.push('region');
    typed.entities.contact={
      id:'id',tenant:'workspace',fields:{
        id:{type:'id'},workspace:{type:'id'},owner:{type:'id'},account_id:{type:'id'},
        name:{type:'text',maxLength:60},note:{type:'text',maxLength:120},status:{type:'text',maxLength:24}
      },
      access:{representative:{read:['id','account_id','name','note','status'],where:[{field:'owner',actor:'id'}]}},
      relations:{account:{using:'account_id',entity:'account'}}
    };
    typed.queries.accounts_for_contacts={entity:'account',roles:['representative'],
      select:{id:'id',company:'label',region:'region'},filter:{company:['prefix']},
      sort:['company'],order:[{field:'company',direction:'asc'}],maxPage:8};
    typed.queries.my_created_contact={entity:contact,roles:['representative'],
      select:{id:'id',name:'name',note:'note',status:'status'},filter:{id:['eq']},maxPage:8};
    for(const row of snapshot.account){
      row.region=row.workspace==='beta'?'Southern':'Northern';
      if(row.id==='shared'&&row.workspace==='alpha')row.label='Aster Energy';
    }
    snapshot.account.push({id:'third',workspace:'alpha',owner:'ana',label:'Dune Power',on_hold:false,region:'Central'});
    snapshot.contact=[];
  }
  return {typed,snapshot};
}
export function setupCreate(kind,edit=()=>{}){
  const folder=mkdtempSync(join(tmpdir(),'pac-create-test-')),output=join(folder,'out');
  mkdirSync(join(folder,'contracts'));
  function pin(path,input){
    const bytes=Buffer.isBuffer(input)?input:Buffer.from(JSON.stringify(input,null,2)+'\n');
    writeFileSync(join(folder,path),bytes,{flag:'wx'});
    return {path,sha256:sha(bytes)};
  }
  const shop=kind==='catalog';
  const root=shop?read(eshop+'ordering.pac.json'):{schema:'pac.compose/v1',
    app:{id:'crm_new_contacts',title:'Account contacts',description:'Independent synthetic contact workflow',initial:'draft',terminal:['reviewed']},imports:[]};
  const crm={schema:'pac.fragment/v1',roles:{representative:'Representative',manager:'Manager'},services:{pipeline:'Pipeline'},
    fields:{reviewed:{type:'boolean',initial:false,label:'Reviewed',owner:'pipeline'}},states:['draft','reviewed'],
    edges:[['draft','review','reviewed']],actions:{review:{label:'Review',service:'pipeline',
      roles:['manager'],input:{},checks:[],set:{reviewed:true},emit:'pipeline_reviewed'}}};
  if(shop)assert.deepEqual(root.imports,[pin('contracts/order-lifecycle.json',raw(eshop+'contracts/order-lifecycle.json'))]);
  else root.imports.push(pin('contracts/workflow.json',crm));
  const release=shop?read(eshop+'release-policy.json'):{profile:'synthetic_only',agentExecution:'off',
    effects:{review:{service:'pipeline',roles:['manager'],data:'synthetic'}}};
  release.commandEffects=structuredClone(permits[kind]);
  const state={...configure(kind),release,command:read(layer+kind+'.create.json'),view:read(layer+kind+'.view.json')};
  if(shop)state.view.collection.media=read(rid+'catalog/catalog.view.json').collection.media;
  edit(state);
  const references=[pin('contracts/read.json',state.typed),pin('contracts/create.json',state.command),
    pin('contracts/view.json',state.view),pin('contracts/DESIGN.md',raw(rid+kind+'/DESIGN.md'))]
    .map(entry=>({...entry,path:entry.path.split('/').at(-1)}));
  if(state.stale)references[1].sha256='0'.repeat(64);
  root.imports.push(pin('contracts/composed.json',{schema:'pac.fragment/v1',imports:references,
    ...(shop?{roles:{operator:'Inventory operator',visitor:'Visitor'}}:{})}));
  pin('app.pac.json',root);
  pin('release-policy.json',state.release);
  pin('scenarios.json',shop?raw(eshop+'scenarios.json'):
    [{name:'baseline independent workflow',steps:[['manager','review']],state:'reviewed',fields:{reviewed:true}}]);
  return {folder,output,snapshot:state.snapshot,build:()=>spawnSync(process.execPath,[
    resolve(repo,'packages/pac-appgen/build.mjs'),join(folder,'app.pac.json'),join(folder,'scenarios.json'),output
  ],{cwd:repo,encoding:'utf8',timeout:20000})};
}
export function builtCreate(kind,edit){
  const fixture=setupCreate(kind,edit),run=fixture.build();
  assert.equal(run.status,0,run.stderr);
  return fixture;
}
export const launchCreate=(kind,fixture=builtCreate(kind),options={})=>launch(kind,fixture,{actor:actor[kind],...options});
