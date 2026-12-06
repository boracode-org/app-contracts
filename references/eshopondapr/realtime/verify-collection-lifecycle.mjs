import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {collectionLifecycleModel,orderProjectionModel} from '../../../packages/pac-appgen/collection-lifecycle-formal.mjs';

const [generated,jar]=process.argv.slice(2);
assert(generated&&jar,'usage: verify-collection-lifecycle.mjs GENERATED_DIR TLA2TOOLS_JAR');
const plan=JSON.parse(readFileSync(join(generated,'command-plan.json')));
const command=plan.commands.find(c=>c.name==='submit_reviewed_basket');
const results=[];
for(const [fault,violates,model=collectionLifecycleModel] of [['none',null],['late_cancel','DeadlineWinner'],['partial_hold','AtomicHold'],['double_hold','AtomicHold'],...(command.collection.lifecycle.payment?[['early_pay','AtomicHold'],['lost_release','AtomicHold']]:[]),...(command.collection.lifecycle.projection?[
  ['none',null,orderProjectionModel],['ship_unpaid','PaidBeforeShipment',orderProjectionModel],
  ['split_projection','ProjectionParity',orderProjectionModel],['wrong_desk','AssignedBeforeShipment',orderProjectionModel]]:[])]){
  const work=mkdtempSync(join(tmpdir(),'pac-checkout-tlc-'));
  const {name,artifacts}=model(command,{fault});
  for(const [file,bytes] of Object.entries(artifacts)){
    if(!violates)assert.equal(readFileSync(join(generated,file),'utf8'),bytes);
    writeFileSync(join(work,file),bytes);
  }
  const run=spawnSync('java',['-XX:+UseParallelGC','-Xmx256m','-cp',resolve(jar),'tlc2.TLC','-workers','1','-seed','1','-config',name+'.cfg',name],
    {cwd:work,timeout:25_000,encoding:'utf8'});
  if(!violates){assert.equal(run.status,0,run.stdout+'\n'+run.stderr);assert.match(run.stdout,/No error has been found/);}
  else {assert.ok(run.status>0,run.stdout+'\n'+run.stderr);assert.match(run.stdout,new RegExp('Invariant '+violates+' is violated'));}
  results.push({model:name,fault,violates,observed:true});
}
console.log(JSON.stringify({scope:'Committed-state bounded model only; no storage, adapter, or liveness refinement',results},null,2));
