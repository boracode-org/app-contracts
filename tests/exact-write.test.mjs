import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compose} from '../packages/pac-appgen/compose.mjs';
import {compileApp} from '../packages/pac-appgen/compile.mjs';
import {createApp} from '../packages/pac-appgen/runtime.mjs';
import {fileURLToPath} from 'node:url';
const {app}=await compose(fileURLToPath(new URL('../examples/commerce-checkout/product.pac.json',import.meta.url)));
const max=Number.MAX_SAFE_INTEGER, exact=['sub',['add',max,2],max];
function make(edit=()=>{}){
 const source=structuredClone(app); edit(source.actions.reserve);
 const {plan}=compileApp(source), writes=[];
 const initial=createApp(plan).snapshotForHost();
 const runtime=createApp(plan,{restored:{...initial,state:'awaiting_stock',fields:{...initial.fields,quantity:1}},persist:s=>writes.push(s)});
 return {runtime,writes,call:(role='stock_operator')=>runtime.dispatch({id:'test',role},'reserve',{key:'reserve-test',revision:0,input:{}})};
}
test('exact intermediates and original snapshot drive actual reserve dispatch',()=>{
 const {runtime,writes,call}=make(a=>{a.set.stock=exact;a.set.reserved=['field','stock'];});
 const r=call();
 assert.equal(r.ok,true);assert.equal(r.fields.stock,2);assert.equal(r.fields.reserved,3);
 assert.equal(r.revision,1);assert.equal(r.events[0].type,'stock_reserved');
 assert.equal(Object.keys(runtime.snapshotForHost().receipts).length,1);
 assert.deepEqual(call(),r);assert.equal(writes.length,1);
});
test('false guard, denied role and late out-of-range write leave full snapshot and persistence untouched',()=>{
 const variants=[
  [a=>a.checks.push({rule:['eq',exact,1],code:'EXACT_FALSE'}),'stock_operator','EXACT_FALSE'],
  [a=>a.set.reserved_bottle=['add',max,2],'stock_operator','STATE_INVARIANT'],
  [()=>{},'shopper','ROLE_DENIED']
 ];
 for(const [edit,role,code] of variants){
  const {runtime,writes,call}=make(edit),before=runtime.snapshotForHost();
  assert.equal(call(role).code,code);assert.deepEqual(runtime.snapshotForHost(),before);assert.equal(writes.length,0);
 }
});
