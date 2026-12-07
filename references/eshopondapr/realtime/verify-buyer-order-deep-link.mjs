import assert from 'node:assert/strict';

// Independent oracle: pinned eShopOnDapr ad9a07b4d2b4aa564c53bcefcca25744642dc243.
// The authenticated route loads the URL's order number directly; its API returns
// Not Found identically for a missing order and one that belongs to another buyer.
// PAC uses its canonical order UUID and a generated, authorization-neutral HTML shell.
const history = '/views/orders';
const parent = '/queries/checkout_history';
const children = '/queries/checkout_buyer_lines';
const shipping = '/queries/checkout_shipping';
const addressA = 'PAC-ADDRESS-ONLY-A';
const addressB = 'PAC-ADDRESS-ONLY-B';
const absentId = '00000000-0000-4000-8000-000000000000';
const sorted = values => values.slice().sort();

export async function copyBuyerOrderLink(page, orderId) {
  const link = page.getByRole('link', {name:'Open order link', exact:true});
  await link.waitFor();
  const copied = new URL(await link.getAttribute('href'), page.url());
  assert.equal(copied.origin, new URL(page.url()).origin);
  assert.equal(copied.pathname, history+'/record/'+orderId);
  assert.equal(copied.search+copied.hash+copied.username+copied.password,'');
  return copied.href;
}

// Call only after the fixture commits, its source catalog names/prices have been
// changed, the actual history link was copied, and the generated host restarted
// against the original durable SQLite store, leaving native Dapr in the path.
export async function verifyBuyerOrderDeepLink({
  browser, base, copiedOrderUrl, orderId, buyer, sameTenantOtherBuyer, otherTenantSameBuyer
}) {
  assert.notEqual(orderId,absentId);
  assert.notEqual(buyer.id,sameTenantOtherBuyer.id);
  assert.equal(buyer.tenant,sameTenantOtherBuyer.tenant);
  assert.equal(buyer.id,otherTenantSameBuyer.id);
  assert.notEqual(buyer.tenant,otherTenantSameBuyer.tenant);
  assert.equal(copiedOrderUrl,base+history+'/record/'+orderId);
  const expectedLines = sorted([
    'Original woven cap|paging_2|1|$10.99',
    'Original woven cap|paging_2|1|$11.99',
    'Original camp mug|paging_4|1|$4.50',
    'Original camp mug|paging_4|1|$4.50',
  ]);
  const forbid = [orderId,absentId,'Original woven cap','Original camp mug','Repriced after checkout','$10.99','$11.99','$31.98',addressA,addressB];
  const noLeak = value => {
    const bytes = typeof value==='string'?value:JSON.stringify(value);
    for(const s of forbid) assert.ok(!bytes.includes(s),'Unexpected order data in denial: '+s);
  };

  async function visit(who,id,found) {
    const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
    const requests=[],responses=[],errors=[],outside=[];
    let signedIn=false;
    try {
      await ctx.route('**/*',route=>{
        if(new URL(route.request().url()).origin===base) return route.continue();
        outside.push(route.request().url());return route.abort();
      });
      const p=await ctx.newPage();p.setDefaultTimeout(9000);
      p.on('pageerror',e=>errors.push(e.message));
      p.on('request',r=>{
        const path=new URL(r.url()).pathname;
        if(r.isNavigationRequest()||path.startsWith('/queries/')||path.startsWith('/subscriptions/')){
          requests.push({path,method:r.method(),body:r.method()==='POST'?r.postDataJSON():null,signedIn});
        }
      });
      p.on('response',r=>{
        const path=new URL(r.url()).pathname;
        if(path.startsWith('/queries/')) responses.push({path,status:r.status(),result:r.json()});
      });
      const address=found||id===orderId?copiedOrderUrl:base+history+'/record/'+id;
      const doc=await p.goto(address,{waitUntil:'domcontentloaded'});
      assert.equal(doc?.status(),200,'must serve the cold link before authentication, not redirect to prior history');
      noLeak(await doc.text()); // The static shell does not embed the order or even its ID.
      const key=p.getByLabel('Workspace access key');
      await key.fill(who.token);
      noLeak(await p.locator('body').innerText());
      assert.equal(requests.filter(x=>x.method==='POST').length,0);
      signedIn=true;
      await p.getByRole('button',{name:'Open my orders',exact:true}).click();
      const items=p.getByRole('region',{name:'Items at checkout',exact:true});
      const addressDetails=p.getByRole('region',{name:'Shipping address at checkout',exact:true});
      let deniedText;
      if(found){
        await p.getByRole('heading',{name:orderId,exact:true}).waitFor();
        await p.getByText('$31.98',{exact:true}).waitFor();
        await items.getByText('$11.99',{exact:true}).waitFor();
        const lines=await items.getByRole('listitem').evaluateAll(rows=>rows.map(row=>
          Array.from(row.querySelectorAll('dd')).map(value=>value.textContent.trim()).join('|')));
        assert.deepEqual(sorted(lines),expectedLines);
        await addressDetails.getByText(addressA,{exact:true}).waitFor();
        assert.equal(await addressDetails.getByText(addressB,{exact:true}).count(),0);
        assert.equal(await p.getByText('Repriced after checkout',{exact:true}).count(),0);
        const back=p.getByRole('link',{name:'Back to order history',exact:true});
        assert.equal(await back.getAttribute('href'),history);
      } else {
        const denial=p.getByText('Order not found.',{exact:true});
        await denial.waitFor();
        assert.equal(await denial.getAttribute('role'),'status');
        assert.equal(await items.count(),0);
        assert.equal(await addressDetails.count(),0);
        deniedText=await p.locator('body').innerText();
        noLeak(deniedText);
      }
      assert.equal(p.url(),address,'must remain at the cold link throughout authentication');
      assert.deepEqual(requests.filter(x=>x.method==='GET').map(x=>x.path),[history+'/record/'+id]);
      const posts=requests.filter(x=>x.method==='POST');
      assert.equal(posts[0]?.path,parent);
      assert.deepEqual(sorted(posts.slice(1).map(x=>x.path)),found?sorted([children,shipping]):[]);
      assert(posts.every(x=>x.signedIn));
      assert.deepEqual(posts[0].body,{filters:[{field:'id',op:'eq',value:id}],limit:1});
      if(found) {
        assert.deepEqual(posts.find(x=>x.path===children).body.filters,[{field:'order_id',op:'eq',value:id}]);
        assert.deepEqual(posts.find(x=>x.path===shipping).body.filters,[{field:'id',op:'eq',value:id}]);
      }
      const replies=await Promise.all(responses.map(async x=>({path:x.path,status:x.status,body:await x.result})));
      assert.equal(replies[0]?.path,parent);
      assert(replies.every(x=>x.status===200));
      assert.deepEqual(sorted(replies.slice(1).map(x=>x.path)),found?sorted([children,shipping]):[]);
      if(found) assert.equal(replies.find(x=>x.path===shipping).body.items[0].street,addressA);
      if(found) assert.deepEqual(replies[0].body.items,[{code:id,id,status:'shipped',subtotal:3198}]);
      else {assert.deepEqual(replies[0].body.items,[]);noLeak(replies[0].body);}
      assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
      assert.deepEqual(await p.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
      return {documentStatus:doc.status(),api:replies[0],buyerFacingText:deniedText};
    } finally {await ctx.close();}
  }

  await visit(buyer,orderId,true);
  const denials = [];
  for (const [who,id] of [[sameTenantOtherBuyer,orderId],[otherTenantSameBuyer,orderId],[buyer,absentId]])
    denials.push(await visit(who,id,false));
  assert.deepEqual(denials[0],denials[2]);
  assert.deepEqual(denials[1],denials[2]);
  return {copiedFromGeneratedHistory:true,freshBrowserContexts:4,noHistoryOrSubscriptionsRead:true,
    immutableReviewedItems:4,reviewedTotalMinor:3198,foreignAndMissingDenialEquivalent:true,
    denialSkippedChildRead:true,immutableShippingAddressAfterRestart:true,denialSkippedAddressRead:true,syntheticAuthenticationOnly:true};
}
