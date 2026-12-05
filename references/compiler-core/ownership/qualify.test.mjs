import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';
import {createApp} from '../../../packages/pac-appgen/runtime.mjs';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
const here=new URL('.',import.meta.url);
const source=JSON.parse(readFileSync(new URL('app.pac.json',here)));
const digest=x=>createHash('sha256').update(x).digest('hex');
const plan=s=>JSON.stringify(compileApp(s).plan,null,2)+'\n';
const raw=(writer_service,field_id,owner_service)=>({writer_service,field_id,owner_service});
function decide(bytes,input,role='compiler'){
 const app=createApp(JSON.parse(bytes)),cmd={key:'proof_0001',revision:0,input},actor={id:'bounded_test',role};
 const receipt=app.dispatch(actor,'check_write',cmd);
 if(receipt.ok){
  assert.equal(app.read().revision,1);
  assert.equal(app.read().fields.accepted,true);
  assert.equal(app.dispatch(actor,'check_write',cmd).revision,receipt.revision);
 }else{
  assert.equal(app.read().revision,0);
  assert.equal(app.read().fields.accepted,false);
 }
 return receipt.ok?'ACCEPT':receipt.code;
}
function writes(s){
 const id=keys=>new Map([...keys].sort().map((name,index)=>[name,index]));
 const fields=id(Object.keys(s.fields)), services=id(Object.keys(s.services));
 return Object.entries(s.actions).flatMap(([action,d])=>Object.keys(d.set).map(field=>({action,field,input:raw(
   services.get(d.service)??-1,fields.get(field)??-1,services.get(s.fields[field]?.owner)??-1)})));
}
test('generated ownership pass has deterministic bytes and rejects independent forbidden writes',()=>{
 const p=plan(source);assert.equal(plan(source),p);
 assert.equal(digest(p),'257c7e58c497f1b4bdaad903b29ebf4295a27c4278faaa55b9073112c4554a73');
 for(const [input,expected,role] of [
  [raw(3,7,3),'ACCEPT'],[raw(4,7,3),'FIELD_WRITE_OWNER_MISMATCH'],
  [raw(-1,-1,-1),'UNKNOWN_ACTION_SERVICE'],[raw(0,-1,-1),'UNKNOWN_STATE_FIELD'],[raw(0,0,-1),'UNKNOWN_STATE_OWNER'],
  [raw(-2,0,0),'BAD_INPUT'],[raw('3',7,3),'BAD_INPUT'],[{...raw(0,7,0),allow:true},'BAD_INPUT'],[raw(0,0,0),'ROLE_DENIED','observer']
 ])assert.equal(decide(p,input,role),expected);
});
test('generated pass checks itself and composed eShop, and contract mutation changes admission',async()=>{
 const p=plan(source);
 const e=(await compose(fileURLToPath(new URL('../../eshopondapr/ordering.pac.json',here)))).app;
 const self=writes(source).find(x=>x.action==='check_write'&&x.field==='accepted');
 const order=writes(e).find(x=>x.action==='submit_order'&&x.field==='subtotal_minor');
 assert.equal(decide(p,self.input),'ACCEPT');assert.equal(decide(p,order.input),'ACCEPT');
 const altered=structuredClone(e);altered.actions.submit_order.service='payment';
 assert.equal(decide(p,writes(altered).find(x=>x.action==='submit_order'&&x.field==='subtotal_minor').input),'FIELD_WRITE_OWNER_MISMATCH');
 const changed=structuredClone(source);changed.actions.check_write.checks[3].rule=['eq',['arg','writer_service'],0];
 assert.equal(decide(plan(changed),raw(3,7,3)),'FIELD_WRITE_OWNER_MISMATCH');
});
