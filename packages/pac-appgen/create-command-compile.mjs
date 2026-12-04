import {compileDeferred} from './deferred-compile.mjs';
import {fieldPlan} from '../pac-compiler/query-profile.mjs';
import {cmp,object,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['created','constructor','prototype'].includes(x);
const sorted=o=>Object.keys(o).sort(cmp);
const unique=xs=>new Set(xs).size===xs.length;
const need=(x,path)=>{if(!x)throw Error('Invalid create command: '+path);};
const same=(a,b)=>a.type===b.type&&a.currency===b.currency;
const numeric=f=>['int','money'].includes(f.type);
const registry=(o,max)=>object(o)&&Object.keys(o).length<=max&&Object.keys(o).every(ident);
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(sorted(x).map(k=>[k,canonical(x[k])])):x;

export function compileCreateCommand(name,cmd,query,app,path){
  need(shape(cmd,['records','create','roles','input','before','set','returns'],['defer']),path+' shape');
  need(registry(cmd.records,1)&&Object.keys(cmd.records).length===1,path+' one existing linked record is required');
  need(list(cmd.roles,16)&&cmd.roles.length>0&&unique(cmd.roles)&&
    cmd.roles.every(r=>typeof r==='string'&&own(app.roles,r)),path+' roles');
  const roles=[...cmd.roles].sort(cmp), [alias]=Object.keys(cmd.records);
  const selected=cmd.records[alias];
  need(shape(selected,['entity','scope']),path+' related record');
  const recordIndex=query.entities.findIndex(entity=>entity.name===selected.entity);
  const record=query.entities[recordIndex];
  const entitySlot=(entity,name)=>entity.fields.findIndex(f=>f.name===name);
  const roleVisible=(entity,i)=>i>=0&&roles.every(role=>own(entity.access,role)&&entity.access[role].read.includes(i));
  need(record&&roleVisible(record,record.id),path+' missing related record type or ID grant');
  const kind=selected.scope?.kind;
  need(kind==='tenant'&&shape(selected.scope,['kind'])||kind==='owner'&&shape(selected.scope,['kind','field']),path+' related record scope');
  const recordOwner=kind==='owner'?entitySlot(record,selected.scope.field):null;
  if(recordOwner!==null)need(record.fields[recordOwner]?.type==='id'&&recordOwner!==record.id&&recordOwner!==record.tenant,path+' invalid related owner');
  const created=cmd.create;
  need(shape(created,['entity','owner','fields'],['nonblank']),path+' create shape');
  const createIndex=query.entities.findIndex(e=>e.name===created.entity), target=query.entities[createIndex];
  need(target&&roleVisible(target,target.id),path+' creation type or ID grant missing');
  const owner=entitySlot(target,created.owner);
  const nonblank=own(created,'nonblank')?created.nonblank:[];
  need(list(nonblank,8)&&unique(nonblank)&&nonblank.every(f=>{
    const at=entitySlot(target,f);
    return roleVisible(target,at)&&target.fields[at].type==='text';
  }),path+' nonblank checks require readable text fields');
  need(target.fields[owner]?.type==='id'&&owner!==target.id&&owner!==target.tenant,path+' invalid host-authorized owner field');
  need(roles.every(role=>target.access[role].where.some(predicate=>predicate.index===owner&&predicate.actor===true)),
    path+' creator read policy must be scoped to the host owner');
  const fixed=new Set([target.id,target.tenant,owner]);
  need(shape(created.fields,target.fields.filter((_,i)=>!fixed.has(i)).map(f=>f.name)),path+' set every non-host field, never identity, tenant or owner');
  need(registry(cmd.input,16),path+' typed inputs');
  const input=sorted(cmd.input).map(key=>fieldPlan(key,cmd.input[key],path+'.input.'+key));
  function operand(value,field,p,allowRecord){
    if(shape(value,['arg'])){
      const arg=input.findIndex(x=>x.name===value.arg);
      need(arg>=0&&same(input[arg],field),p+' incompatible argument');
      return {arg};
    }
    if(allowRecord&&shape(value,['record','field'])){
      const at=entitySlot(record,value.field);
      need(value.record===alias&&roleVisible(record,at)&&same(record.fields[at],field),p+' incompatible or unreadable source field');
      return {record:at};
    }
    need(shape(value,['value'])&&validValue(field,value.value),p+' invalid literal');
    return {value:value.value};
  }
  const authorityInputs=new Set(Object.values(target.access).flatMap(a=>a.where.map(p=>p.index)));
  const links=[];
  const init=sorted(created.fields).map(name=>{
    const at=entitySlot(target,name), field=target.fields[at], value=created.fields[name], p=path+'.create.fields.'+name;
    const related=target.relations.filter(rel=>rel.using===at);
    if(related.length){
      need(related.every(rel=>rel.entity===recordIndex)&&shape(value,['record','field'])&&
        value.record===alias&&value.field===record.fields[record.id].name,p+' relation requires scoped primary ID binding');
      links.push({field:name,record:alias,key:value.field});
    }
    if(authorityInputs.has(at))need(shape(value,['value']),p+' authorization attributes need fixed literals, not caller values');
    return {at,rhs:operand(value,field,p,true)};
  });
  need(links.length>0,path+' explicit typed relation required');
  need(list(cmd.before,10),path+' before guards');
  const before=cmd.before.map((entry,i)=>{
    const p=path+'.before.'+i;
    need(shape(entry,['field','op','rhs','code']),p+' shape');
    const at=entitySlot(record,entry.field), field=record.fields[at];
    need(roleVisible(record,at),p+' unreadable guard');
    need(['eq','ne'].includes(entry.op)||numeric(field)&&['lt','lte','gt','gte'].includes(entry.op),p+' unsupported operator');
    need(typeof entry.code==='string'&&/^RULE_[A-Z0-9_]{1,30}$/.test(entry.code),p+' invalid failure code');
    return {at,op:entry.op,code:entry.code,rhs:operand(entry.rhs,field,p,false)};
  });
  const protectedFields=new Set([record.id,record.tenant,recordOwner,...record.relations.map(r=>r.using),
    ...Object.values(record.access).flatMap(a=>a.where.map(t=>t.index))]);
  need(shape(cmd.set,[alias])&&registry(cmd.set[alias],12),path+' update map');
  const set=sorted(cmd.set[alias]).map(name=>{
    const entry=cmd.set[alias][name], at=entitySlot(record,name),field=record.fields[at],p=path+'.set.'+name;
    need(roleVisible(record,at)&&!protectedFields.has(at),p+' not writable');
    need(shape(entry,['op','rhs'])&&(entry.op==='assign'||numeric(field)&&['add','sub'].includes(entry.op)),p+' unsupported assignment');
    return {at,op:entry.op,rhs:operand(entry.rhs,field,p,false)};
  });
  const defer=own(cmd,'defer')?compileDeferred(cmd.defer,target,roles,init,{entity:record,index:recordIndex,owner:recordOwner,set,input},path+'.defer'):null;
  need(shape(cmd.returns,['created',alias]),path+' return projections');
  const project=(entity,fields)=>{
    need(list(fields,16)&&unique(fields)&&fields.every(f=>roleVisible(entity,entitySlot(entity,f))),path+' unreadable output');
    return fields.map(f=>entitySlot(entity,f)).sort((a,b)=>a-b);
  };
  return {
    name,creation:true,roles,input,before,...(defer?{defer:defer.plan}:{}),
    records:[{alias,entity:recordIndex,owner:recordOwner,set,project:project(record,cmd.returns[alias])}],
    create:{entity:createIndex,owner,init,nonblank:nonblank.map(f=>entitySlot(target,f)),project:project(target,cmd.returns.created)},
    authority:{roles,records:{[alias]:{entity:record.name,scope:{kind,...(recordOwner===null?{}:{field:selected.scope.field})},
      fields:sorted(cmd.set[alias])}},create:{entity:target.name,owner:created.owner,fields:sorted(created.fields)},links,data:'synthetic',...(defer?{defer:defer.authority}:{})}
  };
}
export function sameCreateAuthority(got,want) {
  if(!shape(got,['roles','records','create','links','data',...(want.defer?['defer']:[])])||!Array.isArray(got.roles)||!Array.isArray(got.links)||
    !shape(got.records,Object.keys(want.records))||!shape(got.create,['entity','owner','fields'])||
    !Array.isArray(got.create.fields))return false;
  for(const row of Object.values(got.records))if(!shape(row,['entity','scope','fields'])||!Array.isArray(row.fields))return false;
  if(want.defer&&(!shape(got.defer,['field','pending','decisions','roles',...(want.defer.reverse?['reverse']:[])])||!Array.isArray(got.defer.roles)))return false;
  const normalize=x=>canonical({...x,roles:[...x.roles].sort(cmp),
    records:Object.fromEntries(Object.entries(x.records).map(([alias,row])=>[alias,{...row,fields:[...row.fields].sort(cmp)}])),
    create:{...x.create,fields:[...x.create.fields].sort(cmp)},
    ...(x.defer?{defer:{...x.defer,roles:[...x.defer.roles].sort(cmp)}}:{}),
    links:x.links.map(canonical).sort((a,b)=>cmp(JSON.stringify(a),JSON.stringify(b)))});
  return JSON.stringify(normalize(got))===JSON.stringify(normalize(want));
}
