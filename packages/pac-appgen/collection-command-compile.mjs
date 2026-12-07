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
    need(shape(l,['submit','cancel','expire','reserve'],['dispatch','payment','projection']),'lifecycle shape');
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
    const phases=[submit.to,expire.to,accept.to,cancel.to,reject.to];
    need(new Set(phases.slice(0,3)).size===3&&phases.slice(3).every(x=>!phases.slice(0,3).includes(x)),'non-progressing lifecycle');
    let dispatch,payment;
    if(own(l,'dispatch')){
      const d=l.dispatch;
      need(shape(d,['driver','batch'])&&d.driver==='dapr_signal'&&Number.isInteger(d.batch)&&d.batch>=1&&d.batch<=8,
        'bounded Dapr dispatch');
      dispatch={...d};
    }
    if(own(l,'payment')){
      const p=l.payment;
      need(shape(p,['adapter','accept','reject','input','fixtures'])&&p.adapter==='synthetic'&&input.some(f=>f.name===p.input&&f.type==='id'),
        'synthetic payment binding');
      const yes=action(p.accept,accept.to),no=action(p.reject,accept.to);
      need(same(yes.roles,no.roles)&&yes.roles.length>0&&
        yes.roles.every(r=>![...roles,...expire.roles,...accept.roles].includes(r)&&own(target.access,r)&&target.access[r].read.includes(available))&&
        !phases.slice(0,3).includes(yes.to)&&!phases.slice(0,3).includes(no.to)&&yes.to!==no.to&&
        ![cancel.to,reject.to].includes(yes.to)&&new Set([cancel.name,expire.name,accept.name,reject.name,yes.name,no.name]).size===6,
        'payment must use an independent service and terminal fixture outcomes');
      const fixtures=p.fixtures;
      need(object(fixtures)&&Object.keys(fixtures).length>=2&&Object.keys(fixtures).length<=8&&
        Object.keys(fixtures).every(k=>identifier(k)&&['accept','reject'].includes(fixtures[k]))&&
        new Set(Object.values(fixtures)).size===2,'explicit accept/reject fixtures required');
      payment={adapter:p.adapter,yes,no,input:p.input,fixtures};
    }
    let projection;
    if(own(l,'projection')){
      const p=l.projection;
      need(payment&&total&&shape(p,['entity','owner','state','amount','display','assignment','finalize'],['lines','reviewedRecord'])&&
        shape(p.assignment,['field','id']),'typed order projection');
      const index=query.entities.findIndex(x=>x.name===p.entity), dest=query.entities[index];
      need(dest&&index!==entity&&index!==stock&&dest.fields.length===7&&!dest.relations.length,'dedicated typed order entity');
      const pos=x=>dest.fields.findIndex(f=>f.name===x), owner=pos(p.owner), status=pos(p.state), amount=pos(p.amount), display=pos(p.display), assigned=pos(p.assignment.field);
      const final=action(p.finalize,payment.yes.to);
      const values=[...phases,payment.yes.to,payment.no.to,final.to];
      need(new Set([dest.id,dest.tenant,owner,status,amount,display,assigned]).size===7&&
        dest.fields[owner]?.type==='id'&&dest.fields[assigned]?.type==='id'&&validValue(dest.fields[assigned],p.assignment.id)&&
        dest.fields[display]?.type==='text'&&dest.fields[display].maxLength>=36&&dest.fields[status]?.type==='text'&&values.every(x=>validValue(dest.fields[status],x))&&
        !values.slice(0,-1).includes(final.to)&&app.machine.terminal.includes(final.to)&&
        dest.fields[amount]?.type==='money'&&dest.fields[amount].currency===total.currency&&dest.fields[amount].min===0&&
        BigInt(dest.fields[amount].max)>=BigInt(e.fields[total.quantity].max)*BigInt(e.fields[total.unit].max)*BigInt(c.limit),
        'order projection field types, amount range, or final state');
      const scoped=(role,at)=>own(dest.access,role)&&dest.access[role].where.some(g=>g.index===at&&g.actor)&&
        [dest.id,status,amount,display].every(i=>dest.access[role].read.includes(i));
      need(roles.every(r=>scoped(r,owner))&&final.roles.length>0&&
        final.roles.every(r=>![...roles,...expire.roles,...accept.roles,...payment.yes.roles].includes(r)&&scoped(r,assigned))&&
        Object.keys(dest.access).every(r=>roles.includes(r)||final.roles.includes(r)),
        'projection roles must use buyer ownership or independent assignment');
      let lines;
      if(own(p,'lines')){
        const l=p.lines;
        need(shape(l,['entity','order','owner','assigned','fields'])&&object(l.fields)&&Object.keys(l.fields).length>=1&&Object.keys(l.fields).length<=8,
          'order-line projection shape');
        const target=query.entities.findIndex(x=>x.name===l.entity), child=query.entities[target];
        need(child&&![entity,stock,index].includes(target)&&child.fields.length===5+Object.keys(l.fields).length,
          'dedicated typed order-line target');
        const loc=f=>child.fields.findIndex(x=>x.name===f), parent=loc(l.order), ownerAt=loc(l.owner), deskAt=loc(l.assigned);
        const reserved=[child.id,child.tenant,parent,ownerAt,deskAt];
        const rel=child.relations.findIndex(x=>x.using===parent&&x.entity===index);
        need(reserved.every(i=>child.fields[i]?.type==='id')&&new Set(reserved).size===5&&
          rel>=0&&child.relations.length===1&&query.entities.every(x=>!x.relations.some(r=>r.entity===target)),
          'lines require one outgoing parent binding and no incoming relation');
        const roleScoped=(role,field)=>own(child.access,role)&&child.access[role].where.some(x=>x.index===field&&x.actor);
        need(roles.every(r=>roleScoped(r,ownerAt))&&final.roles.every(r=>roleScoped(r,deskAt))&&Object.keys(child.access).every(r=>roles.includes(r)||final.roles.includes(r))&&
          query.queries.filter(q=>q.entity===target).every(q=>q.visibleRelations?.includes(rel)), 'order-line access must match parent visibility');
        const fields=entries(l.fields).map(name=>{
          const source=l.fields[name], at=loc(name), from=e.fields[slot(source)], to=child.fields[at];
          need(!reserved.includes(at)&&c.fields.includes(source)&&from&&to?.type===from.type&&to.currency===from.currency&&
            (from.type!=='text'||to.maxLength>=from.maxLength)&&
            (!['int','money'].includes(from.type)||to.min<=from.min&&to.max>=from.max),
            'line projection field must preserve a typed snapshot value');
          return {at,source};
        });
        lines={entity:target,parent,owner:ownerAt,assigned:deskAt,fields,limit:c.limit};
      }
      let reviewedRecord;
      if(own(p,'reviewedRecord')){
        const r=p.reviewedRecord;
        need(shape(r,['reference','source','sourceOwner','entity','order','owner','assigned','fields'])&&
          input.some(f=>f.name===r.reference&&f.type==='id')&&r.reference!==payment.input&&object(r.fields)&&
          entries(r.fields).length>=1&&entries(r.fields).length<=8,'reviewed record shape');
        const source=query.entities.findIndex(x=>x.name===r.source), dest=query.entities.findIndex(x=>x.name===r.entity);
        const src=query.entities[source], dst=query.entities[dest];
        need(src&&dst&&new Set([source,dest,entity,index,stock,...(lines?[lines.entity]:[])]).size===(lines?6:5)&&
          src.relations.length===0&&dst.fields.length===5+entries(r.fields).length,'dedicated review source and snapshot');
        const sourceOwner=src.fields.findIndex(f=>f.name===r.sourceOwner);
        const slot=f=>dst.fields.findIndex(x=>x.name===f);
        const parent=slot(r.order), buyer=slot(r.owner), desk=slot(r.assigned);
        const locked=[dst.id,dst.tenant,parent,buyer,desk];
        const relation=dst.relations.findIndex(x=>x.using===parent&&x.entity===index);
        const scoped=(e,role,at)=>own(e.access,role)&&e.access[role].where.some(g=>g.index===at&&g.actor);
        need(src.fields[sourceOwner]?.type==='id'&&![src.id,src.tenant].includes(sourceOwner)&&roles.every(role=>scoped(src,role,sourceOwner))&&
          Object.keys(src.access).every(role=>roles.includes(role))&&
          query.queries.every(q=>q.entity!==source)&&query.entities.every(e=>!e.relations.some(rel=>rel.entity===source)),
          'review source must be owner scoped and unavailable outside review');
        need(new Set(locked).size===5&&locked.every(i=>dst.fields[i]?.type==='id')&&relation>=0&&dst.relations.length===1&&
          roles.every(role=>scoped(dst,role,buyer))&&final.roles.every(role=>scoped(dst,role,desk))&&
          Object.keys(dst.access).every(role=>roles.includes(role)||final.roles.includes(role))&&
          query.entities.every(x=>!x.relations.some(rel=>rel.entity===dest)),'snapshot must bind both parent and principal');
        const paths=query.queries.filter(q=>q.entity===dest);
        need(paths.length&&paths.every(q=>q.requireId&&q.visibleRelations?.includes(relation)&&
          q.select.every(f=>f.relation===null)),'snapshot must only be directly accessible by exact order ID');
        const fields=entries(r.fields).map(name=>{
          const at=slot(name), from=src.fields.findIndex(f=>f.name===r.fields[name]);
          need(!locked.includes(at)&&![src.id,src.tenant,sourceOwner].includes(from)&&src.fields[from]?.type==='text'&&
            dst.fields[at]?.type==='text'&&dst.fields[at].maxLength>=src.fields[from].maxLength&&
            roles.every(role=>src.access[role].read.includes(from)),'snapshot must preserve authorized typed text');
          return {name,at,from};
        });
        reviewedRecord={reference:r.reference,source,sourceOwner,entity:dest,parent,buyer,desk,fields};
      }
      projection={entity:index,owner,status,amount,display,assigned,assignment:p.assignment.id,final,...(lines?{lines}:{}),...(reviewedRecord?{reviewedRecord}:{})};
    }
    lifecycle={submit,cancel,expire,accept,reject,stock,key:l.reserve.key,quantity:l.reserve.quantity,available,
      ...(dispatch?{dispatch}:{}),...(payment?{payment}:{}),...(projection?{projection}:{})};
  }
  return {name,entity,owner,roles,input,set:[{at}],project:c.fields.map(slot).sort((a,b)=>a-b),
    collection:{active:{at,op:c.active.op,value:c.active.value},consume:c.consume,limit:c.limit,total,effect:cmd.effect,...(lifecycle?{lifecycle}:{})},
    authority:{data:'synthetic',roles,entity:c.entity,scope:{kind:'owner',field:c.owner},collection:c,effect:cmd.effect,...(total?{total:cmd.total}:{}),...(lifecycle?{lifecycle:cmd.lifecycle}:{})}};
}
