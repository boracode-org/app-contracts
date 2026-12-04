import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {built,setup,launch,read,sha} from './view-fixture-helpers.mjs';

const data={
  catalog:{
    heading:'Ready for the next order.',collection:'Field catalog',select:'Summit Field Jacket',
    label:'Awaiting order',action:'Reserve stock',success:'Stock reserved',search:'Find equipment',
    loading:'Checking live inventory…',empty:'No equipment matches that search.',failure:'Inventory could not load.'
  },
  crm:{
    heading:'Move the right deals forward.',collection:'My pipeline',select:'Aster Grid expansion',
    label:'Linked account',action:'Start engagement',success:'Engagement started',search:'Find an opportunity',
    loading:'Refreshing the pipeline…',empty:'No opportunities match that search.',failure:'The pipeline could not load.'
  }
};
function get(out,name){return readFileSync(join(out,name));}
test('one appgen build pins designs/view/read/atomic command, lowers different layouts, and reuses exact renderer bytes',()=>{
  const a=built('catalog'),b=built('crm');
  for(const [kind,fixture] of [['catalog',a],['crm',b]]){
    const plan=read(join(fixture.output,'pac.view.json'));
    const manifest=read(join(fixture.output,'artifact-manifest.json'));
    assert.equal(plan.labels.title,data[kind].heading);
    assert.equal(plan.layout.kind,kind==='catalog'?'cards':'split');
    assert.equal(manifest.viewProfile.sha256,sha(get(fixture.output,'pac.view.json')));
    assert.equal(manifest.viewProfile.themeSha256,sha(get(fixture.output,'pac.view-theme.css')));
    assert.equal(manifest.viewProfile.queryPlanSha256,manifest.queryProfile.sha256);
    assert.equal(manifest.viewProfile.commandPlanSha256,manifest.commandProfile.sha256);
    assert(manifest.composition.imports.some(row=>row.path==='contracts/DESIGN.md'));
    assert.equal(manifest.composition.viewProfile.design.path,'contracts/DESIGN.md');
    assert(manifest.composition.queryProfiles.length&&manifest.composition.commandProfiles.length);
    assert(manifest.outputs.includes('pac-view.js')&&manifest.outputs.includes('pac.view-tokens.json'));
  }
  assert(get(a.output,'pac-view.js').equals(get(b.output,'pac-view.js')));
  assert(get(a.output,'pac-view.css').equals(get(b.output,'pac-view.css')));
  assert(!get(a.output,'pac.view-theme.css').equals(get(b.output,'pac.view-theme.css')));
});

test('view compilation rejects bad design pins, bad projection/roles, unknown code and forged authority before artifacts',()=>{
  for(const [expect,edit] of [
    ['import hash mismatch',s=>{s.badPin=true;}],
    ['unresolved DESIGN.md pin',s=>{s.view.design='missing/DESIGN.md';}],
    ['collection query or page size',s=>{s.view.roles.push('visitor');}],
    ['collection record key',s=>{s.view.collection.id='name';}],
    ['representation',s=>{s.view.collection.fields[0].alias='unreadable';}],
    ['unsafe drawing asset',s=>{s.view.collection.media.assets.a=['https://invalid.local/path'];}],
    ['collection query or page size',s=>{s.view.collection.pageSize=1000;}],
    ['search must be',s=>{s.view.collection.search='price';}],
    ['requires an authorized atomic command',s=>{s.view.action.command='unapproved';}],
    ['scoped query binding',s=>{s.view.action.records.order.match.selection='price';}],
    ['scoped query binding',s=>{s.view.action.records.order.query='trade_catalog';}],
    ['typed source mismatch',s=>{s.view.action.input.qty.field='status';}],
    ['availability requires readable typed values',s=>{s.view.action.availability[0].field='hidden';}],
    ['layout',s=>{s.view.layout.breakpoint=100000;}],
    ['focus',s=>{s.view.focus.afterSelect='javascript';}],
    ['shape',s=>{s.view.useRawHTML=true;}],
    ['contrast',s=>{s.design=Buffer.from(s.design.toString().replaceAll('#FFFFFF','#883623'));}]
  ]){
    const fixture=setup('catalog',edit),r=fixture.build();
    assert.notEqual(r.status,0,expect);
    assert(r.stderr.toLowerCase().includes(expect.toLowerCase()),r.stderr);
    assert.equal(existsSync(fixture.output),false,expect);
  }
});

test('the generated host refuses a swapped view, CSS theme or runtime-plan binding',async()=>{
  for(const [file,edit,expect] of [
    ['pac.view.json',bytes=>Buffer.concat([bytes,Buffer.from(' ')]),/view artifact integrity mismatch/],
    ['pac.view-theme.css',bytes=>Buffer.concat([bytes,Buffer.from(' ')]),/view artifact integrity mismatch/],
    ['artifact-manifest.json',bytes=>{
      const meta=JSON.parse(bytes);meta.viewProfile.queryPlanSha256='0'.repeat(64);return JSON.stringify(meta);
    },/Invalid generated view binding/]
  ]){
    const fixture=built('catalog'),path=join(fixture.output,file);
    writeFileSync(path,edit(readFileSync(path)));
    await assert.rejects(launch('catalog',fixture),expect);
  }
});

const browserEnabled=!!process.env.PAC_CHROME;
async function browser(){
  const {PAC_CHROME,PAC_PLAYWRIGHT}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  return chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15000,args:['--disable-gpu','--disable-background-networking']});
}
async function pageFor(open,host,viewport){
  const context=await open.newContext({viewport,reducedMotion:'reduce'});
  const outside=[],errors=[];
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(url.startsWith(host.base+'/'))return route.continue();
    outside.push(url);return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(host.base);
  return {context,page,outside,errors};
}
async function signIn(page,kind,key) {
  await page.getByRole('heading',{name:data[kind].heading}).waitFor();
  await page.getByLabel('Workspace access key').fill(key);
  await page.getByRole('button',{name:kind==='catalog'?'Open catalog':'Open pipeline'}).click();
}
async function keyboard(page,locator) {
  await locator.focus();
  await page.keyboard.press('Enter');
}
async function capture(page,file,full=false) {
  const folder=process.env.PAC_VIEW_EVIDENCE;
  if(folder)await page.screenshot({path:join(folder,file+'.png'),fullPage:full,animations:'disabled'});
}
function dbState(host,kind) {
  const db=new DatabaseSync(host.store,{readOnly:true});
  const tables=kind==='catalog'?['product','purchase_order']:['account','opportunity'];
  try{
    return {receipts:db.prepare('SELECT count(*) AS n FROM pac_q_command_receipts').get().n,
      revs:tables.map(t=>db.prepare('SELECT sum("_pac_revision") AS n FROM pac_q_data_'+t).get().n)};
  }finally{db.close();}
}

test('desktop and phone use keyboard and generated authorized API for two real product view layouts', {skip:!browserEnabled},async t=>{
  const open=await browser();
  try{
    for(const kind of ['catalog','crm'])for(const viewport of [{width:1365,height:930},{width:390,height:844}]){
      const scenario=data[kind],host=await launch(kind);
      const {context,page,outside,errors}=await pageFor(open,host,viewport);
      const key=(viewport.width<500?'phone':'desktop')+'-'+kind;
      try{
        const attempts=[];
        const path=kind==='catalog'?'/commands/reserve_order':'/commands/promote_engagement';
        const commitViaLoss=kind==='catalog'&&viewport.width>500;
        await page.route('**'+path,async route=>{
          attempts.push(route.request().postDataJSON());
          if(commitViaLoss&&attempts.length===1){
            const result=await route.fetch();assert.equal(result.status(),200);
            await route.abort();
          }else await route.continue();
        });
        await signIn(page,kind,host.token);
        const record=page.getByRole('button',{name:'Inspect '+scenario.select});
        await record.waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement.id),'collection-search');
        const state=await page.evaluate(()=>({
          width:document.documentElement.clientWidth,contentWidth:document.documentElement.scrollWidth,
          hiddenHead:getComputedStyle(document.head).display,mainWidth:Math.round(document.querySelector('main').getBoundingClientRect().width),
          transition:getComputedStyle(document.querySelector('.card')??document.querySelector('.panel')).transitionDuration
        }));
        assert(state.contentWidth<=state.width,JSON.stringify(state));
        assert.equal(state.transition,'0s');
        assert.equal(state.hiddenHead,'none');
        assert(state.mainWidth<=Math.min(viewport.width,1320));
        if(kind==='catalog'&&viewport.width>500)await capture(page,'catalog-desktop-collection',true);
        if(viewport.width<500){await page.evaluate(()=>scrollTo(0,0));await capture(page,key+'-collection');}
        await keyboard(page,record);
        await page.waitForFunction(()=>document.activeElement.id==='detail-heading');
        const combo=page.getByLabel(scenario.label);
        await combo.waitFor();
        if(kind==='catalog') await combo.selectOption('SO-1042');
        else await page.getByLabel('Engagement note').fill('Pilot confirmed');
        const action=page.getByRole('button',{name:scenario.action,exact:true});
        await page.waitForFunction(label=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent===label&&!b.disabled),scenario.action);
        if(kind==='crm'&&viewport.width>500)await capture(page,'crm-desktop-review',true);
        await keyboard(page,action);
        if(commitViaLoss) {
          const retry=page.getByRole('button',{name:'Retry same request'});
          await retry.waitFor();
          assert.equal(dbState(host,kind).receipts,1);
          await keyboard(page,retry);
        }
        const receipt=page.getByRole('status',{name:scenario.success});
        await receipt.waitFor();
        await page.waitForFunction(()=>document.activeElement.classList.contains('receipt'));
        assert.deepEqual(dbState(host,kind),{receipts:1,revs:[1,1]});
        assert.equal(attempts.length,commitViaLoss?2:1);
        if(commitViaLoss)assert.deepEqual(attempts[0],attempts[1]);
        if(kind==='catalog'){
          assert.deepEqual(attempts[0].input,{qty:2});
          assert.equal(attempts[0].records.order.id,'SO-1042');
          assert.equal(attempts[0].records.item.id,'h');
          await page.getByRole('button',{name:'Inspect '+scenario.select}).getByText('2',{exact:true}).waitFor();
          await page.getByRole('option',{name:/Validated.*SO-1042/}).waitFor({state:'attached'});
        } else {
          assert.deepEqual(attempts[0].input,{memo:'Pilot confirmed'});
          assert.equal(attempts[0].records.account.id,'shared');
          await page.getByRole('button',{name:'Inspect Pilot confirmed'}).waitFor();
        }
        await page.getByText(kind==='catalog'?'This order is already validated or no longer awaiting allocation. Choose another order.':
          'Only a qualified opportunity on an unengaged account can start a new engagement.',{exact:true}).waitFor();
        assert.equal(await action.isDisabled(),true);
        const settledWidth=await page.evaluate(()=>document.documentElement.scrollWidth);
        assert(settledWidth<=state.width,JSON.stringify({viewport:state.width,settledWidth}));
        assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
        assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
        if(viewport.width<500){
          await receipt.scrollIntoViewIfNeeded();
          await capture(page,key+'-receipt');
        }else await capture(page,key+'-receipt',true);
        t.diagnostic(JSON.stringify({case:key,browser:open.version(),keyboard:true,receiptFocus:true,committedRows:2,exactRetry:commitViaLoss,nonLoopbackRequests:0,viewportWidth:state.width,documentWidth:state.contentWidth,settledWidth,mainWidth:state.mainWidth}));
      }finally{await context.close();await host.close();}
    }
  }finally{await open.close();}
});

test('real authorization errors, controllable loading and an empty query render product-specific copy', {skip:!browserEnabled},async()=>{
  const open=await browser(),host=await launch('catalog');
  try{
    {
      const {context,page}=await pageFor(open,host,{width:1024,height:760});
      try{
        const wrong='000000000000000000000000000000000000000000000000';
        await signIn(page,'catalog',wrong);
        const alert=page.getByRole('alert');
        await alert.waitFor();
        assert((await alert.textContent()).includes(data.catalog.failure));
        assert((await alert.textContent()).includes('access key was not accepted'));
      }finally{await context.close();}
    }
    {
      const {context,page}=await pageFor(open,host,{width:1024,height:760});
      let release;
      try{
        const pause=new Promise(res=>{release=res;});
        let first=true;
        await page.route('**/queries/trade_catalog',async route=>{
          if(first){first=false;await pause;}
          await route.continue();
        });
        await signIn(page,'catalog',host.token);
        await page.getByText(data.catalog.loading,{exact:true}).waitFor();
        release();
        await page.getByRole('button',{name:'Inspect '+data.catalog.select}).waitFor();
        const search=page.getByRole('searchbox',{name:data.catalog.search});
        await search.fill('No matching text');
        await page.keyboard.press('Enter');
        await page.getByText(data.catalog.empty,{exact:true}).waitFor();
        await page.getByRole('button',{name:'Clear search'}).click();
        await page.getByRole('button',{name:'Inspect '+data.catalog.select}).waitFor();
      }finally{release?.();await context.close();}
    }
  }finally{await host.close();await open.close();}
});

test('only changing view contract alters real layout, title, label and focus, not renderer, tokens or backend', {skip:!browserEnabled},async()=>{
  const baseline=built('catalog');
  const mutated=built('catalog',state=>{
    state.view.layout={kind:'split',density:'compact',breakpoint:900};
    state.view.labels.title='Compact allocation board';
    state.view.labels.collection='Allocation register';
    state.view.action.label='Confirm allocation';
    state.view.focus.afterSelect='selection';
  });
  for(const artifact of ['pac-view.js','pac-view.css','pac.view-tokens.json','query-plan.json','command-plan.json','server.mjs']){
    assert(get(baseline.output,artifact).equals(get(mutated.output,artifact)),artifact);
  }
  assert(!get(baseline.output,'pac.view.json').equals(get(mutated.output,'pac.view.json')));
  const origins=[baseline,mutated].map(f=>read(join(f.output,'composition.json')));
  const imported=origin=>origin.imports.filter(row=>['contracts/read.json','contracts/atomic.json','contracts/DESIGN.md'].includes(row.path));
  assert.deepEqual(imported(origins[0]),imported(origins[1]));
  const open=await browser(),host=await launch('catalog',mutated);
  try{
    const {context,page}=await pageFor(open,host,{width:1365,height:930});
    try{
      await page.getByRole('heading',{name:'Compact allocation board'}).waitFor();
      await page.getByLabel('Workspace access key').fill(host.token);
      await page.getByRole('button',{name:'Open catalog'}).click();
      await page.getByRole('heading',{name:'Allocation register'}).waitFor();
      await page.getByRole('table').waitFor();
      const row=page.getByRole('button',{name:'Inspect Summit Field Jacket'});
      await keyboard(page,row);
      await page.getByRole('button',{name:'Confirm allocation'}).waitFor();
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Inspect Summit Field Jacket');
      await capture(page,'catalog-contract-only-mutation',true);
    }finally{await context.close();}
  }finally{await host.close();await open.close();}
});
