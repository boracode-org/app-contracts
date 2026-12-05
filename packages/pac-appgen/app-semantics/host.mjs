import {compile as machine} from '../../pac-compiler/spec.mjs';
import {checkFieldWrite} from '../ownership.mjs';

const own=(o,k)=>Object.hasOwn(o,k);
const dict=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const fail=msg=>{throw Error(msg);};
const check=(b,m)=>b||fail(m);
const same=(a,b)=>[...a].sort().join()===[...b].sort().join();
const exact=(v,a)=>dict(v)&&same(Object.keys(v),a);
const fieldValues={boolean:v=>typeof v==='boolean','bounded-safe-integer':(v,f)=>Number.isSafeInteger(v)&&v>=f.min&&v<=f.max};
const stepNames=['entry','titles','machine','groupLabels','stateFields','actionHandlers','complete'];
const actionNames=['action','roles','integrationEvent','input','guards','writes'];
const list=(xs,expected)=>Array.isArray(xs)&&xs.length===expected.length&&new Set(xs).size===xs.length&&same(xs,expected);

export function createValidator(p){
 const d=p?.diagnostics;
 const malformed='invalid app semantics compiler contract';
 check(p?.schema==='pac.app-semantics-compiler/v1'&&list(p.program,stepNames)&&list(p.actionProgram,actionNames)&&
  dict(d)&&Object.values(d).every(x=>typeof x==='string'&&x.length<=120)&&
  exact(p.budgets,['keyCount','labelChars','expressionDepth','guardCount'])&&
  Object.entries({keyCount:40,labelChars:240,expressionDepth:8,guardCount:12}).every(([k,max])=>Number.isSafeInteger(p.budgets[k])&&p.budgets[k]>0&&p.budgets[k]<=max)&&
  exact(p.fields,['boolean','integer'])&&Object.values(p.fields).every(x=>own(fieldValues,x))&&dict(p.references)&&
  Object.values(p.references).every(x=>['fields','input'].includes(x))&&dict(p.operators)&&
  Object.values(p.operators).every(x=>x&&['same','integer','boolean'].includes(x.operands)&&own(p.fields,x.result))&&
  exact(p.patterns,['identifier','code'])&&p.patterns.identifier==='^[a-z][a-z0-9_]{0,31}$'&&p.patterns.code==='^[A-Z][A-Z0-9_]{0,40}$',
  malformed);
 const id=new RegExp(p.patterns.identifier),upper=new RegExp(p.patterns.code);
 const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=p.budgets.labelChars;
 const valid=(f,v)=>own(p.fields,f.type)&&fieldValues[p.fields[f.type]](v,f);
 function entries(o,name){
  check(dict(o)&&Object.keys(o).length<=p.budgets.keyCount,name);
  for(const [k] of Object.entries(o))check(id.test(k)&&!p.forbiddenKeys.includes(k),d.unsafeKeyPrefix+name+d.unsafeKeySuffix);
  return Object.entries(o);
 }
 function constraint(f){
  check(dict(f)&&own(p.fields,f.type),d.fieldType);
  if(p.fields[f.type]==='bounded-safe-integer')check(Number.isSafeInteger(f.min)&&Number.isSafeInteger(f.max)&&f.min<=f.max,d.bounds);
 }
 function type(x,scope,depth=0){
  check(depth<=p.budgets.expressionDepth,d.depth);
  if(typeof x==='boolean')return 'boolean';
  if(Number.isSafeInteger(x))return 'integer';
  check(Array.isArray(x)&&typeof x[0]==='string',d.expression);
  const [op,a,b]=x;
  if(own(p.references,op)){
   const store=scope[p.references[op]];
   check(x.length===2&&own(store,a),d.reference);
   return store[a].type;
  }
  check(x.length===3&&own(p.operators,op),d.operator);
  const {operands,result}=p.operators[op],l=type(a,scope,depth+1),r=type(b,scope,depth+1);
  check(l===r&&(operands==='same'||l===operands),d.operands);
  return result;
 }
 function validate(source){
  let m,events,services;
  const fields=new Map(),emitted=new Set();
  function action(k,a){
   const primitives={
    action:()=>check(events.delete(k)&&exact(a,p.actionKeys)&&label(a.label)&&typeof a.service==='string'&&services.has(a.service),d.action+k),
    roles:()=>check(Array.isArray(a.roles)&&a.roles.length>0&&a.roles.every(x=>own(source.roles,x)),d.roles),
    integrationEvent:()=>{check(id.test(a.emit)&&!emitted.has(a.emit),d.integrationEvent);emitted.add(a.emit);},
    input:()=>{for(const [,f] of entries(a.input,'input'))constraint(f);},
    guards:()=>{
     check(Array.isArray(a.checks)&&a.checks.length<=p.budgets.guardCount,d.guardList);
     for(const g of a.checks)check(exact(g,p.guardKeys)&&upper.test(g.code)&&type(g.rule,{fields:source.fields,input:a.input})==='boolean',d.guard);
    },
    writes:()=>{
     for(const [field,x] of entries(a.set,'writes')){
      const target=fields.get(field);
      const status=checkFieldWrite(services.get(a.service),target?.id??-1,target?.owner??-1);
      if(status==='UNKNOWN_STATE_FIELD'||status==='FIELD_WRITE_OWNER_MISMATCH')fail(d.write+field);
      if(status!==null)fail('PAC ownership pass integrity check failed');
      check(type(x,{fields:source.fields,input:a.input})===source.fields[field].type,d.assignment);
     }
    }
   };
   for(const op of p.actionProgram)primitives[op]();
  }
  const primitives={
   entry:()=>check(exact(source,p.entryKeys)&&source.schema===p.inputSchema,d.entry),
   titles:()=>check(label(source.title)&&label(source.description),d.titles),
   machine:()=>{m=machine(source.machine);check(m.ok,JSON.stringify(m.diagnostics));events=new Set(m.spec.edges.map(x=>x[1]));},
   groupLabels:()=>{
    for(const group of p.sections)for(const [,v] of entries(source[group],group))check(label(v),d.groupLabel);
    services=new Map(Object.keys(source.services).sort().map((name,index)=>[name,index]));
   },
   stateFields:()=>{
    for(const [k,f] of entries(source.fields,'fields')){
     constraint(f);check(label(f.label)&&typeof f.owner==='string'&&services.has(f.owner)&&valid(f,f.initial),d.stateField+k);
     fields.set(k,{id:fields.size,owner:services.get(f.owner)});
    }
   },
   actionHandlers:()=>{for(const [k,a] of entries(source.actions,'actions'))action(k,a);},
   complete:()=>check(events.size===0,d.complete)
  };
  for(const op of p.program)primitives[op]();
  return {machine:m,emitted:[...emitted]};
 }
 return Object.freeze({validate,valid});
}
