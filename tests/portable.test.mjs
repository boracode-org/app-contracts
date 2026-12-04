import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {bindSystem,bundles,client} from '../src/system.mjs';
import {createMemoryStore} from '../src/runtime.mjs';
import {compileContract,compatibility} from '../src/contract.mjs';
import {verifyScenarios,graphqlInvoker} from '../src/conformance.mjs';
const focus=bundles['focus-ledger'],ride=bundles['ridealong-lab'];
test('no RideAlong dependency: same runner binds Focus Ledger and generates a separate API',async()=>{
 const a=bindSystem(focus);
 const steps=await verifyScenarios(focus.contract,client(a.fetch,undefined,focus));
 assert.equal(steps.length,6);assert.ok(steps.every(s=>s.passed));
 assert.equal(a.runtime.ledger().length,2);
 assert.ok(a.artifacts.openapi.paths['/api/finishBlock']);
 assert.equal(a.artifacts.openapi.paths['/api/capture'],undefined);
 assert.deepEqual(a.artifacts.mcp.tools.map(t=>t.name),['session']);
 assert.equal((await client(a.fetch,undefined,focus)('session',{},'observer')).completed,1);
 const b=bindSystem(focus);
 assert.ok((await verifyScenarios(focus.contract,graphqlInvoker(focus.contract,b.fetch))).every(s=>s.passed));
});
test('MCP stdio runs the alternate bundle without a runner change',async()=>{
 const c=new Client({name:'portable-contract-verify',version:'1.0.0'});
 await c.connect(new StdioClientTransport({command:process.execPath,args:['src/stdio.mjs','focus-ledger']}));
 try{
  assert.deepEqual((await c.listTools()).tools.map(t=>t.name),['session']);
  assert.equal((await c.callTool({name:'session',arguments:{sessionId:'sample'}})).structuredContent.phase,'idle');
  assert.equal((await c.callTool({name:'finishBlock',arguments:{sessionId:'sample',commandId:'try'}})).isError,true);
 }finally{await c.close()}
});
test('contract compiler rejects missing bindings and unsafe exports before serving',()=>{
 const missing=structuredClone(ride.contract);missing.operations.extra={...missing.operations.appointment,output:undefined,result:'appointment'};
 assert.throws(()=>bindSystem({...ride,contract:missing}),/Missing handler/);
 const unsafe=structuredClone(ride.contract);unsafe.operations.capture.agent=true;
 assert.throws(()=>compileContract(unsafe),/read-only/);
 const wrong=structuredClone(ride.contract);wrong.operations.score.result='missing';
 assert.throws(()=>compileContract(wrong),/reference/);
});
test('detect write policy change, schema drift and removals; permit a new query',()=>{
 const update=structuredClone(focus.contract);
 update.operations.history={...update.operations.session,output:undefined,result:'session'};
 assert.deepEqual(compatibility(focus.contract,update),[]);
 delete update.operations.finishBlock;
 update.scenarios[0].steps=update.scenarios[0].steps.filter(x=>x.operation!=="finishBlock");
 update.operations.session.roles=['operator'];
 update.operations.startBlock.input.commandId.pattern='^[a-z]+$';
 assert.deepEqual(compatibility(focus.contract,update),['session: access policy changed; explicit review required','startBlock: input schema changed','finishBlock: removed']);
});
test('store replacement: reopen runtime and replay exactly once, reject wrong contract revision',async()=>{
 const store=createMemoryStore();
 const first=bindSystem(focus,{store}),run=client(first.fetch,undefined,focus);
 await run('startBlock',{commandId:'start'});await run('finishBlock',{commandId:'finish'});
 const second=bindSystem(focus,{store}),reopen=client(second.fetch,undefined,focus);
 assert.equal((await reopen('finishBlock',{commandId:'finish'})).completed,1);
 assert.equal(second.runtime.ledger().length,2);
 assert.throws(()=>bindSystem(ride,{store}).runtime.ledger(),/explicit migration required/);
});
test('bad domain output and failed store writes cannot leave a half commit',async()=>{
 const domain={...focus.domain,operations:{...focus.domain.operations,startBlock:()=>({state:{phase:'focused',completed:0},result:{phase:'bad'}})}};
 const first=bindSystem({...focus,domain}),run=client(first.fetch,undefined,focus);
 await assert.rejects(run('startBlock',{commandId:'bad'}),{code:'INTERNAL'});
 assert.equal((await run('session')).phase,'idle');
 assert.deepEqual(first.runtime.ledger(),[]);
 const memory=createMemoryStore(),store={load:memory.load,commit(){throw Error('simulated unavailable store')}};
 const second=bindSystem(focus,{store}),call=client(second.fetch,undefined,focus);
 await assert.rejects(call('startBlock',{commandId:'bad'}),{code:'INTERNAL'});
 assert.deepEqual(second.runtime.ledger(),[]);
});
