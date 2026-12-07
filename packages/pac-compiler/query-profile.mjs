// Declarative, fail-closed frontend for a domain-independent, portable read profile.
import {PLAN_VERSION, opTypes, cmp, object, shape, own, list, validValue, requiredRelation} from './query-runtime.mjs';
export const QUERY_PROFILE = 'pac.query-profile/v1';
const ident = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(value) &&
  !['constructor','prototype'].includes(value);
const sorted = value => Object.keys(value).sort(cmp);
const unique = array => new Set(array).size === array.length;
const registry = (x,max,empty = false) => object(x) && Object.keys(x).length <= max &&
  (empty || Object.keys(x).length > 0) && Object.keys(x).every(ident);
const choices = (x,max,check,empty = false) => list(x,max) && (empty || x.length > 0) && unique(x) && x.every(check);
const requiredKeys = (value,keys,path,optional) => need(shape(value,keys,optional),'SHAPE',path);
const usage = (code,path) => Object.assign(new Error(code + ' at ' + path), {code,path});
const need = (condition,code,path) => { if (!condition) throw usage(code,path); };

export function fieldPlan(name, value, path) {
  need(object(value),'FIELD',path);
  if (['id','bool'].includes(value.type)) {
    requiredKeys(value,['type'],path);
    return {name,type:value.type};
  }
  if (value.type === 'text') {
    requiredKeys(value,['type'],path,['maxLength']);
    const maxLength = own(value,'maxLength') ? value.maxLength : 240;
    need(Number.isSafeInteger(maxLength) && maxLength >= 1 && maxLength <= 4096,'TEXT_BOUND',path);
    return {name,type:'text',maxLength};
  }
  if (['int','money'].includes(value.type)) {
    const money = value.type === 'money';
    requiredKeys(value,money ? ['type','currency'] : ['type'],path,['min','max']);
    const min = own(value,'min') ? value.min : money ? 0 : Number.MIN_SAFE_INTEGER;
    const max = own(value,'max') ? value.max : Number.MAX_SAFE_INTEGER;
    need(Number.isSafeInteger(min) && Number.isSafeInteger(max) && min <= max,'NUMBER_BOUND',path);
    if (money) need(typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency),'CURRENCY',path);
    return {...(money ? {currency:value.currency} : {}),name,type:value.type,min,max};
  }
  throw usage('FIELD_TYPE',path);
}

export function compileQueryProfile(source) {
  requiredKeys(source,['schema','id','roles','entities','queries'],'$');
  need(source.schema === QUERY_PROFILE,'SCHEMA','$.schema');
  need(ident(source.id),'ID','$.id');
  need(choices(source.roles,16,ident),'ROLE_LIST','$.roles');
  const roleNames = [...source.roles].sort(cmp);
  need(registry(source.entities,32),'ENTITY_REGISTRY','$.entities');
  const entityNames = sorted(source.entities);
  const entities = entityNames.map(name => {
    const entity = source.entities[name];
    const path = '$.entities.' + name;
    requiredKeys(entity,['id','tenant','fields','access'],path,['relations']);
    need(registry(entity.fields,40),'FIELDS',path+'.fields');
    const fields = sorted(entity.fields).map(key => fieldPlan(key,entity.fields[key],path+'.fields.'+key));
    const index = field => fields.findIndex(ref => ref.name === field);
    const id = index(entity.id), tenant = index(entity.tenant);
    need(id !== tenant && fields[id]?.type === 'id' && fields[tenant]?.type === 'id','KEY_FIELDS',path);
    need(registry(entity.access,16),'ACCESS',path+'.access');
    const access = {};
    for (const role of sorted(entity.access)) {
      const p = path+'.access.'+role;
      need(roleNames.includes(role),'UNKNOWN_ROLE',p);
      const policy = entity.access[role];
      requiredKeys(policy,['read','where'],p);
      need(choices(policy.read,40,field => index(field) >= 0),'FIELD_GRANTS',p+'.read');
      need(list(policy.where,8),'ROW_POLICY',p+'.where');
      const where = policy.where.map((test,i) => {
        const t = p+'.where.'+i;
        const isActor = object(test) && own(test,'actor');
        requiredKeys(test,['field',isActor?'actor':'value'],t);
        const n = index(test.field);
        need(n >= 0,'UNKNOWN_POLICY_FIELD',t);
        if (isActor) need(test.actor === 'id' && fields[n].type === 'id','ACTOR_PREDICATE',t);
        else need(validValue(fields[n],test.value),'POLICY_VALUE',t);
        return isActor ? {index:n,actor:true} : {index:n,value:test.value};
      }).sort((a,b) => cmp(JSON.stringify(a),JSON.stringify(b)));
      access[role] = {read:policy.read.map(index).sort((a,b) => a-b),where};
    }
    const relationSource = own(entity,'relations') ? entity.relations : {};
    need(registry(relationSource,12,true),'RELATIONS',path+'.relations');
    const relations = sorted(relationSource).map(rel => {
      const entry = relationSource[rel], p = path + '.relations.' + rel;
      requiredKeys(entry,['using','entity'],p);
      const using = index(entry.using), entity = entityNames.indexOf(entry.entity);
      need(fields[using]?.type === 'id' && using !== id && using !== tenant,'RELATION_FIELD',p);
      need(entity >= 0,'UNKNOWN_RELATION_TARGET',p);
      return {name:rel,using,entity};
    });
    return {name,id,tenant,fields,access,relations};
  });

  need(registry(source.queries,64),'QUERY_REGISTRY','$.queries');
  const queries = sorted(source.queries).map(name => {
    const query = source.queries[name];
    const path = '$.queries.' + name;
    requiredKeys(query,['entity','roles','select','maxPage'],path,['filter','sort','order','requireVisibleRelations','requireId']);
    const entity = entityNames.indexOf(query.entity);
    need(entity >= 0,'UNKNOWN_ENTITY',path+'.entity');
    const base = entities[entity];
    need(choices(query.roles,16,role => roleNames.includes(role) && own(base.access,role)), 'QUERY_ROLES',path+'.roles');
    const roles = [...query.roles].sort(cmp);
    // Safe deterministic paging: the tie-breaker itself must be visible to every role.
    need(roles.every(role => base.access[role].read.includes(base.id)),'KEY_NOT_READABLE',path+'.roles');
    need(Number.isSafeInteger(query.maxPage) && query.maxPage >= 1 && query.maxPage <= 100,'PAGE_BOUND',path+'.maxPage');
    need(registry(query.select,40),'PROJECTION',path+'.select');
    const aliases = sorted(query.select);
    const filter = own(query,'filter') ? query.filter : {};
    const sort = own(query,'sort') ? query.sort : [];
    const order = own(query,'order') ? query.order : [];
    need(registry(filter,40,true) && Object.keys(filter).every(k => aliases.includes(k)),'FILTER_ALIAS',path+'.filter');
    need(choices(sort,40,k => aliases.includes(k),true),'SORT_ALIAS',path+'.sort');
    need(list(order,6),'ORDER',path+'.order');
    const select = aliases.map(alias => {
      const ref = query.select[alias], p = path+'.select.'+alias;
      need(typeof ref === 'string','PROJECTION_FIELD',p);
      const parts = ref.split('.');
      need(parts.length <= 2 && parts.every(ident),'PROJECTION_FIELD',p);
      const relation = parts.length === 2 ? base.relations.findIndex(r => r.name === parts[0]) : null;
      need(relation !== -1,'UNKNOWN_RELATION',p);
      const target = relation === null ? base : entities[base.relations[relation].entity];
      const index = target.fields.findIndex(f => f.name === parts.at(-1));
      need(index >= 0,'UNKNOWN_FIELD',p);
      need(roles.every(role => own(target.access,role) && target.access[role].read.includes(index)),'FIELD_NOT_READABLE',p);
      const field = target.fields[index];
      const ops = own(filter,alias) ? filter[alias] : [];
      need(choices(ops,6,op => typeof op === 'string' && own(opTypes,op) && opTypes[op].includes(field.type),!own(filter,alias)),'FILTER_OPERATOR',path+'.filter.'+alias);
      return {alias,relation,index,field,ops:[...ops].sort(cmp),sort:sort.includes(alias)};
    });
    const orderPlan = order.map((item,i) => {
      const p = path+'.order.'+i;
      requiredKeys(item,['field','direction'],p);
      need(sort.includes(item.field) && ['asc','desc'].includes(item.direction),'SORT_NOT_ALLOWED',p);
      return {index:aliases.indexOf(item.field),direction:item.direction};
    });
    need(unique(orderPlan.map(item => item.index)),'DUPLICATE_SORT',path+'.order');
    let visibleRelations;
    if (own(query,'requireVisibleRelations')) {
      const requires=query.requireVisibleRelations, p=path+'.requireVisibleRelations';
      need(choices(requires,12,rel=>ident(rel)&&base.relations.some(x=>x.name===rel)),
        'REQUIRED_RELATION',p);
      visibleRelations=requires.map(rel=>base.relations.findIndex(x=>x.name===rel)).sort((a,b)=>a-b);
      need(visibleRelations.every(i=>requiredRelation({entities},entity,i,roles)),
        'REQUIRED_RELATION_AUTHORITY',p);
    }
    let requireId;
    if(own(query,'requireId')){
      requireId=query.requireId;
      const key=select.find(x=>x.alias===requireId);
      need(key?.relation===null&&key.index===base.id&&key.ops.length===1&&key.ops[0]==='eq'&&
        query.maxPage===1&&select.every(x=>!x.sort&&(x===key||!x.ops.length)), 'EXACT_ID_REQUIRED',path+'.requireId');
    }
    return {name,entity,roles,select,order:orderPlan,maxPage:query.maxPage,
      ...(requireId?{requireId}:{}),
      ...(visibleRelations?{visibleRelations}:{})};
  });
  return {schema:PLAN_VERSION,id:source.id,entities,queries};
}
