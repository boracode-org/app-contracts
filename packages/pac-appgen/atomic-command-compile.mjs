import {fieldPlan} from '../pac-compiler/query-profile.mjs';
import {cmp,object,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const sorted=o=>Object.keys(o).sort(cmp);
const unique=xs=>new Set(xs).size===xs.length;
const registry=(o,max)=>object(o)&&Object.keys(o).length<=max&&Object.keys(o).every(ident);
const need=(x,where)=>{if(!x)throw Error('Invalid atomic entity command: '+where);};
const same=(a,b)=>a.type===b.type&&a.currency===b.currency;
const numeric=f=>['int','money'].includes(f.type);
const json=x=>JSON.stringify(x);

export function compileAtomicCommand(name,raw,query,app,path) {
  need(shape(raw,['records','roles','bindings','input','before','after','set','returns']),path+' shape');
  need(registry(raw.records,6)&&Object.keys(raw.records).length>=2,path+' participant count (2–6)');
  need(list(raw.roles,16)&&raw.roles.length>0&&unique(raw.roles)&&raw.roles.every(r=>typeof r==='string'&&own(app.roles,r)),path+' roles');
  const roles=[...raw.roles].sort(cmp);
  const names=sorted(raw.records);
  const targets=names.map(alias=>{
    const p=path+'.records.'+alias;
    const participant=raw.records[alias];
    need(shape(participant,['entity','scope']),p+' shape');
    const entity=query.entities.findIndex(e=>e.name===participant.entity);
    need(entity>=0,p+' unknown entity');
    const detail=query.entities[entity];
    const slot=name=>detail.fields.findIndex(f=>f.name===name);
    need(roles.every(r=>own(detail.access,r)&&detail.access[r].read.includes(detail.id)),p+' role or ID grant missing');
    const kind=participant.scope?.kind;
    need(kind==='tenant'&&shape(participant.scope,['kind'])||kind==='owner'&&shape(participant.scope,['kind','field']),p+' scope');
    const owner=kind==='owner'?slot(participant.scope.field):null;
    if(kind==='owner')need(detail.fields[owner]?.type==='id'&&owner!==detail.id&&owner!==detail.tenant,p+' invalid owner field');
    return {alias,entity,detail,slot,owner,scope:participant.scope,
      readable:i=>i>=0&&roles.every(r=>detail.access[r].read.includes(i)),
      protected:new Set([detail.id,detail.tenant,owner,...detail.relations.map(r=>r.using),
        ...Object.values(detail.access).flatMap(access=>access.where.map(test=>test.index))])};
  });
  need(shape(raw.set,names)&&shape(raw.returns,names),path+' assignment and return coverage');
  need(registry(raw.input,16),path+' typed input');
  const input=sorted(raw.input).map(key=>fieldPlan(key,raw.input[key],path+'.input.'+key));
  function ref(value,p) {
    need(shape(value,['record','field']),p+' invalid field reference');
    const record=names.indexOf(value.record), target=targets[record], at=target?.slot(value.field);
    need(target?.readable(at),p+' field not readable');
    return {record,at,field:target.detail.fields[at]};
  }
  function rhs(value,field,p) {
    if(shape(value,['arg'])){
      const arg=input.findIndex(f=>f.name===value.arg);
      need(arg>=0&&same(input[arg],field),p+' incompatible argument');
      return {arg};
    }
    if(shape(value,['record','field'])){
      const other=ref(value,p);
      need(same(other.field,field),p+' incompatible field reference');
      return {record:other.record,at:other.at};
    }
    need(shape(value,['value'])&&validValue(field,value.value),p+' invalid literal');
    return {value:value.value};
  }
  function guards(phase) {
    need(list(raw[phase],16),path+' '+phase+' guards');
    return raw[phase].map((guard,i)=>{
      const p=path+'.'+phase+'.'+i;
      need(shape(guard,['ref','op','rhs','code']),p+' shape');
      const {record,at,field}=ref(guard.ref,p);
      need(['eq','ne'].includes(guard.op)||numeric(field)&&['lt','lte','gt','gte'].includes(guard.op),p+' unsupported operator');
      need(typeof guard.code==='string'&&/^RULE_[A-Z0-9_]{1,30}$/.test(guard.code),p+' failure code');
      return {record,at,op:guard.op,rhs:rhs(guard.rhs,field,p),code:guard.code};
    });
  }
  need(list(raw.bindings,12)&&raw.bindings.length>0,path+' bindings');
  const keys=new Set(), adjacency=targets.map(()=>new Set());
  const links=raw.bindings.map(link=>{
    need(shape(link,['from','relation','to']),path+' binding shape');
    const from=names.indexOf(link.from),to=names.indexOf(link.to);
    const source=targets[from],dest=targets[to];
    need(source&&dest&&from!==to,path+' unknown binding target');
    const relation=source.detail.relations.find(r=>r.name===link.relation);
    need(relation&&relation.entity===dest.entity&&source.readable(relation.using),path+' missing, mismatched or unreadable typed binding');
    const key=json([from,relation.name,to]);
    need(!keys.has(key),path+' duplicate binding');
    keys.add(key);
    adjacency[from].add(to);adjacency[to].add(from);
    return {from,to,using:relation.using,id:dest.detail.id,authority:{from:link.from,relation:link.relation,to:link.to}};
  }).sort((a,b)=>cmp(json(a.authority),json(b.authority)));
  const reached=new Set([0]);
  for(const item of reached) for(const next of adjacency[item])reached.add(next);
  need(reached.size===targets.length,path+' disconnected participants');
  const records=targets.map(target=>{
    const {alias,entity,detail,scope,owner,slot,readable}=target;
    const assignments=raw.set[alias],projection=raw.returns[alias];
    need(registry(assignments,12)&&Object.keys(assignments).length>0,path+' assignments '+alias);
    const set=sorted(assignments).map(field=>{
      const at=slot(field),assignment=assignments[field], p=path+'.set.'+alias+'.'+field;
      need(readable(at)&&!target.protected.has(at),p+' not writable');
      const type=detail.fields[at];
      need(shape(assignment,['op','rhs'])&&(assignment.op==='assign'||numeric(type)&&['add','sub'].includes(assignment.op)),p+' unsupported assignment');
      return {at,op:assignment.op,rhs:rhs(assignment.rhs,type,p)};
    });
    need(list(projection,16)&&unique(projection)&&projection.every(f=>readable(slot(f))),path+' unreadable output '+alias);
    const authority={entity:detail.name,scope:{kind:scope.kind,...(owner===null?{}:{field:detail.fields[owner].name})},
      fields:sorted(assignments)};
    return {alias,entity,owner,set,project:projection.map(slot).sort((a,b)=>a-b),authority};
  });
  return {name,atomic:true,roles,records,input,before:guards('before'),after:guards('after'),
    bindings:links.map(({from,to,using,id})=>({from,to,using,id})),
    authority:{roles,records:Object.fromEntries(records.map(r=>[r.alias,r.authority])),bindings:links.map(l=>l.authority),data:'synthetic'}};
}

export function sameAtomicAuthority(got,want) {
  if(!shape(got,['roles','records','bindings','data'])||got.data!==want.data||
     !Array.isArray(got.roles)||!unique(got.roles)||json([...got.roles].sort(cmp))!==json(want.roles)||
     !shape(got.records,Object.keys(want.records))||!list(got.bindings,12)||got.bindings.length!==want.bindings.length)return false;
  for(const [alias,expected] of Object.entries(want.records)){
    const record=got.records[alias];
    if(!shape(record,['entity','scope','fields'])||record.entity!==expected.entity||
      !shape(record.scope,Object.keys(expected.scope))||Object.keys(expected.scope).some(k=>record.scope[k]!==expected.scope[k])||
      !Array.isArray(record.fields)||!unique(record.fields)||json([...record.fields].sort(cmp))!==json(expected.fields))return false;
  }
  if(!got.bindings.every(b=>shape(b,['from','relation','to'])))return false;
  return json(got.bindings.map(b=>({from:b.from,relation:b.relation,to:b.to})).sort((a,b)=>cmp(json(a),json(b))))===json(want.bindings);
}
