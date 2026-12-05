import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const repo=fileURLToPath(new URL('../',import.meta.url));
const source=join(repo,'references/eshopondapr/realtime');
const work=mkdtempSync(join(tmpdir(),'pac-brand-contract-'));
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const write=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n');
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
function build(root,out){
  return spawnSync(process.execPath,[join(repo,'packages/pac-appgen/build.mjs'),
    join(root,'app.pac.json'),join(root,'scenarios.json'),out],{encoding:'utf8',timeout:15000});
}
function pins(root){
  const p=join(root,'contracts/composed.json'),c=read(p);
  c.imports.find(x=>x.path==='view.json').sha256=hash(join(root,'contracts/view.json'));
  write(p,c);
  const a=join(root,'app.pac.json'),r=read(a);
  r.imports.find(x=>x.path==='contracts/composed.json').sha256=hash(p);
  write(a,r);
}
const inventory=out=>readdirSync(out,{recursive:true,withFileTypes:true}).filter(x=>x.isFile())
  .map(x=>join(x.parentPath,x.name).slice(out.length+1)).sort().map(p=>[p,hash(join(out,p))]);

test('eShop brand catalog is reproducible and only authorized contract bindings drive navigation',()=>{
  const first=join(work,'a'), second=join(work,'b'), third=join(work,'c'), root=join(work,'source');
  for(const out of [first,second]){
    const r=build(source,out);
    assert.equal(r.status,0,r.stderr);
  }
  assert.deepEqual(inventory(first),inventory(second));
  const base=read(join(first,'pac.view.json'));
  assert.equal(base.collection.navigation.route,'/queries/buyer_brands');
  assert.equal(base.collection.navigation.labels.all,'All brands');
  assert.equal(base.collection.watch,'/subscriptions/buyer_catalog_live');

  cpSync(source,root,{recursive:true});
  const view=join(root,'contracts/view.json'),v=read(view);
  v.collection.navigation.labels.all='Browse every brand';
  v.collection.navigation.sorts.reverse();
  write(view,v);pins(root);
  const edited=build(root,third);
  assert.equal(edited.status,0,edited.stderr);
  const changed=read(join(third,'pac.view.json'));
  assert.equal(changed.collection.navigation.labels.all,'Browse every brand');
  assert.equal(changed.collection.navigation.sorts[0].direction,'desc');
  for(const file of ['query-plan.json','subscription-plan.json','pac-view.js','command-plan.json'])
    assert.equal(hash(join(first,file)),hash(join(third,file)),file);
  v.collection.navigation.match='id';
  write(view,v);pins(root);
  const invalid=build(root,join(work,'invalid'));
  assert.notEqual(invalid.status,0);
  assert.match(invalid.stderr,/navigation requires a visible section relation/);
});
