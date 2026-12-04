import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import React,{act} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRoot} from 'react-dom/client';
import {JSDOM} from 'jsdom';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createSystem,identities,contract,client} from '../src/system.mjs';
import {createServer} from '../src/node-http.mjs';
import {createController} from '../src/workflow.mjs';
import {Workflow,domRenderers} from '../src/view.mjs';
import {replica,offlineDemo} from '../src/notes.mjs';
const id={appointmentId:'demo-1'};
const complete=async run=>{
 await assert.rejects(run('capture',{commandId:'early'}),{code:'CONSENT_REQUIRED'});
 assert.equal((await run('recordConsent',{commandId:'decline',granted:false})).phase,'declined');
 await assert.rejects(run('capture',{commandId:'again'}),{code:'CONSENT_REQUIRED'});
 assert.equal((await run('recordConsent',{commandId:'grant',granted:true})).phase,'ready');
 const captured=await run('capture',{commandId:'capture'});
 assert.equal(captured.phase,'captured');
 assert.deepEqual(await run('capture',{commandId:'capture'}),captured);
 await assert.rejects(run('score',{commandId:'capture'}),{code:'ID_CONFLICT'});
 await assert.rejects(run('score',{commandId:'mgr'},'manager'),{code:'FORBIDDEN'});
 return run('score',{commandId:'score'});
};
test('identical consent, retry and score outcome in script runner and real Node HTTP',async()=>{
 const isolated=createSystem(),remote=createSystem(),server=createServer(remote);
 server.listen(0,'127.0.0.1'); await once(server,'listening');
 try{
  const browserLike=client(isolated.fetch),http=client(fetch,'http://127.0.0.1:'+server.address().port);
  const a=await complete(browserLike),b=await complete(http);
  assert.deepEqual(a,b);assert.equal(a.score,20);assert.equal(a.evidenceSecond,16);
  assert.deepEqual(isolated.runtime.ledger(),remote.runtime.ledger());
  assert.equal(remote.runtime.ledger().length,4);
  assert.deepEqual(await http('appointment',{},'manager'),b);
  await assert.rejects(http('appointment',{},'outside'),{code:'FORBIDDEN'});
 }finally{await new Promise(resolve=>server.close(resolve))}
});
const req=(path,body,token)=>new Request('http://runner'+path,{method:'POST',headers:token?{authorization:'Bearer '+token}:{},body:JSON.stringify(body)});
test('schema enforcement, unknown operation and no identity fail closed',async()=>{
 const sys=createSystem();
 assert.equal((await sys.fetch(req('/api/appointment',id))).status,401);
 assert.equal((await sys.fetch(req('/api/constructor',id,'demo-rep'))).status,404);
 assert.equal((await sys.fetch(req('/api/capture',{...id,commandId:'k',role:'rep'},'demo-rep'))).status,400);
 assert.equal((await sys.fetch(req('/api/appointment',{...id,team:'demo'},'demo-outside'))).status,400);
 assert.equal((await sys.fetch(req('/api/appointment',id,'demo-outside'))).status,403);
 assert.equal((await sys.fetch(req('/api/appointment',{x:'x'.repeat(17000)},'demo-rep'))).status,413);
 assert.deepEqual(sys.runtime.ledger(),[]);
});
test('GraphQL is executable and shares state and policy with REST',async()=>{
 const sys=createSystem(), run=client(sys.fetch);
 const gql=async(query,token='demo-rep')=>(await sys.fetch(req('/graphql',{query},token))).json();
 assert.equal((await gql('mutation { capture(appointmentId:"demo-1",commandId:"a"){phase} }')).errors[0].message,'Grant consent before capturing the fixture.');
 await gql('mutation { recordConsent(appointmentId:"demo-1",commandId:"b",granted:true){phase} }');
 assert.equal((await run('appointment')).phase,'ready');
 await run('capture',{commandId:'c'});
 const scored=await run('score',{commandId:'d'});
 const result=await gql('{ appointment(appointmentId:"demo-1"){score phase evidenceSecond} }','demo-manager');
 assert.deepEqual(JSON.parse(JSON.stringify(result.data.appointment)),{score:scored.score,phase:'scored',evidenceSecond:16});
 assert.ok((await gql('{ appointment(appointmentId:"demo-1"){phase} }','demo-outside')).errors);
});
test('MCP uses the same typed projection and scope; writes not published',async()=>{
 const sys=createSystem();
 const actual=await complete(client(sys.fetch));
 assert.deepEqual(sys.callTool('appointment',id,identities.manager).structuredContent,actual);
 assert.equal(sys.callTool('appointment',id,identities.outside).isError,true);
 assert.equal(sys.callTool('recordConsent',id,identities.rep).isError,true);
 const c=new Client({name:'conformance',version:'0.0.1'});
 const transport=new StdioClientTransport({command:process.execPath,args:['src/stdio.mjs']});
 await c.connect(transport);
 try {
  assert.deepEqual((await c.listTools()).tools.map(t=>t.name),['appointment']);
  assert.equal((await c.callTool({name:'appointment',arguments:id})).structuredContent.phase,'awaiting');
  assert.equal((await c.callTool({name:'capture',arguments:id})).isError,true);
 }finally{await c.close()}
});
test('generated artifact coverage tracks the contract',async()=>{
 const {artifacts}=createSystem();
 assert.deepEqual(Object.values(artifacts.openapi.paths).map(e=>e.post.operationId),Object.keys(contract.operations));
 for(const [name,op] of Object.entries(contract.operations)){
  assert.match(artifacts.graphql,new RegExp(name+'\\('));
  assert.deepEqual(artifacts.openapi.paths['/api/'+name].post.requestBody.content['application/json'].schema.properties,op.input);
 }
 assert.deepEqual(artifacts.mcp.tools.map(t=>t.name),['appointment']);
});
test('trace excludes input, transcript and app identity, with exact replay status',async()=>{
 const events=[],sys=createSystem({observe:e=>events.push(e),clock:()=>7});
 await complete(client(sys.fetch));
 assert.ok(events.some(e=>e.outcome==='replayed'));
 assert.ok(events.some(e=>e.outcome==='FORBIDDEN'));
 assert.ok(events.every(e=>Object.keys(e).sort().join(',')==='durationMs,operation,outcome,surface'));
 assert.ok(events.every(e=>e.durationMs===0));
});
test('Yjs replicas converge with out-of-order and duplicate updates, independent of consent',()=>{
 const a=replica(),b=replica(),c=replica(),sys=createSystem();
 try{
  a.add('a1','one');const a1=a.export();a.add('a2','two');const a2=a.export();
  b.add('b1','three');const b1=b.export();
  for(const [r,updates] of [[a,[b1]],[b,[a2,a1,a1]],[c,[b1,a2,b1,a1]]])for(const u of updates)r.merge(u);
  assert.deepEqual(a.list(),b.list());assert.deepEqual(a.list(),c.list());assert.equal(c.list().length,3);
  assert.equal(sys.runtime.execute('appointment',id,identities.rep).phase,'awaiting');
 }finally{a.close();b.close();c.close()}
});
test('same React view renders directly to memory with no browser',async()=>{
 const ctrl=createController(client(createSystem().fetch));
 await ctrl.run('recordConsent',{granted:true});
 await ctrl.run('capture');await ctrl.run('score');
 const html=renderToStaticMarkup(React.createElement(Workflow,{controller:ctrl,renderers:domRenderers,runMerge:offlineDemo}));
 assert.match(html,/20\/100/);assert.match(html,/evidence at 16s/);
});
test('React DOM interaction in jsdom, no Chromium or listening server',async()=>{
 const dom=new JSDOM('<div id="root"></div>');
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const ctrl=createController(client(createSystem().fetch)),root=createRoot(document.getElementById('root'));
 const click=async text=>act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent===text).click());
 try{
  await act(async()=>root.render(React.createElement(Workflow,{controller:ctrl,renderers:domRenderers,runMerge:offlineDemo})));
  await click('Capture fixture');assert.match(document.querySelector('[role=status]').textContent,/Grant consent/);
  await click('Grant consent');await click('Capture fixture');await click('Score appointment');
  assert.match(document.body.textContent,/evidence at 16s/);
  await click('Switch to manager');
  assert.equal([...document.querySelectorAll('button')].find(b=>b.textContent==='Score appointment').disabled,true);
  await click('Merge offline notes');assert.match(document.body.textContent,/Two replicas converged/);
 }finally{await act(async()=>root.unmount());dom.window.close();globalThis.IS_REACT_ACT_ENVIRONMENT=false}
});
test('Ink terminal entry point prints the same verified result and exits zero',async()=>{
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const {stdout}=await promisify(execFile)(process.execPath,['src/tui.mjs','--snapshot'],{timeout:6000});
 assert.match(stdout,/20\/100/);assert.match(stdout,/evidence at 16s/);assert.match(stdout,/Two replicas converged/);
});
