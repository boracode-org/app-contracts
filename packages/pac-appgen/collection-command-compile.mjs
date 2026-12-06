import {fieldPlan} from '../pac-compiler/query-profile.mjs';
import {cmp,object,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';

const identifier=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const entries=x=>Object.keys(x).sort(cmp);
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(entries(x).map(k=>[k,canonical(x[k])])):x;
export const sameCollectionAuthority=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));

export function compileCollectionCommand(name,cmd,query,app,path){
  const need=(x,why)=>{if(!x)throw Error('Invalid collection command: '+path+' '+why);};
  need(shape(cmd,['collection','roles','input','effect'],['total','lifecycle']), 'shape');
  const c=cmd.collection;
  need(shape(c,['entity','owner','active','consume','fields','limit']), 'collection shape');
  const entity=query.entities.findIndex(e=>e.name===c.entity), e=query.entities[entity];
  need(e,'unknown entity');
  const slot=f=>e.fields.findIndex(x=>x.name===f), owner=slot(c.owner);
  need(e.fields[owner]?.type==='id'&&owner!==e.tenant&&owner!==e.id,'invalid owner field');
  need(list(cmd.roles,16)&&cmd.roles.length&&new Set(cmd.roles).size===cmd.roles.length&&cmd.roles.every(r=>
    own(app.roles,r)&&own(e.access,r)&&e.access[r].where.some(q=>q.index===owner&&q.actor)), 'owner policy required');
  const roles=[...cmd.roles].sort(cmp);
  const visible=at=>at>=0&&roles.every(r=>e.access[r].read.includes(at));
  need(visible(e.id)&&list(c.fields,16)&&c.fields.length&&new Set(c.fields).size===c.fields.length&&c.fields.every(k=>visible(slot(k))), 'readable projection');
  need(Number.isInteger(c.limit)&&c.limit>=1&&c.limit<=100,'collection limit');
  need(shape(c.active,['field','op','value'])&&['eq','gt'].includes(c.active.op),'active predicate');
  const at=slot(c.active.field), f=e.fields[at];
  need(visible(at)&&validValue(f,c.active.value)&&(c.active.op==='eq'||['int','money'].includes(f.type)),'active field');
  need(![e.id,e.tenant,owner,...e.relations.map(r=>r.using),...Object.values(e.access).flatMap(a=>a.where.map(q=>q.index))].includes(at),'cannot consume a protected field');
  need(validValue(f,c.consume)&&!(c.active.op==='eq'?c.consume===c.active.value:c.consume>c.active.value),'consume must leave the active set');
  need(object(cmd.input)&&entries(cmd.input).length<=8&&entries(cmd.input).every(identifier),'inputs');
  const input=entries(cmd.input).map(k=>fieldPlan(k,cmd.input[k],path+'.input.'+k));
  need(shape(cmd.effect,['type','delayMs'])&&identifier(cmd.effect.type)&&Number.isSafeInteger(cmd.effect.delayMs)&&cmd.effect.delayMs>=0&&cmd.effect.delayMs<=86400000,'bounded effect');
  let total=null;
  if(own(cmd,'total')){
    need(shape(cmd.total,['quantity','unit']), 'total shape');
    const quantity=slot(cmd.total.quantity),unit=slot(cmd.total.unit);
    need(visible(quantity)&&visible(unit)&&c.fields.includes(cmd.total.quantity)&&c.fields.includes(cmd.total.unit)&&e.fields[quantity].type==='int'&&(e.fields[quantity].min>=1||quantity===at&&c.active.op==='gt'&&c.active.value>=0)&&e.fields[unit].type==='money'&&e.fields[unit].min>=0,'total needs projected nonnegative quantity and money');
    need(BigInt(e.fields[quantity].max)*BigInt(e.fields[unit].max)*BigInt(c.limit)<=BigInt(Number.MAX_SAFE_INTEGER),'total exceeds exact integer range');
    total={quantity,unit,currency:e.fields[unit].currency};
  }

  let lifecycle=null;
  if(own(cmd,'lifecycle')){
    const l=cmd.lifecycle;
    need(shape(l,['submit','cancel','expire','reserve']),'lifecycle shape');
    const action=(name,from)=>{
      const edges=app.machine.edges.filter(e=>e[1]===name), spec=own(app.actions,name)?app.actions[name]:null;
      need(identifier(name)&&edges.length===1&&spec&&(!from||edges[0][0]===from)&&identifier(spec.emit)&&(!from||Object.keys(spec.input).length===0&&spec.checks.length===0&&Object.keys(spec.set).length===0),'unbound lifecycle action');
      return {name,from:edges[0][0],to:edges[0][2],roles:[...spec.roles].sort(cmp),event:spec.emit};
    };
    const submit=action(l.submit), cancel=action(l.cancel,submit.to), expire=action(l.expire,submit.to);
    const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
    need(same(submit.roles,roles)&&same(cancel.roles,roles)&&expire.roles.every(r=>!roles.includes(r))&&cancel.to!==expire.to&&
      cancel.to!==submit.to&&expire.to!==submit.to,'lifecycle authority or progress');
    need(shape(l.reserve,['accept','reject','entity','key','quantity','available']),'reservation shape');
    const accept=action(l.reserve.accept,expire.to),reject=action(l.reserve.reject,expire.to);
    const stock=query.entities.findIndex(x=>x.name===l.reserve.entity), target=query.entities[stock];
    need(target&&same(accept.roles,reject.roles)&&accept.roles.every(r=>!roles.includes(r)&&!expire.roles.includes(r)&&own(target.access,r))&&
      accept.to!==expire.to&&reject.to!==expire.to&&accept.to!==reject.to,'reservation authority or progress');
    const key=slot(l.reserve.key),quantity=slot(l.reserve.quantity),
      available=target.fields.findIndex(f=>f.name===l.reserve.available);
    need(e.fields[key]?.type==='id'&&e.fields[quantity]?.type==='int'&&(e.fields[quantity].min>=1||quantity===at&&c.active.op==='gt'&&c.active.value>=0)&&
      c.fields.includes(l.reserve.key)&&c.fields.includes(l.reserve.quantity)&&
      e.relations.some(r=>r.using===key&&r.entity===stock),'reservation requires a projected typed relation and quantity');
    const f=target.fields[available];
    need(f?.type==='int'&&f.min===0&&available!==target.id&&available!==target.tenant&&
      !target.relations.some(r=>r.using===available)&&!Object.values(target.access).some(a=>a.where.some(g=>g.index===available))&&
      accept.roles.every(r=>target.access[r].read.includes(available)), 'invalid available inventory field');
    need([submit,cancel,expire,accept,reject].every(x=>x.roles.length>0)&&
      new Set([cancel.name,expire.name,accept.name,reject.name]).size===4,'ambiguous lifecycle');
    lifecycle={submit,cancel,expire,accept,reject,stock,key:l.reserve.key,quantity:l.reserve.quantity,available};
  }
  return {name,entity,owner,roles,input,set:[{at}],project:c.fields.map(slot).sort((a,b)=>a-b),
    collection:{active:{at,op:c.active.op,value:c.active.value},consume:c.consume,limit:c.limit,total,effect:cmd.effect,...(lifecycle?{lifecycle}:{})},
    authority:{data:'synthetic',roles,entity:c.entity,scope:{kind:'owner',field:c.owner},collection:c,effect:cmd.effect,...(total?{total:cmd.total}:{}),...(lifecycle?{lifecycle:cmd.lifecycle}:{})}};
}
