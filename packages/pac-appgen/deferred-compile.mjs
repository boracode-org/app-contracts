import {cmp,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const need=(x,p)=>{if(!x)throw Error('Invalid deferred decision: '+p);};

export function compileDeferred(source,target,createRoles,init,related,path) {
  need(shape(source,['field','pending','decisions','roles'],['reverse']),path+' shape');
  const at=target.fields.findIndex(f=>f.name===source.field), field=target.fields[at];
  need(field?.type==='text'&&!target.relations.some(r=>r.using===at),path+' state must be a typed text field');
  const compatible=value=>typeof value==='string'&&value.trim().length>0&&validValue(field,value);
  const initial=init.find(entry=>entry.at===at)?.rhs;
  need(compatible(source.pending)&&initial&&own(initial,'value')&&initial.value===source.pending,path+' initial state must be a matching fixed literal');
  need(!Object.values(target.access).some(grant=>grant.where.some(test=>test.index===at)),path+' state cannot supply row authorization');
  const roles=source.roles;
  need(list(roles,8)&&roles.length>0&&new Set(roles).size===roles.length&&roles.every(role=>
    typeof role==='string'&&!createRoles.includes(role)&&own(target.access,role)&&
    target.access[role].read.includes(target.id)&&target.access[role].read.includes(at)),path+' decision principals must be separate authorized state readers');
  need(source.decisions&&typeof source.decisions==='object'&&!Array.isArray(source.decisions),path+' decision alternatives');
  const outcomes=Object.entries(source.decisions).sort(([a],[b])=>cmp(a,b));
  need(outcomes.length>=2&&outcomes.length<=8&&outcomes.every(([name,value])=>ident(name)&&compatible(value)&&value!==source.pending)&&
    new Set(outcomes.map(([,v])=>v)).size===outcomes.length,path+' distinct typed states and decision names required');
  const decisions=Object.fromEntries(outcomes);
  let reverse;
  if(own(source,'reverse')) {
    const spec=source.reverse;
    need(shape(spec,['decision','field'])&&own(decisions,spec.decision),path+' inverse links to a declared decision');
    const {entity,index,owner,set,input}=related;
    const fieldIndex=entity.fields.findIndex(v=>v.name===spec.field), original=set.find(v=>v.at===fieldIndex);
    const amount=original?.rhs&&own(original.rhs,'arg')?input[original.rhs.arg]:null;
    need(owner===null&&original?.op==='sub'&&amount?.type==='int'&&amount.min>=1,
      path+' inverse requires a positive typed integer decrement on a tenant-scoped related row');
    need(roles.every(role=>own(entity.access,role)&&entity.access[role].read.includes(entity.id)&&entity.access[role].read.includes(fieldIndex)),
      path+' inverse requires readable related row and affected field');
    reverse={entity:index,at:fieldIndex,arg:original.rhs.arg,decision:spec.decision};
  }
  return {plan:{at,pending:source.pending,decisions,roles:[...roles].sort(cmp),...(reverse?{reverse}:{})},
    authority:{field:field.name,pending:source.pending,decisions,roles:[...roles].sort(cmp),
      ...(reverse?{reverse:{...source.reverse,entity:related.entity.name,scope:'tenant'}}:{})}};
}
