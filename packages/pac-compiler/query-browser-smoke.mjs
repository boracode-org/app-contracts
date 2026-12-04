import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [catalog,crm]=process.argv.slice(2);
const {PAC_CHROME,PAC_PLAYWRIGHT}=process.env;
if (!catalog || !crm || !PAC_CHROME) throw Error('Usage: PAC_CHROME=/absolute/chrome [PAC_PLAYWRIGHT=/absolute/index.mjs] node query-browser-smoke.mjs CATALOG_OUTPUT CRM_OUTPUT');
const {chromium} = await import(PAC_PLAYWRIGHT ? pathToFileURL(PAC_PLAYWRIGHT) : 'playwright-core');
const assemble = async (directory, fixture) => ({
  runtime:await readFile(resolve(directory,'query-runtime.mjs'),'utf8'),
  http:await readFile(resolve(directory,'query-http.mjs'),'utf8'),
  plan:JSON.parse(await readFile(resolve(directory,'query-plan.json'),'utf8')),
  snapshot:JSON.parse(await readFile(new URL('./query-fixtures/'+fixture+'.snapshot.json',import.meta.url),'utf8')),
});
const packs={catalog:await assemble(catalog,'catalog'),crm:await assemble(crm,'crm')};
const browser=await chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15_000,args:['--disable-gpu','--disable-background-networking']});
try {
  const context=await browser.newContext({offline:true});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const result=await page.evaluate(async bundles=>{
    const load=source=>import(URL.createObjectURL(new Blob([source],{type:'text/javascript'})));
    const engines={};
    const handlers={};
    const actors={
      catalog:{id:'nora',tenant:'north',role:'buyer'},
      crm:{id:'ana',tenant:'alpha',role:'representative'}
    };
    for (const [label,fixture] of Object.entries(bundles)) {
      const {createQueryEngine}=await load(fixture.runtime);
      const {createQueryFetchHandler}=await load(fixture.http);
      engines[label]=createQueryEngine(fixture.plan,fixture.snapshot);
      handlers[label]=createQueryFetchHandler(engines[label],()=>actors[label]);
    }
    const http=async (label,route,body) => {
      const res=await handlers[label](new Request('https://synthetic.invalid/queries/'+route,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
      }));
      return [res.status,await res.json()];
    };
    return {
      catalog:await http('catalog','browse',{limit:2}),
      draftDenied:await http('catalog','inventory',{}),
      unapprovedSort:await http('catalog','browse',{sort:[{field:'quantity',direction:'asc'}]}),
      crm:await http('crm','pipeline',{}),
      relatedDenied:await http('crm','pipeline',{filters:[{field:'customer',op:'prefix',value:'Cedar'}]}),
      otherTenant:engines.crm.run({...actors.crm,tenant:'beta'},'pipeline',{}),
      authInjection:await http('crm','pipeline',{role:'manager'}),
      emptyWindow:await http('catalog','browse',{offset:10}),
    };
  },packs);
  assert.deepEqual(errors,[]);
  assert.equal(result.catalog[0],200);
  assert.deepEqual(result.catalog[1].items.map(x=>x.id),['s','a']);
  assert.equal(result.catalog[1].count,4);
  assert.equal(result.catalog[1].nextOffset,2);
  assert.deepEqual(result.draftDenied,[403,{ok:false,code:'QUERY_DENIED'}]);
  assert.deepEqual(result.unapprovedSort,[400,{ok:false,code:'QUERY_INPUT'}]);
  assert.equal(result.crm[0],200);
  assert.deepEqual(result.crm[1].items.map(x=>[x.id,x.customer]),[['o2',null],['o1','Orbit Works']]);
  assert.equal(result.relatedDenied[1].count,0);
  assert.deepEqual(result.otherTenant.items.map(x=>[x.id,x.customer]),[['o1','South Account']]);
  assert.deepEqual(result.authInjection,[400,{ok:false,code:'QUERY_INPUT'}]);
  assert.deepEqual(result.emptyWindow,[200,{ok:true,items:[],count:4,offset:10,limit:3,nextOffset:null}]);
  console.log(JSON.stringify({ok:true,browser:browser.version(),cases:Object.keys(result)}));
}finally{
  await browser.close();
}
