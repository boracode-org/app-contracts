import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const repo=fileURLToPath(new URL('../../../',import.meta.url)), source=fileURLToPath(new URL('.',import.meta.url));
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const key=()=>randomBytes(32).toString('base64url');
const read=p=>JSON.parse(readFileSync(p,'utf8'));
test('generated eShop signs in on a cold order route, rotates session, and signs out', {skip:!process.env.PAC_CHROME,timeout:35000},async t=>{
  const dir=mkdtempSync(join(process.env.PAC_IDENTITY_WORK??repo,'eshop-identity-')), out=join(dir,'out'), db=join(dir,'shop.sqlite');
  const built=spawnSync(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),join(source,'app.pac.json'),join(source,'scenarios.json'),out],{encoding:'utf8',timeout:20000});
  assert.equal(built.status,0,built.stderr);
  assert.equal(read(join(out,'artifact-manifest.json')).browserIdentity,'loopback_oidc_v1');
  const app=await import(pathToFileURL(join(out,'command-sqlite.mjs')));
  const snapshot=read(join(source,'fixtures/snapshot.json'));
  snapshot.checkout_order.push(
    {id:'north-record',store:'north',buyer_id:'mina_fixture',fulfillment_desk:'fixture_desk',display_code:'NORTH-RECORD',status:'Paid',subtotal:1500},
    {id:'south-record',store:'south',buyer_id:'mina_fixture',fulfillment_desk:'fixture_desk',display_code:'SOUTH-PRIVATE',status:'Paid',subtotal:1500});
  snapshot.checkout_order_line.push(
    {id:'north-line',store:'north',order_id:'north-record',buyer_id:'mina_fixture',fulfillment_desk:'fixture_desk',sku:'b',item_name:'North purchase fixture',units:1,unit_price:1500});
  app.createSQLiteCommandFixture(read(join(out,'query-plan.json')),read(join(out,'command-plan.json')),
    snapshot,db,read(join(out,'subscription-plan.json')));
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const kid='eShop-fixture-key', audience='pac-eshop';
  const jwk={...publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'};
  let issuer,callback,issued=0,claimsOverride={}, issuerSawCookie=false;
  const codes=new Map();
  const idp=createServer(async(req,res)=>{
    const url=new URL(req.url,issuer);
    issuerSawCookie ||= !!req.headers.cookie;
    if(url.pathname==='/authorize'&&req.method==='GET'){
      const p=url.searchParams;
      if(p.get('client_id')!==audience||p.get('redirect_uri')!==callback||p.get('scope')!=='openid'||
        p.get('code_challenge_method')!=='S256'||p.get('response_type')!=='code')return res.writeHead(400).end();
      const code=key();
      codes.set(code,{nonce:p.get('nonce'),challenge:p.get('code_challenge')});
      const location=new URL(callback);location.search=new URLSearchParams({code,state:p.get('state')});
      return res.writeHead(303,{Location:location.href,'Cache-Control':'no-store'}).end();
    }
    if(url.pathname==='/token'&&req.method==='POST'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const p=new URLSearchParams(Buffer.concat(chunks).toString());
      const code=p.get('code'), tx=codes.get(code);
      codes.delete(code);
      if(!tx||p.get('redirect_uri')!==callback||p.get('client_id')!==audience||p.get('grant_type')!=='authorization_code'||
       createHash('sha256').update(p.get('code_verifier')??'').digest('base64url')!==tx.challenge)
        return res.writeHead(400).end();
      issued++;
      const now=Math.floor(Date.now()/1000), signingInput=encode({alg:'RS256',kid,typ:'JWT'})+'.'+
        encode({iss:issuer,aud:audience,sub:'local-buyer',nonce:tx.nonce,iat:now,exp:now+45,...claimsOverride});
      const id_token=signingInput+'.'+sign('RSA-SHA256',Buffer.from(signingInput),privateKey).toString('base64url');
      return res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({id_token}));
    }
    res.writeHead(404).end();
  });
  idp.listen(0,'127.0.0.2');await once(idp,'listening');
  t.after(()=>{idp.closeAllConnections();return new Promise(resolve=>idp.close(resolve));});
  issuer='http://127.0.0.2:'+idp.address().port;
  const buyer={id:'mina_fixture',tenant:'north',role:'buyer'};
  const child=spawn(process.execPath,[join(out,'server.mjs')],{env:{PATH:process.env.PATH,
    PAC_QUERY_DB:db,PAC_QUERY_PRINCIPALS:JSON.stringify([{...buyer,token:randomBytes(24).toString('hex')}]),
    PAC_CURSOR_KEY:randomBytes(32).toString('hex'),PAC_SUBSCRIPTION_PROFILE:'local',PAC_ENABLE_ENTITY_COMMANDS:'synthetic',
    PAC_LOOPBACK_OIDC:JSON.stringify({issuer,audience,kid,jwk,bindings:[{...buyer,subject:'local-buyer'}]})
  }});
  const exited=once(child,'exit');
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}});
  let stdout='', stderr='';
  child.stderr.on('data',chunk=>stderr+=chunk);
  const ready=new Promise(resolve=>child.stdout.on('data',chunk=>{
    stdout+=chunk;if(stdout.includes('\n'))resolve(stdout.split('\n')[0]);
  }));
  const startup=await Promise.race([ready,exited.then(()=>null)]);
  assert(startup,stderr);
  const base='http://127.0.0.1:'+JSON.parse(startup).port;
  callback=base+'/auth/callback';
  const {chromium}=await import(process.env.PAC_PLAYWRIGHT?pathToFileURL(process.env.PAC_PLAYWRIGHT):'playwright-core');
  const browser=await chromium.launch({executablePath:process.env.PAC_CHROME,args:['--disable-background-networking','--disable-gpu']});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:390,height:844}});
  t.after(()=>context.close());
  const outside=[];
  await context.route('**/*',route=>{
    const origin=new URL(route.request().url()).origin;
    if(origin===base||origin===issuer)return route.continue();
    outside.push(origin);return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  const cold=base+'/views/orders/record/north-record';
  const post=(path,session,body={})=>fetch(base+path,{method:'POST',
    headers:{Origin:base,'Content-Type':'application/json',Cookie:'pac_loopback_session='+session.value},
    body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  await page.goto(cold);
  await page.getByRole('link',{name:'Sign in'}).click();
  assert.equal(page.url(),cold);
  await page.getByRole('heading',{name:'NORTH-RECORD'}).waitFor();
  await page.getByText('North purchase fixture').waitFor();
  await page.goto(base+'/views/orders/record/south-record');
  await page.getByRole('status').getByText('Order not found.').waitFor();
  assert.equal(await page.getByText('SOUTH-PRIVATE').count(),0);
  await page.goto(cold);
  const session=async()=> (await context.cookies(base)).find(c=>c.name==='pac_loopback_session');
  const first=await session();
  assert(first?.httpOnly);
  assert(!((await page.evaluate(()=>document.cookie)).includes('pac_loopback_session')));
  assert.equal(issuerSawCookie,false);
  assert.equal(issued,1);
  await page.goto(base+'/auth/start?return='+encodeURIComponent(new URL(cold).pathname));
  assert.equal(page.url(),cold);
  const rotated=await session();
  assert.notEqual(rotated.value,first.value);
  assert.equal((await post('/queries/checkout_history',first)).status,401);
  const live=await post('/subscriptions/checkout_history_live',rotated,{query:{limit:5}});
  assert.equal(live.status,200);
  const feed=live.body.pipeThrough(new TextDecoderStream()).getReader();
  let received='';
  while(!received.includes('NORTH-RECORD')){
    const item=await feed.read();assert(!item.done);received+=item.value;
  }
  assert(!received.includes('SOUTH-PRIVATE'));
  await page.getByRole('button',{name:'Disconnect'}).click();
  await page.getByRole('link',{name:'Sign in'}).waitFor();
  assert.equal(await session(),undefined);
  await page.reload();
  await page.getByRole('link',{name:'Sign in'}).waitFor();
  assert(await context.request.get(base+'/auth/callback?state=invalid&code=nope',{maxRedirects:0}).then(r=>r.status())===400);
  assert.equal((await post('/queries/checkout_history',rotated)).status,401);
  assert.equal((await post('/commands/basket_add_line',rotated)).status,401);
  assert.equal((await post('/subscriptions/checkout_history_live',rotated,{query:{limit:5}})).status,401);
  while(!received.includes('event: revoked')){
    const item=await feed.read();assert(!item.done);received+=item.value;
  }
  assert.equal((await feed.read()).done,true);
  const rejected=await context.request.get(base+'/auth/start?return='+encodeURIComponent('https://elsewhere.example.test'),{maxRedirects:0});
  assert.equal(rejected.status(),400);
  for(const override of [{iss:'http://127.0.0.2:1'},{aud:'another-app'}]){
    claimsOverride=override;await page.goto(cold);await page.getByRole('link',{name:'Sign in'}).click();
    await page.waitForURL('**/auth/callback?**');
    assert.equal((await page.locator('body').innerText()).includes('LOGIN_DENIED'),true);
    assert.equal(await session(),undefined);
  }
  assert.deepEqual(outside,[]);
  assert.equal(issued,4);
  assert(!stderr.includes(first.value)&&!stdout.includes(first.value));
  assert(!Object.hasOwn(JSON.parse(startup),'tokens'));
  t.diagnostic(JSON.stringify({base:'loopback',identity:'synthetic-code-PKCE',generatedHost:true,
    coldRoute:true,signOut:true,activeStreamRevoked:true,wrongIssuerAudience:true,externalReturnDenied:true,nonLoopbackRequests:outside.length}));
});
