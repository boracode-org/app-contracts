import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {actor,launchCreate} from './create-fixture-helpers.mjs';
import {cases as base} from './deferred-fixture-helpers.mjs';
import {builtStatus,setupStatus} from './status-fixture-helpers.mjs';
import {read} from './view-fixture-helpers.mjs';

const samples={
  catalog:{heading:'My order requests',item:'Summit Field Jacket',empty:'You have not made any order requests.',
    refresh:'Check order status',pending:'Pending confirmation',positive:'Order confirmed',negative:'Order declined'},
  crm:{heading:'My contact reviews',item:'Riley Sample',empty:'You have not submitted any contacts.',
    refresh:'Check review status',pending:'Awaiting review',positive:'Qualified contact',negative:'Contact archived'}
};
const makeToken=()=>randomBytes(24).toString('hex');
function output(f,name){return readFileSync(join(f.output,name));}
const without=(object,key)=>Object.fromEntries(Object.entries(object).filter(([k])=>k!==key));
async function post(host,path,token,body) {
  const response=await fetch(host.base+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  return {status:response.status,body:await response.json()};
}

test('same React bundle supports distinct tracking views and noncode copy mutation leaves backend bytes unchanged',()=>{
  const a=builtStatus('catalog'),b=builtStatus('crm'),c=builtStatus('catalog',s=>{
    const t=s.view.action.followup.tracking;
    t.states.confirmed.label='Ready for pickup';
    t.states.confirmed.copy='Check your pickup notes before heading out.';
    t.history.title='Pickup requests';
  });
  assert(output(a,'pac-view.js').equals(output(b,'pac-view.js')));
  for(const artifact of ['pac-view.js','pac-view.css','query-plan.json','command-plan.json','command-sqlite.mjs','query-sqlite.mjs','openapi.json','pac.view-theme.css']){
    assert(output(a,artifact).equals(output(c,artifact)),artifact);
  }
  assert(!output(a,'pac.view.json').equals(output(c,'pac.view.json')));
  const get=f=>read(join(f.output,'pac.view.json')).action.followup.tracking;
  assert.equal(get(a).states.confirmed.label,samples.catalog.positive);
  assert.equal(get(b).states.qualified.label,samples.crm.positive);
  assert.equal(get(c).states.confirmed.label,'Ready for pickup');
  assert.equal(get(c).history.title,'Pickup requests');
});

test('compiler rejects fabricated terminal states, wrong projections, untyped history and non-deferred track requests',()=>{
  const now=s=>s.view.action.followup.tracking;
  for(const [diagnostic,alter] of [
    ['tracking state must project',s=>{now(s).state='product';}],
    ['tracking state must project',s=>{now(s).state='quantity';}],
    ['no extras',s=>{now(s).states.fraud={label:'Delivered',copy:'Not the compiled outcome.',tone:'positive'};}],
    ['no extras',s=>{now(s).states=without(now(s).states,'declined');}],
    ['copy or tone',s=>{now(s).states.awaiting_decision.tone='positive';}],
    ['copy or tone',s=>{now(s).states.confirmed.tone='pending';}],
    ['history copy or page bound',s=>{now(s).history.pageSize=100;}],
    ['history item label',s=>{now(s).history.item='quantity';}],
    ['history copy or page bound',s=>{now(s).history.allowOtherTenant=true;}],
    ['requires scoped primary ID equality',s=>{s.view.action.followup.query='buyer_catalog';}],
    ['tracking requires a deferred create',s=>{
      s.command.commands.create_stock_order=without(s.command.commands.create_stock_order,'defer');
      s.release.commandEffects.create_stock_order=without(s.release.commandEffects.create_stock_order,'defer');
    }]
  ]){
    const fixture=setupStatus('catalog',alter),built=fixture.build();
    assert.notEqual(built.status,0,diagnostic);
    assert(built.stderr.includes(diagnostic),built.stderr);
    assert.equal(existsSync(fixture.output),false);
  }
});

function configured(kind,fixture){
  const c=base[kind],workerToken=makeToken(),otherToken=makeToken();
  return launchCreate(kind,fixture,{extraPrincipals:[{...c.actor,token:workerToken},
    {...actor[kind],id:'other_owner',token:otherToken}]}).then(host=>({...host,workerToken,otherToken}));
}
async function enter(page,host,kind,token=host.token){
  await page.getByLabel('Workspace access key').fill(token);
  await page.getByRole('button',{name:base[kind].login,exact:true}).click();
}
async function keyboard(button,page){
  await button.focus();
  await page.keyboard.press('Enter');
}
async function create(page,host,kind,quantity=2){
  const c=base[kind],selection=page.getByRole('button',{name:'Inspect '+c.inspect,exact:true});
  await keyboard(selection,page);
  await page.waitForFunction(()=>document.activeElement.id==='detail-heading');
  if(kind==='catalog')await page.getByLabel('Quantity',{exact:true}).fill(String(quantity));
  else{
    await page.getByLabel('Contact name',{exact:true}).fill(samples.crm.item);
    await page.getByLabel('Relationship note',{exact:true}).fill('Implementation lead');
  }
  const accepted=page.waitForResponse(response=>response.url()===host.base+'/commands/'+c.command&&response.request().method()==='POST');
  await keyboard(page.getByRole('button',{name:c.submit,exact:true}),page);
  const response=await accepted;
  assert.equal(response.status(),202);
  return response.json();
}
async function resolve(host,kind,id,decision){
  const c=base[kind],applied=await post(host,'/commands/'+c.command+'/resolve',host.workerToken,{id,decision});
  assert.equal(applied.status,200,JSON.stringify(applied.body));
  return applied.body;
}
async function browserFor(){
  const {PAC_CHROME,PAC_PLAYWRIGHT}=process.env;
  const {chromium}=await import(PAC_PLAYWRIGHT?pathToFileURL(PAC_PLAYWRIGHT):'playwright-core');
  return chromium.launch({executablePath:PAC_CHROME,headless:true,timeout:15000,args:['--disable-gpu','--disable-background-networking']});
}
async function browserContext(browser,host,width){
  const context=await browser.newContext({viewport:{width,height:width<500?844:930},reducedMotion:'reduce'});
  const outside=[],errors=[];
  await context.route('**/*',r=>{
    if(r.request().url().startsWith(host.base+'/'))return r.continue();
    outside.push(r.request().url());return r.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(9000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(host.base);
  return {context,page,outside,errors};
}

test('real buyer and CRM browser move pending to each terminal state and retain strictly owned history after relogin', {skip:!process.env.PAC_CHROME},async t=>{
  const browser=await browserFor();
  try{
    for(const kind of ['catalog','crm'])for(const width of [1365,390]){
      const c=base[kind],s=samples[kind],host=await configured(kind,builtStatus(kind));
      const {context,page,outside,errors}=await browserContext(browser,host,width);
      try{
        await enter(page,host,kind);
        const history=page.getByRole('region',{name:s.heading,exact:true});
        await history.getByText(s.empty,{exact:true}).waitFor();
        const calls=[];
        page.on('request',request=>{
          if(request.url()===host.base+c.route)calls.push(request.postDataJSON());
        });
        const accepted=await create(page,host,kind);
        const receipt=page.getByRole('status',{name:c.focus,exact:true});
        await receipt.locator('.tracked-pill').filter({hasText:s.pending}).waitFor();
        const tracked=history.getByRole('listitem').filter({has:page.getByRole('heading',{name:s.item,exact:true})});
        await tracked.locator('.tracked-pill').filter({hasText:s.pending}).waitFor();
        assert.equal(await receipt.locator('.tracked-pill').getAttribute('data-tone'),'pending');
        assert(await page.evaluate(()=>document.activeElement.classList.contains('receipt')));
        assert(!JSON.stringify(calls).match(/owner|tenant|decision_desk/));
        if(kind==='catalog')await page.getByRole('button',{name:'Inspect '+s.item,exact:true}).getByText('1',{exact:true}).waitFor();
        const positive=width>500, next=positive?s.positive:s.negative;
        const applied=await resolve(host,kind,accepted.job.id,positive?c.decision:c.deny);
        assert.equal(applied.target,accepted.records.created.id);
        const refresh=receipt.getByRole('button',{name:s.refresh,exact:true});
        await keyboard(refresh,page);
        await receipt.locator('.tracked-pill').filter({hasText:next}).waitFor();
        assert.equal(await receipt.getByText(c.title,{exact:true}).count(),0);
        await tracked.locator('.tracked-pill').filter({hasText:next}).waitFor();
        assert.equal(await receipt.locator('.tracked-pill').getAttribute('data-tone'),positive?'positive':kind==='catalog'?'negative':'neutral');
        assert(await refresh.evaluate(button=>button===document.activeElement));
        if(kind==='catalog'){
          await page.getByRole('button',{name:'Inspect '+s.item,exact:true}).getByText(positive?'1':'3',{exact:true}).waitFor();
          await tracked.getByText('Units requested',{exact:true}).waitFor();
          assert.equal(await tracked.getByText('Units reserved',{exact:true}).count(),0);
        }
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        await history.scrollIntoViewIfNeeded();
        if(process.env.PAC_STATUS_SCREENS){
          const prefix=join(process.env.PAC_STATUS_SCREENS,kind+'-'+width+'-'+applied.state);
          await page.screenshot({path:prefix+'.png',fullPage:width>500,animations:'disabled'});
          await history.screenshot({path:prefix+'-history.png',animations:'disabled'});
          await receipt.screenshot({path:prefix+'-receipt.png',animations:'disabled'});
          if(kind==='catalog')await page.getByRole('button',{name:'Inspect '+s.item,exact:true})
            .screenshot({path:prefix+'-stock.png',animations:'disabled'});
        }
        assert(!await page.evaluate(()=>localStorage.length||sessionStorage.length));
        await page.reload();
        assert.equal(await page.getByRole('region',{name:s.heading,exact:true}).count(),0);
        await enter(page,host,kind,host.otherToken);
        await history.getByText(s.empty,{exact:true}).waitFor();
        assert.equal(await history.getByRole('listitem').count(),0);
        await page.getByRole('button',{name:'Disconnect',exact:true}).click();
        await enter(page,host,kind);
        await tracked.locator('.tracked-pill').filter({hasText:next}).waitFor();
        assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
        t.diagnostic(JSON.stringify({browser:browser.version(),kind,width,initial:'pending',settled:applied.state,visibleInReceipt:true,
          ownedHistoryAfterReauth:true,differentOwnerEmpty:true,keyboard:true,viewportOverflow:0,
          ...(kind==='catalog'?{displayedStock:positive?1:3}:{})}));
      }finally{await context.close();await host.close();}
    }
  }finally{await browser.close();}
});

test('older delayed browser response cannot regress newer visible state; an offline check is different from empty', {skip:!process.env.PAC_CHROME},async()=>{
  const kind='catalog',c=base[kind],s=samples[kind],browser=await browserFor(),host=await configured(kind,builtStatus(kind));
  const {context,page}=await browserContext(browser,host,390);
  let unblock=()=>{};
  try{
    await enter(page,host,kind);
    const history=page.getByRole('region',{name:s.heading,exact:true});
    await history.getByText(s.empty,{exact:true}).waitFor();
    const accepted=await create(page,host,kind),receipt=page.getByRole('status',{name:c.focus,exact:true});
    await receipt.locator('.tracked-pill').filter({hasText:s.pending}).waitFor();
    const refresh=receipt.getByRole('button',{name:s.refresh,exact:true});
    let holdFirst=true, forceFailure=false, oldPaused, oldDone, markPaused, markDone;
    const releasing=new Promise(resolve=>{unblock=resolve;});
    oldPaused=new Promise(resolve=>{markPaused=resolve;});
    oldDone=new Promise(resolve=>{markDone=resolve;});
    await page.route('**'+c.route,async r=>{
      if(forceFailure)return r.abort('failed');
      if(!holdFirst||!r.request().postDataJSON()?.filters?.length)return r.continue();
      holdFirst=false;
      const old=await r.fetch();
      markPaused(await old.json());
      await releasing;
      try{await r.fulfill({response:old});}catch{}finally{markDone();}
    });
    await keyboard(refresh,page);
    const earlier=await oldPaused;
    assert.equal(earlier.items[0].status,c.pending);
    await resolve(host,kind,accepted.job.id,c.decision);
    await keyboard(refresh,page);
    await receipt.locator('.tracked-pill').filter({hasText:s.positive}).waitFor();
    unblock();await oldDone;
    await receipt.locator('.tracked-pill').filter({hasText:s.positive}).waitFor();
    assert.equal(await receipt.locator('.tracked-pill').filter({hasText:s.pending}).count(),0);
    forceFailure=true;
    await keyboard(history.getByRole('button',{name:s.refresh,exact:true}),page);
    await history.getByRole('alert').waitFor();
    assert.equal(await history.getByText(s.empty,{exact:true}).count(),0);
    forceFailure=false;
    await keyboard(history.getByRole('button',{name:s.refresh,exact:true}),page);
    await history.locator('.tracked-pill').filter({hasText:s.positive}).waitFor();
  }finally{unblock();await context.close();await host.close();await browser.close();}
});


test('authored one-item history paginates two actual requests with keyboard and stable focus', {skip:!process.env.PAC_CHROME},async()=>{
  const browser=await browserFor(),kind='catalog',c=base[kind],s=samples[kind];
  const host=await configured(kind,builtStatus(kind,source=>{source.view.action.followup.tracking.history.pageSize=1;}));
  const {context,page}=await browserContext(browser,host,390);
  try{
    await enter(page,host,kind);
    const history=page.getByRole('region',{name:s.heading,exact:true});
    await history.getByText(s.empty,{exact:true}).waitFor();
    const first=await create(page,host,kind);
    await history.getByText(first.records.created.id,{exact:true}).waitFor();
    const second=await create(page,host,kind,1);
    assert.notEqual(first.records.created.id,second.records.created.id);
    await resolve(host,kind,first.job.id,c.decision);
    await resolve(host,kind,second.job.id,c.deny);
    await keyboard(history.getByRole('button',{name:s.refresh,exact:true}),page);
    const ids=[first,second].map(r=>r.records.created.id).sort();
    await history.getByText(ids[0],{exact:true}).waitFor();
    assert.equal(await history.getByText(ids[1],{exact:true}).count(),0);
    await keyboard(history.getByRole('button',{name:'Next page',exact:true}),page);
    await history.getByText(ids[1],{exact:true}).waitFor();
    assert.equal(await history.getByText(ids[0],{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'tracking-heading');
    await keyboard(history.getByRole('button',{name:'Previous',exact:true}),page);
    await history.getByText(ids[0],{exact:true}).waitFor();
    assert.equal(await history.getByText(ids[1],{exact:true}).count(),0);
  }finally{await context.close();await host.close();await browser.close();}
});
