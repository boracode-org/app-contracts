import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createQueryEngine} from '../packages/pac-compiler/query-runtime.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
const source=join(repo,'references/eshopondapr/realtime');
const work=mkdtempSync(join(tmpdir(),'pac-brand-contract-'));
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const write=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n');
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
function build(root,out){
  return spawnSync(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),
    join(root,'app.pac.json'),join(root,'scenarios.json'),out],{encoding:'utf8',timeout:15000});
}
function pins(root){
  const p=join(root,'contracts/composed.json'),c=read(p);
  c.imports.find(x=>x.path==='view.json').sha256=hash(join(root,'contracts/view.json'));
  write(p,c);
  const a=join(root,'app.pac.json'),r=read(a);
  r.imports.find(x=>x.path==='contracts/composed.json').sha256=hash(p);
  write(a,r);
}
const inventory=out=>readdirSync(out,{recursive:true,withFileTypes:true}).filter(x=>x.isFile())
  .map(x=>join(x.parentPath,x.name).slice(out.length+1)).sort().map(p=>[p,hash(join(out,p))]);

test('eShop brand catalog is reproducible and only authorized contract bindings drive navigation',()=>{
  const first=join(work,'a'), second=join(work,'b'), third=join(work,'c'), root=join(work,'source');
  for(const out of [first,second]){
    const r=build(source,out);
    assert.equal(r.status,0,r.stderr);
  }
  assert.deepEqual(inventory(first),inventory(second));
  const base=read(join(first,'pac.view.json'));
  assert.equal(base.collection.navigation.route,'/queries/buyer_brands');
  assert.equal(base.collection.navigation.labels.all,'All brands');
  assert.deepEqual(base.collection.navigation.additionalFacets.map(f=>f.match),['type_key']);
  assert.equal(base.collection.watch,'/subscriptions/buyer_catalog_live');

  cpSync(source,root,{recursive:true});
  const view=join(root,'contracts/view.json'),v=read(view);
  v.collection.navigation.labels.all='Browse every brand';
  v.collection.navigation.sorts.reverse();
  write(view,v);pins(root);
  const edited=build(root,third);
  assert.equal(edited.status,0,edited.stderr);
  const changed=read(join(third,'pac.view.json'));
  assert.equal(changed.collection.navigation.labels.all,'Browse every brand');
  assert.equal(changed.collection.navigation.sorts[0].direction,'desc');
  for(const file of ['query-plan.json','subscription-plan.json','pac-view.js','command-plan.json'])
    assert.equal(hash(join(first,file)),hash(join(third,file)),file);
  v.collection.navigation.additionalFacets[0].match='brand_key';
  v.collection.navigation.additionalFacets[0].query='buyer_brands';
  write(view,v);pins(root);
  const invalid=build(root,join(work,'invalid'));
  assert.notEqual(invalid.status,0);
  assert.match(invalid.stderr,/facets require distinct bindings/);
});

test('frozen sparse brand/type oracle agrees with generated SQLite and portable runtime',async()=>{
  const out=join(work,'oracle');
  const built=build(source,out);assert.equal(built.status,0,built.stderr);
  const plan=read(join(out,'query-plan.json'));
  const {createSQLiteQueryFixture,createSQLiteQueryEngine}=await import(pathToFileURL(join(out,'query-sqlite.mjs')));
  const namespace=(id,store,visible=true)=>({id,store,name:id,visible});
  const product=(sku,brand_id,type_id,price,store='north',published=true)=>({
    sku,brand_id,type_id,price,store,published,on_hand:1,name:sku
  });
  const data={
    brand:['a','b','hidden'].map(id=>namespace(id,'north',id!=='hidden')).concat(namespace('a','south')),
    product_type:['x','y','hidden'].map(id=>namespace(id,'north',id!=='hidden')).concat(namespace('x','south')),
    product:[
      product('a1','a','x',100),product('a2','a','x',100),product('a3','a','y',110),product('b1','b','x',90),
      product('unpublished','a','x',80,'north',false),product('hidden_type','a','hidden',80),
      product('hidden_brand','hidden','x',80),product('remote','a','x',80,'south')
    ],purchase_order:[],basket_line:[]
  };
  const path=join(work,'oracle.sqlite');createSQLiteQueryFixture(plan,data,path);
  const sql=createSQLiteQueryEngine(plan,path), portable=createQueryEngine(plan,data);
  const principal={id:'fixture',role:'buyer',tenant:'north'};
  const brand=value=>({field:'brand_key',op:'eq',value}), type=value=>({field:'type_key',op:'eq',value});
  const cases=[
    [[],['b1','a1','a2','a3']],[[brand('a')],['a1','a2','a3']],[[type('x')],['b1','a1','a2']],
    [[brand('a'),type('x')],['a1','a2']],[[type('x'),brand('a')],['a1','a2']],
    [[brand('b'),type('y')],[]],[[type('hidden')],[]],[[brand('hidden')],[]]
  ];
  try{
    for(const [filters,want] of cases)for(let offset=0;offset<Math.max(1,want.length);offset++){
      const args={filters,limit:1,offset,sort:[{field:'price',direction:'asc'}]};
      const result=sql.run(principal,'buyer_catalog',args);
      assert.deepEqual(result,portable.run(principal,'buyer_catalog',args));
      assert.equal(result.count,want.length);
      assert.deepEqual(result.items.map(x=>x.id),want.slice(offset,offset+1));
      assert.equal(result.nextOffset,offset+1<want.length?offset+1:null);
    }
  }finally{sql.close();}
});

test('basket activity predicate is compiled into the view and must be an allowed query filter',()=>{
  const path=join(work,'basket_source'),out=join(work,'basket_plan');
  cpSync(source,path,{recursive:true});
  const ok=build(path,out);assert.equal(ok.status,0,ok.stderr);
  assert.deepEqual(read(join(out,'basket.pac.view.json')).collection.predicates,[{field:'quantity',op:'gt',value:0}]);
  const file=join(path,'contracts/basket.view.json'),v=read(file);
  v.collection.predicates[0].op='lt';write(file,v);
  const p=join(path,'contracts/composed.json'),c=read(p);
  c.imports.find(x=>x.path==='basket.view.json').sha256=hash(file);write(p,c);pins(path);
  const failed=build(path,join(work,'bad_basket'));
  assert.notEqual(failed.status,0);assert.match(failed.stderr,/collection predicates require distinct typed query filters/);
});
