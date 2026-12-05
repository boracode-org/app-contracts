import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const file=uri=>fileURLToPath(new URL(uri,import.meta.url));
const repo=file('../../'),src=file('../jellyfin/app.pac.json');
const chrome=process.env.PAC_CHROMIUM??process.env.PAC_CHROME;
const playwright=process.env.PAC_PLAYWRIGHT_MODULE??process.env.PAC_PLAYWRIGHT;
const work=process.env.PAC_STUDIO_TEST_WORK;
const lockedDraft={title:'Independent workbench draft title'};
const digest=x=>createHash('sha256').update(x).digest('hex');

test('generated Studio browser edits and verifies a real draft with independent negative controls',
 {timeout:70000,skip:!chrome||!playwright||!work},async()=>{
 const scope=mkdtempSync(join(work,'browser-oracle-')),bundle=join(scope,'bundle');
 const initial=readFileSync(src), env={...process.env,PAC_STUDIO_REPO:repo,PAC_STUDIO_WORK:scope};
 const built=spawnSync(process.execPath,[join(repo,'packages/pac-toolchain/bootstrap.mjs'),repo,bundle],
   {cwd:repo,env,encoding:'utf8',timeout:20000});
 assert.equal(built.status,0,built.stdout+built.stderr);
 const host=spawn(process.execPath,[join(bundle,'browser.mjs')],{env,cwd:repo,stdio:['ignore','pipe','pipe']});
 const {chromium}=await import(pathToFileURL(playwright));
 const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--disable-gpu']});
 try {
  const root=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Workbench host did not start')),7000);
   let pending='';host.stdout.on('data',x=>{
    pending+=x;if(!pending.includes('\n'))return;
    clearTimeout(timer);try{const result=JSON.parse(pending.split('\n')[0]);assert.equal(result.ok,true);resolve(new URL(result.url));}catch(e){reject(e);}
   });
   host.once('exit',code=>{clearTimeout(timer);reject(Error('Workbench exited: '+code));});
  });
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const page=await context.newPage(),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).origin!==root.origin)external.push(r.url());});
  await page.goto(root.toString());
  const source=page.getByRole('textbox',{name:'App Contract draft'});
  const result=page.getByRole('status').filter({hasText:'Verification receipt'});
  const buildAction=(name)=>page.getByRole('button',{name,exact:true});
  await source.waitFor();
  await page.getByLabel('Project',{exact:true}).selectOption('jellyfin');
  await page.waitForFunction(()=>document.activeElement?.id==='source'&&!document.querySelector('#source').readOnly);
  const edit=JSON.parse(await source.inputValue());edit.app.title=lockedDraft.title;
  const draft=JSON.stringify(edit,null,2)+'\n';
  await source.fill(draft);
  await buildAction('Compose and validate the App Contract').focus();await page.keyboard.press('Enter');
  await result.getByText(digest(draft),{exact:true}).waitFor();
  assert.equal(await result.evaluate(x=>document.activeElement===x),true);
  const awaited=page.waitForResponse(r=>r.url()===root.origin+'/api/run'&&r.request().postDataJSON().action==='inspect_build');
  await buildAction('Inspect verified artifact hashes and test results').click();
  const receipt=await(await awaited).json();assert.equal(receipt.ok,true);
  assert.equal(receipt.contract.source,digest(draft));assert.equal(receipt.artifact.title,lockedDraft.title);
  assert.equal(receipt.verification.tests,6);assert.equal(receipt.verification.passed,6);
  assert.equal(receipt.verification.failed,0);assert(!Object.hasOwn(receipt.artifact,'location'));
  assert(receipt.verification.openapiPaths.includes('/queries/viewable_sections'));
  const operations=JSON.parse(readFileSync(join(bundle,'studio-operations.json')));
  const {execute}=await import(pathToFileURL(join(bundle,'entry.mjs')));
  const priorRepo=process.env.PAC_STUDIO_REPO,priorWork=process.env.PAC_STUDIO_WORK;
  process.env.PAC_STUDIO_REPO=repo;process.env.PAC_STUDIO_WORK=scope;
  try{
   const oracle=await execute(bundle,operations,{action:'inspect_build',project:'jellyfin'},{draft});
   assert.equal(oracle.artifact.sha256,receipt.artifact.sha256);
   assert.deepEqual(oracle.artifact.files,receipt.artifact.files);
  }finally{
   if(priorRepo===undefined)delete process.env.PAC_STUDIO_REPO;else process.env.PAC_STUDIO_REPO=priorRepo;
   if(priorWork===undefined)delete process.env.PAC_STUDIO_WORK;else process.env.PAC_STUDIO_WORK=priorWork;
  }
  await result.getByText('6 of 6 generated tests passed.',{exact:true}).waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const shots=process.env.PAC_STUDIO_BROWSER_EVIDENCE;
  if(shots){mkdirSync(shots,{recursive:true});await page.screenshot({path:join(shots,'studio-browser-phone.png'),fullPage:true});}
  const builds=()=>readdirSync(scope).filter(x=>x.startsWith('pac-studio-')).length;
  const before=builds();edit.imports[0].sha256='0'.repeat(64);
  await source.fill(JSON.stringify(edit));
  await buildAction('Inspect verified artifact hashes and test results').click();
  const diagnostics=page.getByRole('alert').filter({hasText:'PAC_IMPORT_HASH_MISMATCH'});
  await diagnostics.waitFor();assert.equal(builds(),before);
  assert.equal(await diagnostics.evaluate(x=>document.activeElement===x),true);
  assert.equal(await page.getByText('6 of 6 generated tests passed.',{exact:true}).count(),0);
  assert.deepEqual(readFileSync(src),initial);
  const token=root.hash.slice(1);
  const POST=(data,origin=root.origin,cap=token)=>context.request.post(root.origin+'/api/run',{
    headers:{Origin:origin,...(cap?{Authorization:'Bearer '+cap}:{})},data});
  const shape={action:'inspect_build',project:'jellyfin'};
  assert.equal((await POST({...shape,compiler_succeeded:true})).status(),400);
  assert.equal((await POST({...shape,project:'unlisted'})).status(),403);
  assert.equal((await POST(shape,'https://other.invalid')).status(),403);
  assert.equal((await POST(shape,root.origin,'')).status(),403);
  assert.equal((await POST({action:'generate_artifacts',project:'jellyfin'})).status(),400);
  assert.equal(builds(),before);
  await page.setViewportSize({width:1365,height:900});
  await page.getByLabel('Project',{exact:true}).selectOption('studio');
  await page.waitForFunction(()=>JSON.parse(document.querySelector('#source').value||'{}')?.app?.id==='pac_studio');
  assert(await source.evaluate(x=>x.readOnly));
  assert.equal(await page.getByRole('alert').count(),0);
  await buildAction('Inspect verified artifact hashes and test results').focus();await page.keyboard.press('Enter');
  await result.getByText('42 of 42 generated tests passed.',{exact:true}).waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(shots)await page.screenshot({path:join(shots,'studio-browser-desktop.png'),fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  if(shots)writeFileSync(join(shots,'studio-browser-qualification.json'),JSON.stringify({
   browser:browser.version(),widths:[390,1365],title:lockedDraft.title,draftSha256:digest(draft),artifactSha256:receipt.artifact.sha256,
   generatedTests:{jellyfin:receipt.verification.tests,studio:42},assessed:['real draft output','byte inventory parity with executor','no source rewrite','bad import with no generated output',
    'focused diagnostics','profile switching clears old results','wrong origin','missing local grant','unexpected proof and action rejection']
  },null,2)+'\n');
 }finally{await browser.close();host.kill('SIGTERM');}
});
