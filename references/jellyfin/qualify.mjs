import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const here=fileURLToPath(new URL('./',import.meta.url)),repo=fileURLToPath(new URL('../../',import.meta.url));
const work=mkdtempSync(join(process.env.PAC_MEDIA_WORK??repo,'media-proof-'));
const out=join(work,'generated'),fixtures=join(work,'assets'),cache=join(work,'cache');
const evidencePath=process.env.PAC_MEDIA_EVIDENCE;
const ffmpeg=process.env.PAC_MEDIA_FFMPEG??'/usr/bin/ffmpeg',ffprobe=process.env.PAC_MEDIA_FFPROBE??'/usr/bin/ffprobe';
const fixture=JSON.parse(readFileSync(join(here,'fixtures/clips.json')));
const expected=JSON.parse(readFileSync(join(here,'catalog-acceptance-vectors.json')));
const read=p=>JSON.parse(readFileSync(p));
const hash=x=>createHash('sha256').update(x).digest('hex');
const run=(bin,args)=>{const result=spawnSync(bin,args,{cwd:work,encoding:'utf8',timeout:20000,maxBuffer:1024*1024});assert.equal(result.status,0,bin+'\n'+result.stderr);return result.stdout;};
const write=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const children=new Set();
mkdirSync(fixtures);mkdirSync(cache);
const assets={};

function measure(file) {
 const data=JSON.parse(run(ffprobe,['-v','error','-show_entries','format=duration,format_name:stream=codec_type,codec_name,width,height','-of','json',file]));
 const video=data.streams.find(x=>x.codec_type==='video'),audio=data.streams.find(x=>x.codec_type==='audio');
 return {format:data.format.format_name,video:video.codec_name,audio:audio.codec_name,width:video.width,height:video.height,
  durationMs:Math.round(Number(data.format.duration)*1000),bytes:readFileSync(file).length};
}
const fixtureProof={};
for(const item of fixture.clips) {
 const {width,height,seconds,fps,marker:m}=fixture;
 const src='testsrc2=size='+width+'x'+height+':rate='+fps+':duration='+seconds;
 const art='drawbox=x=0:y=0:w=iw:h=ih:color='+item.color+'@0.80:t=fill,'+
  'drawgrid=width=64:height=48:thickness=1:color=white@0.20,'+
  'drawbox=x='+m.x+':y='+m.y+':w='+m.w+':h='+m.h+':color='+item.markerColor+':t=fill';
 const path=join(fixtures,item.file), direct=item.video==='vp8';
 run(ffmpeg,['-loglevel','error','-nostdin','-filter_threads','1','-f','lavfi','-i',src,'-f','lavfi','-i',
  'sine=frequency='+item.toneHz+':sample_rate=48000:duration='+seconds,
  ...(item.alternateToneHz?['-f','lavfi','-i','sine=frequency='+item.alternateToneHz+':sample_rate=48000:duration='+seconds]:[]),
  '-vf',art,'-map','0:v:0','-map','1:a:0',...(item.alternateToneHz?['-map','2:a:0']:[]),
  '-c:v',direct?'libvpx':'ffv1',...(direct?['-deadline','realtime','-cpu-used','5','-b:v','440k']:[]),
  '-threads','1','-c:a',direct?'libopus':'pcm_s16le','-pix_fmt','yuv420p','-f',item.format,'-n',path]);
 const measured=measure(path);
 assert.equal(measured.video,item.video);assert.equal(measured.audio,item.audio);
 assert.equal(measured.width,width);assert.equal(measured.height,height);
 const sha256=hash(readFileSync(path));
 assets[item.asset]={file:item.file,sha256};
 fixtureProof[item.asset]={sha256,probe:measured};
}
for(const item of fixture.captions){
 const bytes=Buffer.from('WEBVTT\n\n'+item.start+' --> '+item.end+'\n'+item.cue+'\n');
 writeFileSync(join(fixtures,item.file),bytes,{flag:'wx'});
 assets[item.asset]={file:item.file,sha256:hash(bytes)};
}
run(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),join(here,'app.pac.json'),join(here,'scenarios.json'),out]);
const manifest=read(join(out,'artifact-manifest.json'));
assert.equal(manifest.composition.imports.length,5);
const {createSQLiteQueryFixture}=await import(pathToFileURL(join(out,'query-sqlite.mjs')));
const queryDb=join(work,'catalog.sqlite'),progressDb=join(work,'progress.sqlite');
createSQLiteQueryFixture(read(join(out,'query-plan.json')),read(join(here,'fixtures/catalog.json')),queryDb);
const port=await new Promise((resolve,reject)=>{
 const s=createServer();s.on('error',reject);
 s.listen(0,'127.0.0.1',()=>{const used=s.address().port;s.close(err=>err?reject(err):resolve(used));});
});
const base='http://127.0.0.1:'+port, make=(id,role='viewer',tenant='fieldlight')=>({id,tenant,token:randomBytes(24).toString('hex'),role});
const A=make('viewer_alex'),B=make('viewer_blair','family_viewer'),C=make('viewer_casey','viewer','secondary');
const env={PATH:process.env.PATH,HOME:work,PAC_QUERY_LISTEN_PORT:String(port),PAC_QUERY_DB:queryDb,
 PAC_QUERY_PRINCIPALS:JSON.stringify([A,B,C]),PAC_MEDIA_STATE:progressDb,PAC_MEDIA_ASSET_ROOT:fixtures,
 PAC_MEDIA_ASSETS:JSON.stringify(assets),PAC_MEDIA_CACHE:cache,PAC_MEDIA_FFMPEG:ffmpeg,PAC_MEDIA_FFPROBE:ffprobe};
async function start(){
 const child=spawn(process.execPath,[join(out,'server.mjs')],{env,cwd:work,stdio:['ignore','pipe','pipe']});
 children.add(child);child.once('exit',()=>children.delete(child));
 await new Promise((resolve,reject)=>{
   let out='',error='';
   const timer=setTimeout(()=>reject(Error('Generated host timeout: '+error)),8000);
   const done=(f,v)=>{clearTimeout(timer);f(v);};
   child.stderr.on('data',x=>error+=x);
   child.stdout.on('data',x=>{out+=x;if(out.includes('\n'))try{assert.equal(JSON.parse(out.split('\n')[0]).port,port);done(resolve);}catch(e){done(reject,e);}});
   child.once('error',e=>done(reject,e));
   child.once('exit',()=>done(reject,Error(error)));
 });
 return child;
}
async function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const close=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');
 await Promise.race([close,delay(2500)]);
 if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await close;}
}
const api='/playback/feature_playback/';
async function post(action,viewer,body){
 const r=await fetch(base+api+action,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+viewer.token},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
 return {status:r.status,body:await r.json()};
}
const {chromium}=await import(process.env.PAC_PLAYWRIGHT?pathToFileURL(process.env.PAC_PLAYWRIGHT):'playwright-core');
const browser=await chromium.launch({executablePath:process.env.PAC_CHROME,headless:true,args:['--disable-background-networking','--disable-gpu']});
const contexts=[];
async function open(viewer,width,first='Coral Coast'){
 const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},reducedMotion:'reduce'});
 contexts.push(ctx);
 const external=[],errors=[],page=await ctx.newPage();
 page.setDefaultTimeout(8500); page.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',route=>{const u=route.request().url();if(u.startsWith(base+'/'))return route.continue();external.push(u);return route.abort();});
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});
 await page.getByLabel('Workspace access key').fill(viewer.token);
 await press(page.getByRole('button',{name:'Open the film library'}),page);
 await page.getByRole('button',{name:'Inspect '+first,exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
 assert(!await page.evaluate(()=>localStorage.length||sessionStorage.length));
 return {ctx,page,external,errors};
}
async function press(what,page){await what.focus();await page.keyboard.press('Enter');}
async function select(p,title){
 await press(p.page.getByRole('button',{name:'Inspect '+title,exact:true}),p.page);
 await p.page.waitForFunction(()=>document.activeElement.id==='detail-heading');
}
const markerChecks={
 coral:x=>x[0]>=190&&x[1]>65&&x[1]<155&&x[2]<85,
 orbit:x=>x[0]<125&&x[1]>180&&x[2]>110
};
function checkPresented(v,marker){
 assert(v.presentedFrames>0,'no presented browser frame');
 assert(v.width===fixture.width&&v.height===fixture.height,'incorrect decoded video dimensions');
 assert(markerChecks[marker](v.rgba),'wrong decoded frame marker: '+JSON.stringify(v));
}
async function play(p,caption,marker){
 const {page}=p,started=Date.now();
 const action=page.waitForResponse(r=>r.url()===base+api+'open'&&r.request().method()==='POST');
 await press(page.getByRole('button',{name:caption,exact:true}),page);
 const reply=await action;assert.equal(reply.status(),200,await reply.text());const opened=await reply.json();
 const player=page.locator('video');
 await player.waitFor({state:'visible'});
 const frame=await player.evaluate(video=>new Promise((resolve,reject)=>{
   const fail=setTimeout(()=>reject(Error('no presented video frame')),7500);
   video.requestVideoFrameCallback((_at,meta)=>{
     const c=document.createElement('canvas');c.width=video.videoWidth;c.height=video.videoHeight;
     const context=c.getContext('2d');context.drawImage(video,0,0);const rgba=Array.from(context.getImageData(97,79,1,1).data);
     clearTimeout(fail);resolve({mediaTime:meta.mediaTime,presentedFrames:meta.presentedFrames,width:video.videoWidth,
       height:video.videoHeight,rgba});
   });
 }));
 checkPresented(frame,marker);
 return {opened,frame,clickToObservedPresentedMs:Date.now()-started};
}
async function checkpoint(p,seconds){
 const {page}=p,video=page.locator('video');
 await video.evaluate(x=>x.pause());
 const seek=page.getByRole('slider',{name:'Seek playback',exact:true});
 await seek.focus();await page.keyboard.press('Home');
 for(let i=0;i<10*seconds;i++)await page.keyboard.press('ArrowRight');
 await page.waitForFunction(target=>{const v=document.querySelector('video');return !v.seeking&&Math.abs(v.currentTime-target)<0.15;},seconds);
 const saved=page.waitForResponse(r=>r.url()===base+api+'progress');
 await press(page.getByRole('button',{name:'Save playback position',exact:true}),page);
 const r=await saved;assert.equal(r.status(),200,await r.text());
 const data=await r.json();assert(Math.abs(data.positionMs-1000*seconds)<=150,JSON.stringify(data));
 await page.getByText('Progress saved at 0:0'+seconds,{exact:true}).waitFor();
 return data;
}
async function closePlayer(p){
 const response=p.page.waitForResponse(r=>r.url()===base+api+'stop');
 await press(p.page.getByRole('button',{name:'Close player',exact:true}),p.page);
 const stop=await response;assert.equal(stop.status(),200);
 assert.equal(await p.page.locator('video').count(),0);
 await p.page.getByRole('button',{name:/^(Play film|Resume film)$/}).waitFor();
}
const screen=async(p,name)=>{if(evidencePath)await p.page.screenshot({path:join(evidencePath,name),animations:'disabled'});};
async function query(viewer,resource,body){
 const response=await fetch(base+'/queries/'+resource,{method:'POST',headers:{
   Authorization:'Bearer '+viewer.token,'Content-Type':'application/json'
 },body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
 assert.equal(response.status,200,response.status===200?undefined:await response.text());return response.json();
}
const where=(field,value,op='eq')=>({field,op,value});
async function catalog(){
 const shelf='viewable_sections', titles='viewable_titles';
 async function check(viewer,fixture){
   const folders=await query(viewer,shelf,{limit:12});
   assert.deepEqual(folders.items.map(x=>x.title),fixture.sections);
   assert.equal(folders.count,fixture.sections.length);
   const page=await query(viewer,titles,{limit:2});
   assert.equal(page.count,fixture.total);assert.deepEqual(page.items.map(x=>x.title),fixture.defaultFirst);
   if(fixture.newestFirst){
     const n=await query(viewer,titles,{limit:2,sort:[{field:'year',direction:'desc'}]});
     assert.deepEqual(n.items.map(x=>x.title),fixture.newestFirst);
   }
   return page;
 }
 await check(A,expected.member); const family=await check(B,expected.family), foreign=await check(C,expected.otherTenant);
 for(const filter of [
   where('id',expected.family.hiddenId),where('title',expected.family.hiddenPrefix,'prefix'),
   where('section','members'),where('id',expected.family.unpublishedId)
 ]){
   const page=await query(B,titles,{limit:1,filters:[filter]});
   assert.equal(page.count,0);assert.deepEqual(page.items,[]);assert.equal(page.nextOffset,null);
 }
 assert.equal((await query(C,titles,{limit:1,filters:[where('id','mint_orbit')]})).items[0].title,'Different Library');
 assert.equal(foreign.items[0].id,family.items[1].id);
 assert.equal((await post('open',B,{id:expected.family.hiddenId,accept:'webm_vp8_opus'})).status,403);
 assert.equal((await post('resume',B,{id:expected.family.hiddenId})).status,403);
 assert.equal((await post('open',C,{id:'coral_coast',accept:'webm_vp8_opus'})).status,403);

 const member=await open(A,1365), profile=await open(B,390), visitor=await open(C,390,'Different Library');
 const nav=p=>p.page.getByRole('navigation',{name:'Film collections'});
 const entry=(p,title)=>p.page.getByRole('button',{name:'Inspect '+title,exact:true});
 const choose=(p,name)=>press(nav(p).getByRole('button',{name,exact:true}),p.page);
 for(const [p,s] of [[member,expected.member],[profile,expected.family],[visitor,expected.otherTenant]]){
   await nav(p).getByRole('button',{name:s.sections.at(-1),exact:true}).waitFor();
   assert.deepEqual((await nav(p).getByRole('button').allTextContents()),['All films',...s.sections]);
 }
 assert.equal(await nav(profile).getByRole('button',{name:'Members preview',exact:true}).count(),0);
 assert.equal(await entry(profile,'Vault Preview').count(),0);
 assert.equal(await entry(visitor,'Mint Orbit').count(),0);
 await member.page.getByLabel('Sort films').selectOption({label:'Newest first'});
 await entry(member,'Vault Preview').waitFor();
 await select(member,'Vault Preview');
 await member.page.getByRole('heading',{name:'Vault Preview',exact:true}).waitFor();
 await member.page.getByText('Exclusive unfinished cut for members.',{exact:true}).waitFor();
 await choose(member,'Behind the scenes');await entry(member,'Silver Tide').waitFor();
 assert.equal(await member.page.getByRole('heading',{name:'Vault Preview',exact:true}).count(),0);
 await select(member,'Silver Tide');
 await screen(member,'catalog-desktop.png');

 await choose(profile,'Coming soon');
 await profile.page.getByText('No films match this view.',{exact:true}).waitFor();
 assert.equal(await profile.page.getByRole('navigation',{name:'Collection pages'}).count(),0);
 assert.equal(await entry(profile,'Mint Orbit').count(),0);
 await choose(profile,'Original studies');
 await profile.page.getByRole('navigation',{name:'Collection pages'}).getByText('1–2 of 3',{exact:true}).waitFor();
 const next=profile.page.getByRole('button',{name:'Next page',exact:true});
 await press(next,profile.page);await entry(profile,'Tidal Postcards').waitFor();
 await profile.page.getByRole('navigation',{name:'Collection pages'}).getByText('3–3 of 3',{exact:true}).waitFor();
 await profile.page.getByLabel('Sort films').selectOption({label:'Newest first'});
 await profile.page.getByRole('navigation',{name:'Collection pages'}).getByText('1–2 of 3',{exact:true}).waitFor();
 await entry(profile,'Tidal Postcards').waitFor();
 await select(profile,'Tidal Postcards');
 await screen(profile,'catalog-phone.png');
 await choose(profile,'Behind the scenes');await entry(profile,'Silver Tide').waitFor();
 assert.equal(await profile.page.getByRole('heading',{name:'Tidal Postcards',exact:true}).count(),0);
 const search=profile.page.getByRole('searchbox',{name:'Find a film'});
 await search.fill('Mint');await search.press('Enter');
 await profile.page.getByText('No films match this view.',{exact:true}).waitFor();
 await choose(profile,'All films');await entry(profile,'Mint Orbit').waitFor();
 assert.equal(await entry(profile,'Silver Tide').count(),0);
 await search.fill('Vault');await search.press('Enter');
 await profile.page.getByText('No films match this view.',{exact:true}).waitFor();
 assert.equal(await entry(profile,'Vault Preview').count(),0);

 for(const p of [member,profile,visitor]){
   assert.deepEqual(p.errors,[]);assert.deepEqual(p.external,[]);
   await p.ctx.close();
 }
 return {
   profiles:{member:expected.member.total,family:expected.family.total,otherTenant:expected.otherTenant.total},
   parentVisibilityBeforeExactPrefixSortAndCount:true,forgedSectionDenied:true,
   memberOnlyPlaybackAndResumeDenied:true,foreignTenantSameIdIsolated:true,unpublishedDenied:true,
   keyboardDetailFocus:true,staleSelectionCleared:true,emptyLibrary:true,scopedSearch:true,sortResetsPagination:true,
   viewports:[390,1365]
 };
}
async function sampleStream(context,opened,name){
 const r=await context.request.get(base+opened.path,{headers:{Range:'bytes=0-127'}});
 assert.equal(r.status(),206);assert.match(r.headers()['content-range'],/^bytes 0-127\/\d+$/);
 assert.equal((await r.body()).length,128);
 const media=await context.request.get(base+opened.path);
 assert.equal(media.status(),200);
 const bytes=await media.body();const file=join(work,name+'.webm');
 writeFileSync(file,bytes,{flag:'wx'});
 return {sha256:hash(bytes),probe:measure(file),range:206};
}
function actualTone(name){
 const file=join(work,name+'.webm');
 const info=JSON.parse(run(ffprobe,['-v','error','-select_streams','a','-show_entries','stream=codec_name','-of','json',file]));
 assert.equal(info.streams.length,1);
 const decode=spawnSync(ffmpeg,['-v','error','-nostdin','-ss','0.4','-i',file,'-t','0.5','-ac','1','-ar','8000','-f','s16le','-'],{cwd:work,timeout:6000});
 assert.equal(decode.status,0);const pcm=decode.stdout;assert(pcm.length>=7900);
 let edges=0,previous=pcm.readInt16LE(0);
 for(let i=2;i<pcm.length;i+=2){const n=pcm.readInt16LE(i);if(previous<=0&&n>0)edges++;previous=n;}
 return Math.round(edges/(pcm.length/16000));
}
let host;
try{
 host=await start();
 const catalogResult=await catalog();
 const hidden=await post('open',A,{id:'unreleased',accept:'webm_vp8_opus'});assert.equal(hidden.status,403);
 const directContext=await open(A,1365);
 const separate=await open(B,390);
 await select(directContext,'Coral Coast');
 const direct=await play(directContext,'Play film','coral');
 assert.equal(direct.opened.delivery.mode,'direct');assert.equal(direct.opened.delivery.transcoderStarted,false);assert.equal(direct.opened.delivery.encodeJob,null);
 const original=await sampleStream(directContext.ctx,direct.opened,'observed-direct');
 assert.equal(original.sha256,fixtureProof.coral_clip.sha256);
 assert.equal((await separate.ctx.request.get(base+direct.opened.path)).status(),403);
 await screen(directContext,'direct-desktop.png');
 const old=await checkpoint(directContext,4);
 assert.equal(old.sequence,1);
 const otherBefore=await post('resume',B,{id:'coral_coast'});assert.deepEqual(otherBefore.body,{ok:true,positionMs:0});
 assert.equal((await post('progress',B,{session:direct.opened.session,sequence:2,positionMs:1000})).status,403);
 const overlap=await open(A,390);
 await select(overlap,'Coral Coast');await overlap.page.getByText('Saved at 0:04',{exact:true}).waitFor();
 const newer=await play(overlap,'Resume film','coral');
 assert(Math.abs(newer.frame.mediaTime-old.positionMs/1000)<1,JSON.stringify(newer.frame));
 const backward=await checkpoint(overlap,2);
 assert(backward.positionMs<old.positionMs);
 assert.equal((await post('progress',A,{session:direct.opened.session,sequence:2,positionMs:5700})).status,409);
 const duplicate=await post('progress',A,{session:newer.opened.session,sequence:backward.sequence,positionMs:backward.positionMs});
 assert.equal(duplicate.status,200);assert.equal(duplicate.body.replayed,true);
 assert.equal((await post('progress',A,{session:newer.opened.session,sequence:backward.sequence,positionMs:5700})).status,409);
 await closePlayer(directContext);await closePlayer(overlap);await directContext.ctx.close();await overlap.ctx.close();
 await stop(host);host=await start();
 const resumedContext=await open(A,390);
 await select(resumedContext,'Coral Coast');
 await resumedContext.page.getByText('Saved at 0:02',{exact:true}).waitFor();
 const resumed=await play(resumedContext,'Resume film','coral');
 assert.equal(resumed.opened.resumeMs,backward.positionMs);
 assert(Math.abs(resumed.frame.mediaTime-backward.positionMs/1000)<1,JSON.stringify(resumed.frame));
 await screen(resumedContext,'resumed-phone.png');
 await closePlayer(resumedContext);
 const trackedId='mint_orbit', trackInput={id:trackedId,accept:'webm_vp8_opus'};
 const familyDefault=await post('resume',B,{id:trackedId});
 assert.deepEqual(familyDefault.body.tracks.audio.map(x=>x.id),['original','alternate']);
 assert.deepEqual(familyDefault.body.tracks.captions.map(x=>x.id),['english_cc']);
 assert.deepEqual(familyDefault.body.tracks.selected,{audioTrackId:'original',captionTrackId:null});
 assert.equal((await post('open',B,{...trackInput,audioTrackId:'unknown'})).status,403);
 assert.equal((await post('open',B,{...trackInput,captionTrackId:'member_notes'})).status,403);
 await select(separate,'Mint Orbit');
 const forced=await play(separate,'Play film','orbit');
 assert.equal(forced.opened.delivery.mode,'transcode');assert.equal(forced.opened.delivery.transcoderStarted,true);
 assert.equal(forced.opened.delivery.encodeJob,1,'Denied or direct requests must not consume an encode job');
 const converted=await sampleStream(separate.ctx,forced.opened,'observed-transcode');
 assert.notEqual(converted.sha256,fixtureProof.orbit_clip.sha256);
 assert.notEqual(converted.probe.video,fixtureProof.orbit_clip.probe.video);
 assert.equal(converted.probe.video,'vp8');assert.equal(converted.probe.audio,'opus');
 assert.deepEqual(converted.probe,forced.opened.delivery.output);
 assert.equal((await post('resume',B,{id:'coral_coast'})).body.positionMs,0);
 await screen(separate,'transcoded-phone.png');await closePlayer(separate);
 assert.equal((await separate.ctx.request.get(base+forced.opened.path)).status(),403);
 const originalHz=actualTone('observed-transcode');assert(Math.abs(originalHz-440)<=8,originalHz);
 await separate.page.getByLabel('Audio language').selectOption('alternate');
 await separate.page.getByLabel('Captions',{exact:true}).selectOption('english_cc');
 const alternate=await play(separate,'Play film','orbit');
 assert.equal(alternate.opened.delivery.encodeJob,2);
 assert.deepEqual(alternate.opened.selection,{audioTrackId:'alternate',captionTrackId:'english_cc'});
 const emitted=await sampleStream(separate.ctx,alternate.opened,'observed-alternate');
 const alternateHz=actualTone('observed-alternate');assert(Math.abs(alternateHz-880)<=8,alternateHz);
 assert.notEqual(converted.sha256,emitted.sha256);
 const caption=await separate.ctx.request.get(base+alternate.opened.caption.path);
 assert.equal(caption.status(),200);assert.match(await caption.text(),/Mint signal online/);
 assert.equal((await resumedContext.ctx.request.get(base+alternate.opened.caption.path)).status(),403);
 assert.equal((await separate.ctx.request.get(base+alternate.opened.path+'/captions/member_notes')).status(),403);
 const video=separate.page.locator('video');
 await video.evaluate(v=>{v.pause();v.currentTime=.4;});
 await separate.page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.currentTime<.8&&v.textTracks[0]?.mode==='showing'&&v.textTracks[0].activeCues?.length===0;});
 await video.evaluate(v=>{v.currentTime=1.6;});
 await separate.page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.textTracks[0]?.mode==='showing'&&v.textTracks[0].activeCues?.[0]?.text==='Mint signal online.';});
 await screen(separate,'selected-caption-phone.png');
 await video.evaluate(v=>{v.currentTime=2.8;});
 await separate.page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.currentTime>2.5&&v.textTracks[0]?.activeCues?.length===0;});
 await closePlayer(separate);
 assert.equal((await separate.ctx.request.get(base+alternate.opened.caption.path)).status(),403);
 await stop(host);host=await start();
 const preference=(await post('resume',B,{id:trackedId})).body.tracks.selected;
 const memberPreference=(await post('resume',A,{id:trackedId})).body.tracks.selected;
 assert.deepEqual(preference,{audioTrackId:'alternate',captionTrackId:'english_cc'});
 assert.deepEqual(memberPreference,{audioTrackId:'original',captionTrackId:null});
 const trackedRestart=await open(B,390);await select(trackedRestart,'Mint Orbit');
 await trackedRestart.page.getByLabel('Audio language').waitFor();
 assert.equal(await trackedRestart.page.getByLabel('Audio language').inputValue(),'alternate');
 assert.equal(await trackedRestart.page.getByLabel('Captions',{exact:true}).inputValue(),'english_cc');
 assert.deepEqual(trackedRestart.errors,[]);assert.deepEqual(trackedRestart.external,[]);
 // Planted negative controls: fabricated frame or wrong marker cannot satisfy
 // the independent canvas oracle; an actual withheld stream shows visible error.
 assert.throws(()=>checkPresented({...forced.frame,presentedFrames:0},'orbit'),/no presented/);
 assert.throws(()=>checkPresented(forced.frame,'coral'),/wrong decoded/);
 await select(resumedContext,'Coral Coast');const withheld=resumedContext.page;
 await withheld.route('**/playback/file/*',route=>route.abort());
 await press(withheld.getByRole('button',{name:'Resume film',exact:true}),withheld);
 await withheld.getByRole('alert').filter({hasText:'This film could not play'}).waitFor();
 assert.equal(await withheld.locator('video').evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames),0);
 for(const p of [directContext,separate,overlap,resumedContext]){
   assert.deepEqual(p.errors,[]);assert.deepEqual(p.external,[]);
 }
 const receipt={
  qualification:'functional browser qualification, not performance gate or Jellyfin parity',
  upstream:{serverCommit:'83d0d0e7f76e23e2e085c8ff67d28b772d35967d',webTag:'v12.4',webCommit:'0a580ce8df89282dfd120b6d5efb8e106da23bd5',upstreamInstrumented:false},
  runtimes:{browser:browser.version(),node:process.version,ffmpeg:run(ffmpeg,['-version']).split('\n')[0],ffprobe:run(ffprobe,['-version']).split('\n')[0]},
  fixtures:fixtureProof,
  catalog:catalogResult,
  tracks:{decodedHz:[originalHz,alternateHz],captionTimeline:fixture.captions[0],
    actualNativeTextTrack:true,unknownAndRestrictedDeniedBeforeEncode:true,foreignAndStoppedCaptionDenied:true,
    persistedAfterRestartAndDifferentContext:true,otherProfileDefault:true,
    selectionMode:'before starting or reopening playback, not streaming track changes'},
  generated:{root:manifest.composition.rootSha256,mediaPlan:manifest.mediaProfile.sha256,
    ui:hash(readFileSync(join(out,'pac-view.js'))),host:hash(readFileSync(join(out,'server.mjs')))},
  direct:{frame:direct.frame,ms:direct.clickToObservedPresentedMs,originalBytes:original,encoderJobs:0},
  forced:{frame:forced.frame,ms:forced.clickToObservedPresentedMs,actualOutput:converted,encoderJob:forced.opened.delivery.encodeJob},
  resume:{beforeMs:old.positionMs,backwardMs:backward.positionMs,frame:resumed.frame,ms:resumed.clickToObservedPresentedMs,afterRestart:true,differentBrowserContext:true},
  controls:{keyboard:true,viewportWidths:[390,1365],isolation:true,otherProfileStreamDenied:true,deniedBeforeEncoder:true,
    oldSessionDenied:true,duplicateCannotOverwrite:true,invalidFrameRejected:true,wrongSyntheticMarkerRejected:true,withheldStreamRenderedError:true,
    stoppedSessionDenied:true},
  limits:{cpuTranscodeOnly:true,playback:'bounded source and prebuffered transcode; no HLS, GPU or DRM',identity:'fixture roles, not general dynamic ACL'},
 };
 if(evidencePath)write(join(evidencePath,'media-qualification.json'),receipt);
 console.log(JSON.stringify(receipt,null,2));
}finally{
 await browser.close();await Promise.all([...children].map(stop));
}
