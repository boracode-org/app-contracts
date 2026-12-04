import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileQueryProfile} from './query-profile.mjs';
import {compileQueryArtifacts} from './query-artifacts.mjs';
import {createQueryEngine} from './query-runtime.mjs';
import {createQueryFetchHandler} from './query-http.mjs';

const read = name => JSON.parse(readFileSync(new URL('./query-fixtures/'+name+'.json',import.meta.url),'utf8'));
const profiles = {catalog:read('catalog.profile'),crm:read('crm.profile')};
const snapshots = {catalog:read('catalog.snapshot'),crm:read('crm.snapshot')};
const engine = key => createQueryEngine(
  JSON.parse(compileQueryArtifacts(profiles[key]).artifacts['query-plan.json']),snapshots[key]);
const buyer = {id:'nora', tenant:'north', role:'buyer'};
const operator = {...buyer,role:'operator'};
const rep = {id:'ana',tenant:'alpha',role:'representative'};
const manager = {...rep,role:'manager'};
const inputError = {ok:false,code:'QUERY_INPUT'};
const queryDenied = {ok:false,code:'QUERY_DENIED'};
const ids = result => result.items.map(item => item.id);
const throwsCode = (fn,code) => assert.throws(fn,error=>error.code===code&&typeof error.path==='string');

test('catalog counts only buyer-eligible rows before pagination, with exact stable ties',()=>{
  const run = engine('catalog').run;
  const expected = {
    ok:true,items:[{id:'s',title:'Camp Mat',amount:2100,brand_name:'Trailworks'},
      {id:'a',title:'Cap',amount:1000,brand_name:'Trailworks'},
      {id:'b',title:'Cap',amount:1500,brand_name:'Trailworks'}],
    count:4,offset:0,limit:3,nextOffset:3
  };
  assert.deepEqual(run(buyer,'browse'),expected);
  assert.deepEqual(run(buyer,'browse',{offset:3}),{
    ok:true,items:[{id:'h',title:'Coat',amount:4500,brand_name:null}],
    count:4,offset:3,limit:3,nextOffset:null
  });
  assert.deepEqual(run(buyer,'browse',{offset:9}),{ok:true,items:[],count:4,offset:9,limit:3,nextOffset:null});
});

test('filter conjunction, inclusive fixed currency boundaries, and explicit descending sort',()=>{
  const run = engine('catalog').run;
  const result = run(buyer,'browse',{
    filters:[{field:'title',op:'prefix',value:'Cap'},{field:'amount',op:'gte',value:1000},
      {field:'amount',op:'lte',value:1500}],
    sort:[{field:'amount',direction:'desc'}],limit:1
  });
  assert.deepEqual(ids(result),['b']);
  assert.equal(result.count,2);
  assert.equal(result.nextOffset,1);
  assert.equal(run(buyer,'browse',{filters:[{field:'title',op:'prefix',value:'cap'}]}).count,0);
});

test('related row policy precedes projection, sorting, filtering and authorized count',()=>{
  const run = engine('catalog').run;
  const match = {filters:[{field:'brand_name',op:'eq',value:'Private release label'}]};
  assert.equal(run(buyer,'browse',match).count,0);
  assert.deepEqual(ids(run(operator,'browse',match)),['h']);
  for (const direction of ['asc','desc']) {
    assert.equal(run(buyer,'browse',{sort:[{field:'brand_name',direction}],offset:3}).items[0].id,'h');
  }
  const result=run({...buyer,tenant:'south'},'browse');
  assert.equal(result.count,1);
  assert.deepEqual(result.items,[{id:'a',title:'Cap',amount:99,brand_name:'South Outlet'}]);
});

test('operator inventory has booleans and bounded ints that buyers cannot read or query',()=>{
  const run = engine('catalog').run;
  const result = run(operator,'inventory',{
    filters:[{field:'quantity',op:'lte',value:2},{field:'publish_state',op:'eq',value:false}]
  });
  assert.deepEqual(result.items,[{id:'draft',title:'Cap',publish_state:false,quantity:0}]);
  assert.deepEqual(run(buyer,'inventory'),queryDenied);
  assert.deepEqual(run(buyer,'nonexistent'),queryDenied);
  assert.deepEqual(run(buyer,'browse',{filters:[{field:'on_hand',op:'eq',value:1}]}),inputError);
  assert.deepEqual(run(buyer,'browse',{sort:[{field:'quantity',direction:'asc'}]}),inputError);
});

test('CRM uses the same execution plan with conjunctions and actor-relative row policy',()=>{
  const run = engine('crm').run;
  const result = run(rep,'pipeline');
  assert.deepEqual(result.items,[
    {id:'o2',label:'Handoff',amount:305000,customer:null},
    {id:'o1',label:'Pilot',amount:205000,customer:'Orbit Works'}
  ]);
  assert.equal(result.count,2);
  assert.deepEqual(ids(run({...rep,id:'ben'},'pipeline')),['o3']);
  assert.deepEqual(ids(run(manager,'pipeline')),['o4','o3','o2']);
  assert.equal(run(manager,'pipeline').count,4);
  assert.deepEqual(ids(run({...manager,tenant:'beta'},'pipeline')),['o1']);
  assert.deepEqual(ids(run(rep,'my_accounts')),['shared']);
});

test('related target owner is enforced even when a rep owns the referring record',()=>{
  const run = engine('crm').run;
  const search = {filters:[{field:'customer',op:'prefix',value:'Cedar'}]};
  assert.deepEqual(ids(run(rep,'pipeline',search)),[]);
  assert.deepEqual(ids(run(manager,'pipeline',search)),['o3','o2']);
  const range = {filters:[{field:'amount',op:'gte',value:205000},{field:'amount',op:'lt',value:305000}]};
  assert.deepEqual(ids(run(rep,'pipeline',range)),['o1']);
});

test('no implicit identity or wildcard access; wrong-tenant valid principals see an empty page',()=>{
  const run = engine('crm').run;
  for (const actor of [undefined,null,{}, {...rep,tenant:''}, {...rep,id:42}, {...rep,role:'constructor'},
    {...rep,role:'superadmin'}, {...rep,admin:true},Object.create(rep)]) {
    assert.deepEqual(run(actor,'pipeline'),queryDenied);
  }
  assert.deepEqual(run({...rep,tenant:'unknown'},'pipeline'),{ok:true,items:[],count:0,offset:0,limit:3,nextOffset:null});
});

test('invalid caller shapes, sort logic, numeric coercions, bounds and unknown operators fail closed',()=>{
  const run = engine('catalog').run;
  for (const input of [
    null,[],{include:['store']},{tenant:'south'},{limit:0},{limit:4},{limit:'3'},{offset:10001},{offset:-1},
    {sort:null},{sort:[{field:'title',direction:'aside'}]},
    {sort:[{field:'title',direction:'asc'},{field:'title',direction:'desc'}]},
    {filters:Array(13).fill({field:'title',op:'prefix',value:'C'})},
    {filters:[{field:'title',op:'prefix',value:''}]},
    {filters:[{field:'title',op:'glob',value:'*'}]},
    {filters:[{field:'title',op:'toString',value:'C'}]},
    {filters:[{field:'amount',op:'gte',value:'1000'}]},
    {filters:[{field:'amount',op:'gte',value:1000.01}]},
    {filters:[{field:'amount',op:'gte',value:Number.MAX_SAFE_INTEGER+1}]},
    {filters:[{field:'amount',op:'gte',value:NaN}]},
    {filters:[{field:'amount',op:'gte',value:-1}]},
    {filters:[{field:'amount',op:'gte',value:1000,additional:'field'}]},
    {filters:[{field:[],op:'gte',value:1000}]},
    {filters:[{field:'brand_name',op:'eq',value:null}]}
  ]) assert.deepEqual(run(buyer,'browse',input),inputError,JSON.stringify(input));
});

test('physical insertion order never changes pagination or UTF-16 lexical comparison',()=>{
  const plan = compileQueryProfile(profiles.catalog);
  const ordered = structuredClone(snapshots.catalog);
  ordered.product[2].name='é';
  ordered.product[3].name='Z';
  const run = createQueryEngine(plan,ordered).run;
  const reverse = Object.fromEntries(Object.entries(ordered).map(([key,rows])=>[key,[...rows].reverse()]));
  const secondRun = createQueryEngine(plan,reverse).run;
  for (const options of [{offset:0,limit:2},{offset:2,limit:2},{sort:[],offset:3}])
    assert.deepEqual(run(buyer,'browse',options),secondRun(buyer,'browse',options));
  assert.deepEqual(ids(run(buyer,'browse')),['a','b','s']);
});

test('snapshot bounds and referential integrity reject malformed/foreign references and duplicate tenant keys',()=>{
  const plan = compileQueryProfile(profiles.catalog);
  for (const update of [
    s=>{s.product[1].sku=s.product[0].sku},
    s=>{s.product[1].price=-4},
    s=>{s.product[1].price=0.5},
    s=>{s.product[1].price='1000'},
    s=>{s.product[1].published=1},
    s=>{s.product[1].brand_id='missing'},
    s=>{s.product.at(-1).brand_id='atelier'},
    s=>{s.product[1].sku='  '},
    s=>{s.product[1].name='a'.repeat(65)},
    s=>{s.product[1].unknown='hidden'},
    s=>{s.product[1]={sku:'a'}},
    s=>{s.product=new Array(10_001).fill(s.product[1])}
  ]) {
    const snapshot=structuredClone(snapshots.catalog);
    update(snapshot);
    assert.throws(()=>createQueryEngine(plan,snapshot),/^Error: Invalid query snapshot$/);
  }
});

test('engine privately copies its complete snapshot and compiler plan',()=>{
  const plan=compileQueryProfile(profiles.catalog);
  const snapshot=structuredClone(snapshots.catalog);
  const run=createQueryEngine(plan,snapshot).run;
  const before=run(buyer,'browse');
  snapshot.product[1].price=7;
  snapshot.product[4].published=true;
  plan.queries[0].maxPage=99;
  before.items[0].title='tampered';
  assert.equal(run(buyer,'browse').limit,3);
  assert.equal(run(buyer,'browse').count,4);
  assert.equal(run(buyer,'browse').items[0].title,'Camp Mat');
});

test('author cannot name unknown operators, roles, fields, relationships or unsafe extra semantics',()=>{
  for (const [code,edit] of [
    ['SHAPE',s=>{s.queries.browse.rawSQL='test'}],
    ['SHAPE',s=>{s.entities.product.fields.price.function='test'}],
    ['FIELD_TYPE',s=>{s.entities.product.fields.price={type:'float'}}],
    ['CURRENCY',s=>{s.entities.product.fields.price.currency='usd'}],
    ['KEY_FIELDS',s=>{s.entities.product.tenant='name'}],
    ['NUMBER_BOUND',s=>{s.entities.product.fields.price.min=1e100}],
    ['UNKNOWN_RELATION_TARGET',s=>{s.entities.product.relations.brand.entity='unknown'}],
    ['RELATION_FIELD',s=>{s.entities.product.relations.brand.using='name'}],
    ['UNKNOWN_ENTITY',s=>{s.queries.browse.entity='unknown'}],
    ['QUERY_ROLES',s=>{s.queries.browse.roles.push('visitor')}],
    ['UNKNOWN_ROLE',s=>{s.entities.product.access.unknown={read:['sku'],where:[]}}],
    ['UNKNOWN_POLICY_FIELD',s=>{s.entities.product.access.buyer.where[0].field='undefined'}],
    ['POLICY_VALUE',s=>{s.entities.product.access.buyer.where[0].value='true'}],
    ['ACTOR_PREDICATE',s=>{s.entities.product.access.buyer.where[0]={field:'sku',actor:'tenant'}}],
    ['UNKNOWN_RELATION',s=>{s.queries.browse.select.brand_name='unknown.name'}],
    ['UNKNOWN_FIELD',s=>{s.queries.browse.select.brand_name='brand.unknown'}],
    ['FIELD_NOT_READABLE',s=>{s.queries.browse.select.brand_visible='brand.visible'}],
    ['FIELD_NOT_READABLE',s=>{s.queries.browse.select.stock='on_hand'}],
    ['KEY_NOT_READABLE',s=>{s.entities.product.access.buyer.read=['name','price']}],
    ['FILTER_ALIAS',s=>{s.queries.browse.filter.on_hand=['eq']}],
    ['FILTER_OPERATOR',s=>{s.queries.browse.filter.title=['toString']}],
    ['FILTER_OPERATOR',s=>{s.queries.browse.filter.amount=['prefix']}],
    ['FILTER_OPERATOR',s=>{s.queries.browse.filter.title=['eq','eq']}],
    ['SORT_NOT_ALLOWED',s=>{s.queries.browse.order[0].field='id'}],
    ['DUPLICATE_SORT',s=>{s.queries.browse.order.push({...s.queries.browse.order[0]})}],
    ['PAGE_BOUND',s=>{s.queries.browse.maxPage=101}]
  ]) {
    const source=structuredClone(profiles.catalog);
    edit(source);
    throwsCode(()=>compileQueryProfile(source),code);
  }
});

test('declaration map, grant, operator and role reordering emits byte-identical artifacts',()=>{
  const reversed = value => Array.isArray(value) ? value.map(reversed) :
    value !== null && typeof value === 'object' ?
      Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reversed(v)])) : value;
  for (const key of Object.keys(profiles)) {
    const source = reversed(profiles[key]);
    source.roles.reverse();
    for (const e of Object.values(source.entities)) {
      for (const access of Object.values(e.access)) {
        access.where.reverse();
        access.read.reverse();
      }
    }
    for (const query of Object.values(source.queries)) {
      query.roles.reverse();
      query.sort?.reverse();
      for (const filter of Object.values(query.filter??{})) filter.reverse();
    }
    assert.deepEqual(compileQueryArtifacts(source).artifacts,compileQueryArtifacts(profiles[key]).artifacts);
  }
});

test('real Fetch objects exercise generated API without network or caller-provided identity',async()=>{
  const handler=createQueryFetchHandler(engine('crm'),request=>request.headers.get('Authorization')==='Bearer test-only'?rep:null);
  const req=(path,body,header={})=>new Request('https://synthetic.invalid'+path,{
    method:'POST',body,headers:{'Content-Type':'application/json','Authorization':'Bearer test-only',...header}
  });
  const ok=await handler(req('/queries/pipeline',JSON.stringify({limit:1})));
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(ids(await ok.json()),['o2']);
  const forged=await handler(req('/queries/pipeline',JSON.stringify({actor:manager})));
  assert.equal(forged.status,400);
  assert.deepEqual(await forged.json(),inputError);
  const forgedHeader=await handler(req('/queries/pipeline','{}',{'X-Tenant':'beta','X-Role':'manager'}));
  assert.equal((await forgedHeader.json()).count,2);
  assert.equal((await handler(req('/queries/pipeline','invalid',{Authorization:'bad'}))).status,401);
  assert.equal((await handler(req('/queries/missing','{}'))).status,403);
  assert.equal((await handler(req('/queries/pipeline?tenant=beta','{}'))).status,400);
  assert.equal((await handler(req('/queries/pipeline','{}',{'Content-Type':'text/plain'}))).status,415);
  assert.equal((await handler(req('/queries/pipeline','invalid'))).status,400);
  assert.equal((await handler(req('/queries/pipeline',JSON.stringify('z'.repeat(20_000)),{'Content-Length':'3'}))).status,413);
  const otherMethod=await handler(new Request('https://synthetic.invalid/queries/pipeline'));
  assert.equal(otherMethod.status,405);
  assert.equal(otherMethod.headers.get('Allow'),'POST');
  assert.equal((await handler(req('/elsewhere','{}'))).status,404);
});

test('adapter fails closed if the trusted authentication service throws',async()=>{
  const handler=createQueryFetchHandler(engine('crm'),()=>{throw Error('internal service detail')});
  const result=await handler(new Request('https://synthetic.invalid/queries/pipeline',{method:'POST',body:'{}'}));
  assert.equal(result.status,503);
  assert.deepEqual(await result.json(),{ok:false,code:'AUTH_UNAVAILABLE'});
  assert.throws(()=>createQueryFetchHandler(engine('crm')),/authentication/);
});

test('generated OpenAPI surface uses only authorized aliases and fixed-currency typed schema',()=>{
  const {artifacts}=compileQueryArtifacts(profiles.catalog);
  const paths=JSON.parse(artifacts['query-openapi.json']).paths;
  assert.deepEqual(Object.keys(paths),['/queries/browse','/queries/inventory']);
  const browse=paths['/queries/browse'].post, inventory=paths['/queries/inventory'].post;
  assert.equal(browse['x-pac-host-auth-required'],true);
  assert.deepEqual(inventory['x-pac-roles'],['operator']);
  const req=browse.requestBody.content['application/json'].schema;
  assert.deepEqual(req.properties.sort.items.properties.field.enum,['amount','brand_name','title']);
  const shapes=req.properties.filters.items.oneOf.map(a=>a.properties);
  assert(!shapes.some(x=>x.field.const==='on_hand'||x.field.const==='store'));
  assert.equal(shapes.find(x=>x.field.const==='amount').value['x-pac-currency-minor-units'],'USD');
  const result=browse.responses[200].content['application/json'].schema.properties.items.items.properties;
  assert.deepEqual(result.brand_name,{anyOf:[{type:'string',maxLength:240},{type:'null'}]});
});

test('editing an invisible related row cannot alter any buyer read or ordering',()=>{
  const plan=compileQueryProfile(profiles.catalog);
  const original=structuredClone(snapshots.catalog);
  const changed=structuredClone(original);
  changed.brand.find(row=>row.id==='atelier').name='AAA Unreleased';
  changed.product.find(row=>row.sku==='draft').price=9999900;
  const before=createQueryEngine(plan,original).run,after=createQueryEngine(plan,changed).run;
  for (const input of [
    {},
    {offset:3},
    {filters:[{field:'brand_name',op:'eq',value:'AAA Unreleased'}]},
    {sort:[{field:'brand_name',direction:'asc'}],limit:1},
    {sort:[{field:'brand_name',direction:'desc'}],offset:1},
  ]) assert.deepEqual(after(buyer,'browse',input),before(buyer,'browse',input));
  const full={filters:[{field:'brand_name',op:'eq',value:'AAA Unreleased'}]};
  assert.equal(before(operator,'browse',full).count,0);
  assert.equal(after(operator,'browse',full).count,1);
});

test('Unicode length is counted in code points and amounts are immutable integer minor units',()=>{
  const source=structuredClone(profiles.catalog);
  source.entities.product.fields.name.maxLength=9;
  const snapshot=structuredClone(snapshots.catalog);
  snapshot.product[1].name='🍊'.repeat(9);
  snapshot.product[1].price=-0;
  const run=createQueryEngine(compileQueryProfile(source),snapshot).run;
  const value=run(buyer,'browse',{filters:[{field:'title',op:'prefix',value:'🍊'.repeat(9)}]});
  assert.equal(value.count,1);
  assert.strictEqual(value.items[0].amount,0);
  assert.equal(value.items[0].title,'🍊'.repeat(9));
  snapshot.product[1].name+='🍊';
  assert.throws(()=>createQueryEngine(compileQueryProfile(source),snapshot),/Invalid query snapshot/);
});

test('OpenAPI payload definitions independently validate actual adapter inputs and results',async()=>{
  const {default:Ajv2020}=await import('ajv/dist/2020.js');
  const ajv=new Ajv2020({strict:false,allErrors:true});
  for (const [key,actor,route,input] of [
    ['catalog',buyer,'browse',{filters:[{field:'title',op:'prefix',value:'Ca'}],limit:2}],
    ['crm',rep,'pipeline',{sort:[{field:'customer',direction:'desc'}],limit:3}]
  ]) {
    const spec=JSON.parse(compileQueryArtifacts(profiles[key]).artifacts['query-openapi.json']).paths['/queries/'+route].post;
    const request=ajv.compile(spec.requestBody.content['application/json'].schema);
    const output=ajv.compile(spec.responses[200].content['application/json'].schema);
    const badInput={...input,forged:'role'};
    assert.equal(request(input),true,JSON.stringify(request.errors));
    assert.equal(request(badInput),false);
    const handler=createQueryFetchHandler(engine(key),()=>actor);
    const response=await handler(new Request('https://synthetic.invalid/queries/'+route,{
      method:'POST',body:JSON.stringify(input),headers:{'Content-Type':'application/json'}
    }));
    assert.equal(response.status,200);
    const payload=await response.json();
    assert.equal(output(payload),true,JSON.stringify(output.errors));
    payload.items[0].tenant='secret';
    assert.equal(output(payload),false);
  }
});
