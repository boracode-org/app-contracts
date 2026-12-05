import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {compileQueryProfile} from '../../packages/pac-compiler/query-profile.mjs';
import {createQueryEngine,bindQueryRead} from '../../packages/pac-compiler/query-runtime.mjs';
import {compileView} from '../../packages/pac-appgen/view-compile.mjs';
import {compileMedia} from '../../packages/pac-appgen/media-compile.mjs';

const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const raw=read('./contracts/catalog.json'), data=read('./fixtures/catalog.json');
const plan=compileQueryProfile(raw),q='viewable_titles';
const family={tenant:'fieldlight',id:'alex',role:'family_viewer'};
const member={tenant:'fieldlight',id:'blair',role:'viewer'};
const remote={tenant:'secondary',id:'alex',role:'family_viewer'};
const filter=(field,value,op='eq')=>({filters:[{field,op,value}]});
const work=mkdtempSync(join(tmpdir(),'pac-catalog-independent-'));
const generated=join(work,'generated');
const here=fileURLToPath(new URL('.',import.meta.url));
const build=fileURLToPath(new URL('../../packages/pac-appgen/build.mjs',import.meta.url));
const built=spawnSync(process.execPath,[build,join(here,'app.pac.json'),join(here,'scenarios.json'),generated],{encoding:'utf8',timeout:15000});
assert.equal(built.status,0,built.stderr);
const {createSQLiteQueryFixture,createSQLiteQueryEngine,toStore}=await import(pathToFileURL(join(generated,'query-sqlite.mjs')));
const sqlitePlan=JSON.parse(readFileSync(join(generated,'query-plan.json')));
const vectors=read('./catalog-acceptance-vectors.json');

test('parent ACL excludes counts, exact IDs and search in both browser-portable and SQLite plans',()=>{
  const portable=createQueryEngine(plan,data);
  const path=join(work,'profiles.sqlite');createSQLiteQueryFixture(sqlitePlan,data,path);
  const sqlite=createSQLiteQueryEngine(sqlitePlan,path);
  const cases=[
    [member,q,{},vectors.member.total],[family,q,{},vectors.family.total],[remote,q,{},vectors.otherTenant.total],
    [family,q,filter('id','archive_notes'),0],[family,q,filter('title','Vault','prefix'),0],
    [family,q,filter('section','members'),0],[family,q,filter('id','unreleased'),0],
    [family,q,{...filter('section','originals'),limit:1,offset:1},3]
  ];
  try{
    for(const [actor,name,input,total] of cases){
      const p=portable.run(actor,name,input),s=sqlite.run(actor,name,input);
      assert.equal(p.count,total);assert.deepEqual(s,p);
      if(total===0)assert.deepEqual([s.items,s.nextOffset],[[],null]);
    }
    for(const [actor,expected] of [[member,vectors.member.sections],[family,vectors.family.sections],[remote,vectors.otherTenant.sections]]){
      assert.deepEqual(sqlite.run(actor,'viewable_sections',{}).items.map(x=>x.title),expected);
    }
  }finally{sqlite.close();}
});

test('missing same-tenant parent fails fixture admission and remains invisible in SQLite',()=>{
  const missing=structuredClone(data);missing.section=missing.section.filter(x=>x.id!=='members');
  assert.throws(()=>createQueryEngine(plan,missing));
  const path=join(work,'orphan-control.sqlite');createSQLiteQueryFixture(sqlitePlan,data,path);
  const db=new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('DELETE FROM pac_q_data_section WHERE id=? AND library=?').run(toStore({type:'id'},'members'),toStore({type:'id'},'fieldlight'));
  db.close();
  const sql=createSQLiteQueryEngine(sqlitePlan,path);
  try{assert.equal(sql.run(member,q,filter('id','archive_notes')).count,0);assert.equal(sql.run(member,q,{}).count,4);}
  finally{sql.close();}
});

test('compiler rejects missing relations and target identity authority; runtime rejects an invalid relation index',()=>{
  assert.throws(()=>compileQueryProfile({...raw,queries:{...raw.queries,[q]:{...raw.queries[q],requireVisibleRelations:['not_declared']}}}),/REQUIRED_RELATION/);
  const bad=structuredClone(raw);
  bad.queries.viewable_sections.roles=['viewer'];
  bad.entities.section.access.family_viewer.read=bad.entities.section.access.family_viewer.read.filter(x=>x!=='id');
  assert.throws(()=>compileQueryProfile(bad),/REQUIRED_RELATION_AUTHORITY/);
  const altered=structuredClone(plan);altered.queries.find(x=>x.name===q).visibleRelations=[999];
  assert.throws(()=>bindQueryRead(altered),/Invalid required relation/);
});

test('contract-only navigation change alters the generated view; untyped navigation is blocked',async()=>{
  const digest=x=>createHash('sha256').update(x).digest('hex');
  const query={plan,manifest:{sha256:digest(JSON.stringify(plan))}};
  const rawMedia=read('./contracts/playback.json');
  const leaf=source=>({source,path:'contracts/player.view.json',sha256:digest(JSON.stringify(source))});
  const media=compileMedia([{source:rawMedia,path:'contracts/playback.json',sha256:digest(JSON.stringify(rawMedia))}],query);
  const source=readFileSync(new URL('./contracts/DESIGN.md',import.meta.url),'utf8');
  const designs=[{source,path:'contracts/DESIGN.md',sha256:digest(source)}];
  const initial=read('./contracts/player.view.json');
  const compile=s=>compileView([leaf(s)],designs,query,null,null,null,media);
  const old=await compile(initial), edited=structuredClone(initial);
  edited.collection.navigation.labels.all='Every recording';
  edited.collection.navigation.sorts.reverse();
  const updated=await compile(edited);
  assert.notEqual(updated.manifest.sha256,old.manifest.sha256);
  assert.equal(updated.manifest.queryPlanSha256,old.manifest.queryPlanSha256);
  assert.equal(updated.files['pac.view-theme.css'],old.files['pac.view-theme.css']);
  assert.match(updated.files['pac.view.json'],/Every recording/);
  edited.collection.navigation.match='story';
  await assert.rejects(compile(edited),/navigation requires a visible section relation/);
});
