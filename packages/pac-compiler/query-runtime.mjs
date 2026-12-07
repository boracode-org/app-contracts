// Portable execution only. No Node/browser APIs are required by createQueryEngine.
const own = (value, key) => Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const shape = (value, required, optional = []) => object(value) &&
  required.every(key => own(value, key)) &&
  Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const list = (value, max) => Array.isArray(value) && value.length <= max &&
  Array.from(value).every(item => item !== undefined);
const PLAN_VERSION = 'pac.query-plan/v1';
const MAX_ROWS = 10_000;
const MAX_CELLS = 250_000;
const MAX_TEXT = 2_097_152;
const opTypes = {
  eq: ['id', 'text', 'int', 'bool', 'money'],
  prefix: ['text'],
  lt: ['int', 'money'], lte: ['int', 'money'],
  gt: ['int', 'money'], gte: ['int', 'money'],
};

function validValue(field, value) {
  if (field.type === 'id') return id(value);
  if (field.type === 'text') return typeof value === 'string' &&
    (value.length <= field.maxLength ||
     (value.length <= field.maxLength * 2 && Array.from(value).length <= field.maxLength));
  if (field.type === 'bool') return typeof value === 'boolean';
  return ['int', 'money'].includes(field.type) && Number.isSafeInteger(value) &&
    value >= field.min && value <= field.max;
}

function matches(op, actual, expected) {
  if (actual === null) return false;
  switch (op) {
    case 'eq': return actual === expected;
    case 'prefix': return actual.startsWith(expected);
    case 'lt': return actual < expected;
    case 'lte': return actual <= expected;
    case 'gt': return actual > expected;
    case 'gte': return actual >= expected;
    default: throw Error('Unsupported execution-plan operator');
  }
}
const deny = () => ({ok:false, code:'QUERY_DENIED'});
const bad = () => ({ok:false, code:'QUERY_INPUT'});
const snapshotError = () => { throw Error('Invalid query snapshot'); };

function validActor(actor) {
  return shape(actor, ['id', 'tenant', 'role']) && id(actor.id) && id(actor.tenant) && id(actor.role);
}
function allowed(entity, row, actor) {
  return row[entity.tenant] === actor.tenant &&
    own(entity.access, actor.role) &&
    entity.access[actor.role].where.every(test => row[test.index] === (test.actor ? actor.id : test.value));
}
const indexed = (table, entity, value) => table[entity].get(value);

// A visibility requirement follows a single declared same-tenant FK. Reject
// self and any edge that participates in a cycle; no policy traversal is implicit.
export function requiredRelation(plan, source, index, roles) {
  const {entities}=plan, base=entities[source];
  if (!Number.isSafeInteger(index) || index < 0 || !Array.isArray(base?.relations)) return false;
  const edge=base.relations[index], target=entities[edge?.entity];
  if (!target || base.fields[edge.using]?.type !== 'id' ||
      !roles.every(role=>own(target.access,role)&&target.access[role].read.includes(target.id)))
    return false;
  const seen=new Set(), next=[edge.entity];
  while (next.length) {
    const key=next.pop();
    if (key===source) return false;
    if (seen.has(key)) continue;
    seen.add(key);
    const node=entities[key];
    if (!node||!Array.isArray(node.relations)) return false;
    for (const rel of node.relations) next.push(rel.entity);
  }
  return true;
}

// Shared validated request lowering for independently implemented portable/SQL readers.
export function bindQueryRead(source) {
  if (!object(source) || source.schema !== PLAN_VERSION) throw Error('Unsupported query execution plan');
  const plan=JSON.parse(JSON.stringify(source));
  const byQuery = new Map(plan.queries.map(query => {
    if (own(query,'visibleRelations') &&
        (!list(query.visibleRelations,12)||!query.visibleRelations.length||
         new Set(query.visibleRelations).size!==query.visibleRelations.length||
         !query.visibleRelations.every(i=>requiredRelation(plan,query.entity,i,query.roles))))
      throw Error('Invalid required relation execution plan');
    if(own(query,'requireId')){
      const key=query.select.find(x=>x.alias===query.requireId);
      if(key?.relation!==null||key.index!==plan.entities[query.entity]?.id||query.maxPage!==1||
         key.ops.length!==1||key.ops[0]!=='eq'||query.select.some(x=>x.sort||x!==key&&x.ops.length))
        throw Error('Invalid exact-ID query execution plan');
    }
    return [query.name,query];
  }));
  function prepare(actor, name, input = {}) {
    if (!validActor(actor)) return deny();
    const query = byQuery.get(name);
    if (!query || !query.roles.includes(actor.role)) return deny();
    if (!shape(input, [], ['filters','sort','offset','limit'])) return bad();
    const filters = own(input, 'filters') ? input.filters : [];
    if(query.requireId&&(!list(filters,1)||filters.length!==1||filters[0]?.field!==query.requireId||
       filters[0]?.op!=='eq'||own(input,'sort')||own(input,'offset')))return bad();
    const sort = own(input, 'sort') ? input.sort : null;
    const offset = own(input, 'offset') ? input.offset : 0;
    const limit = own(input, 'limit') ? input.limit : query.maxPage;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_ROWS ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > query.maxPage ||
        !list(filters, 12) || (own(input, 'sort') && !list(sort, 6))) return bad();

    const aliases = new Map(query.select.map((field, index) => [field.alias, index]));
    const filterPlan = [];
    for (const filter of filters) {
      if (!shape(filter,['field','op','value'])) return bad();
      const index = aliases.get(filter.field);
      const ref = query.select[index];
      if (!ref || !ref.ops.includes(filter.op) || !own(opTypes, filter.op) ||
          !opTypes[filter.op].includes(ref.field.type) || !validValue(ref.field, filter.value) ||
          (filter.op === 'prefix' && filter.value.length === 0)) return bad();
      filterPlan.push({index, op:filter.op, value:filter.value});
    }
    const sortPlan = [];
    if (sort === null) {
      sortPlan.push(...query.order);
    } else {
      const seen = new Set();
      for (const item of sort) {
        if (!shape(item,['field','direction'])) return bad();
        const index = aliases.get(item.field);
        if (!query.select[index]?.sort || !['asc','desc'].includes(item.direction) || seen.has(index)) return bad();
        sortPlan.push({index, direction:item.direction});
        seen.add(index);
      }
    }
    const entity = plan.entities[query.entity];
    // Defense-in-depth for persisted artifacts: even a malformed reference must not turn
    // an absent field grant into a projection/sort/filter or an unreadable ID into a key.
    const allows=(target,index) => !!target && object(target.access) &&
      own(target.access,actor.role) && target.access[actor.role].read.includes(index);
    if (!allows(entity,entity.id) || query.select.some(ref=>{
      const target = ref.relation === null ? entity : plan.entities[entity.relations[ref.relation]?.entity];
      return !allows(target,ref.index);
    })) return deny();
    return {ok:true,actor:{id:actor.id,tenant:actor.tenant,role:actor.role},query,entity,filterPlan,sortPlan,offset,limit};
  }
  return {plan,prepare};
}

// Execute a trusted compiler-produced plan. Snapshots are complete per tenant, typed and
// privately copied; callers never receive the raw rows. Resolve authentication in the host.
export function createQueryEngine(plan, snapshot) {
  const bound=bindQueryRead(plan);
  ({plan}=bound);
  const {prepare}=bound;
  if (!shape(snapshot, plan.entities.map(entity => entity.name))) snapshotError();
  const data = [];
  let rowsSeen = 0, cellsSeen = 0, textSeen = 0;
  for (const entity of plan.entities) {
    const source = snapshot[entity.name];
    if (!list(source, MAX_ROWS)) snapshotError();
    const fields = entity.fields.map(field => field.name);
    const rows = new Map();
    rowsSeen += source.length;
    cellsSeen += source.length * fields.length;
    if (rowsSeen > MAX_ROWS || cellsSeen > MAX_CELLS) snapshotError();
    for (const raw of source) {
      if (!shape(raw, fields)) snapshotError();
      const row = entity.fields.map(field => raw[field.name] === 0 ? 0 : raw[field.name]);
      for (const [i,value] of row.entries()) {
        if (!validValue(entity.fields[i], value)) snapshotError();
        if (typeof value === 'string') textSeen += value.length;
      }
      if (textSeen > MAX_TEXT) snapshotError();
      const key = row[entity.id], tenant = row[entity.tenant];
      if (!rows.has(tenant)) rows.set(tenant, new Map());
      if (rows.get(tenant).has(key)) snapshotError();
      rows.get(tenant).set(key, row);
    }
    data.push(rows);
  }
  for (const [i, entity] of plan.entities.entries()) {
    for (const [tenant, rows] of data[i]) {
      for (const row of rows.values()) for (const relation of entity.relations) {
        if (!indexed(data, relation.entity, tenant)?.has(row[relation.using])) snapshotError();
      }
    }
  }

  function run(actor, name, input) {
    const request=prepare(actor,name,input);
    if (!request.ok) return request;
    const {query,entity,filterPlan,sortPlan,offset,limit}=request;
    actor=request.actor;
    const source = indexed(data, query.entity, actor.tenant);
    const results = [];
    for (const row of source?.values() ?? []) {
      if (!allowed(entity, row, actor)) continue;
      if (query.visibleRelations?.some(i=>{
        const rel=entity.relations[i], parent=indexed(data,rel.entity,actor.tenant)?.get(row[rel.using]);
        return !parent||!allowed(plan.entities[rel.entity],parent,actor);
      })) continue;
      const values = query.select.map(ref => {
        if (ref.relation === null) return row[ref.index];
        const relation = entity.relations[ref.relation];
        const target = plan.entities[relation.entity];
        const related = indexed(data, relation.entity, actor.tenant)?.get(row[relation.using]);
        // If the actor may not see a target row, nothing about its hidden fields enters the
        // projection, predicate, order, or count; all aliases from that relation act as null.
        return related && allowed(target, related, actor) ? related[ref.index] : null;
      });
      if (filterPlan.every(test => matches(test.op,values[test.index],test.value))) {
        results.push({key:row[entity.id], values});
      }
    }
    results.sort((a, b) => {
      for (const sort of sortPlan) {
        const x = a.values[sort.index], y = b.values[sort.index];
        const direction = sort.direction === 'desc' ? -1 : 1;
        const result = x === null ? (y === null ? 0 : 1) : y === null ? -1 : direction * cmp(x,y);
        if (result) return result;
      }
      return cmp(a.key,b.key);
    });
    const items = results.slice(offset,offset+limit)
      .map(row => Object.fromEntries(query.select.map((ref,i) => [ref.alias,row.values[i]])));
    const count = results.length;
    return {ok:true,items,count,offset,limit,nextOffset:offset + items.length < count ? offset + items.length : null};
  }
  return Object.freeze({run});
}

export {PLAN_VERSION, MAX_ROWS, opTypes, cmp, object, shape, own, list, validValue, validActor};
