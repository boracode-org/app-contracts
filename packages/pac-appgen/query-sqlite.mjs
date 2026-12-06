import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {bindQueryRead,createQueryEngine,validValue} from './query-runtime.mjs';

const quote = name => {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,48}$/.test(name)) throw Error('Invalid compiled storage identifier');
  return '"'+name+'"';
};
const table = entity => quote('pac_q_data_'+entity.name);
const fingerprint = plan => createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const storageType=field => ['id','text'].includes(field.type) ? 'BLOB' : 'INTEGER';

// UTF-16 big endian preserves the portable JS ordering and exact string/prefix behavior
// (including supplementary characters, NUL and lone surrogates) with SQLite BLOB collation.
function toStore(field,value) {
  if (field.type==='id'||field.type==='text') return Buffer.from(value,'utf16le').swap16();
  return field.type==='bool' ? (value?1:0) : value;
}
function fromStore(field,value) {
  if(value===null) return null;
  const scalar=field.type==='id'||field.type==='text'
    ? (value instanceof Uint8Array && value.length%2===0 ? Buffer.from(value).swap16().toString('utf16le') : undefined)
    : field.type==='bool' ? (value===0||value===1?value===1:undefined) : value;
  if(!validValue(field,scalar)) throw Error('Stored value does not match compiled field');
  return scalar;
}
const options={allowExtension:false,enableDoubleQuotedStringLiterals:false};
function addr(alias,entity,index) { return alias+'.'+quote(entity.fields[index]?.name); }

function ddl(plan,entity) {
  const columns=entity.fields.map(field=>{
    const label=quote(field.name);
    let condition='';
    if(field.type==='bool') condition=' CHECK ('+label+' IN (0,1))';
    if(field.type==='int'||field.type==='money')
      condition=' CHECK ('+label+' BETWEEN '+field.min+' AND '+field.max+')';
    if(field.type==='id'||field.type==='text')
      condition=' CHECK (length('+label+') % 2 = 0 AND length('+label+') <= '+(field.type==='id'?192:field.maxLength*4)+')';
    return label+' '+storageType(field)+' NOT NULL'+condition;
  });
  const tenant=quote(entity.fields[entity.tenant].name);
  columns.push('"_pac_revision" INTEGER NOT NULL DEFAULT 0 CHECK ("_pac_revision" BETWEEN 0 AND 9007199254740991)');
  columns.push('PRIMARY KEY ('+tenant+', '+quote(entity.fields[entity.id].name)+')');
  for(const relation of entity.relations) {
    const related=plan.entities[relation.entity];
    const using=quote(entity.fields[relation.using].name);
    columns.push('FOREIGN KEY ('+tenant+', '+using+') REFERENCES '+table(related)+
      ' ('+quote(related.fields[related.tenant].name)+', '+quote(related.fields[related.id].name)+')');
  }
  return 'CREATE TABLE '+table(entity)+' ('+columns.join(', ')+') STRICT, WITHOUT ROWID';
}

// Explicit synthetic fixture ingestion for independent verification. Refuses to overwrite,
// validates all types and same-tenant references, and never inserts opaque SQL/schema.
export function createSQLiteQueryFixture(plan,snapshot,path,{commandHash,deferred=false,collections=false,subscriptions}={}) {
  if(commandHash!==undefined&&(typeof commandHash!=='string'||!/^[a-f0-9]{64}$/.test(commandHash)))
    throw Error('Invalid command fixture plan hash');
  if(typeof deferred!=='boolean'||deferred&&commandHash===undefined)throw Error('Invalid deferred fixture options');
  if(typeof collections!=='boolean'||collections&&commandHash===undefined)throw Error('Invalid collection fixture options');
  createQueryEngine(plan,snapshot); // Validates the complete typed data and reference keys.
  closeSync(openSync(path,'wx',0o600));
  const db=new DatabaseSync(path,options);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
    db.exec('CREATE TABLE "pac_q_manifest" (plan_hash TEXT NOT NULL CHECK (length(plan_hash)=64)) STRICT');
    db.prepare('INSERT INTO "pac_q_manifest" VALUES (?)').run(fingerprint(plan));
    if(commandHash!==undefined) {
      db.exec('CREATE TABLE "pac_q_command_manifest" (plan_hash TEXT NOT NULL CHECK (length(plan_hash)=64)) STRICT');
      db.prepare('INSERT INTO "pac_q_command_manifest" VALUES (?)').run(commandHash);
      db.exec('CREATE TABLE "pac_q_command_receipts" (tenant BLOB NOT NULL, actor BLOB NOT NULL, key TEXT NOT NULL, request_hash TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY (tenant, actor, key)) STRICT, WITHOUT ROWID');
    }
    if(collections) {
      db.exec('CREATE TABLE pac_q_collection_results (id TEXT PRIMARY KEY, tenant BLOB NOT NULL, actor BLOB NOT NULL, command TEXT NOT NULL, input TEXT NOT NULL, snapshot TEXT NOT NULL) STRICT');
      db.exec('CREATE TABLE pac_q_collection_outbox (id TEXT PRIMARY KEY REFERENCES pac_q_collection_results(id), type TEXT NOT NULL, due_at INTEGER NOT NULL) STRICT');
      db.exec('CREATE TABLE pac_q_collection_state (id TEXT PRIMARY KEY REFERENCES pac_q_collection_results(id), state TEXT NOT NULL) STRICT');
      db.exec('CREATE TABLE pac_q_collection_steps (id TEXT NOT NULL REFERENCES pac_q_collection_state(id), operation TEXT NOT NULL, actor BLOB NOT NULL, response TEXT NOT NULL, PRIMARY KEY(id, operation)) STRICT');
      db.exec('CREATE TABLE pac_q_collection_holds (id TEXT NOT NULL REFERENCES pac_q_collection_state(id), sku BLOB NOT NULL, units INTEGER NOT NULL CHECK(units>0), status TEXT NOT NULL DEFAULT \'held\' CHECK(status IN (\'held\',\'committed\',\'released\')), PRIMARY KEY(id,sku)) STRICT');
      db.exec("CREATE TABLE pac_q_collection_payment (id TEXT PRIMARY KEY REFERENCES pac_q_collection_state(id), status TEXT NOT NULL CHECK(status IN ('queued','accepted','declined'))) STRICT");
      db.exec('CREATE INDEX pac_q_collection_authority ON pac_q_collection_results(tenant,command,id)');
    }
    if(deferred){
      db.exec('CREATE TABLE "pac_q_decisions" (tenant BLOB NOT NULL, command TEXT NOT NULL, id TEXT NOT NULL, target BLOB NOT NULL, linked BLOB, put_back INTEGER CHECK (put_back > 0), outcome TEXT, response TEXT, CHECK ((linked IS NULL) = (put_back IS NULL)), CHECK ((outcome IS NULL) = (response IS NULL)), PRIMARY KEY (tenant, command, id), UNIQUE (tenant, command, target)) STRICT, WITHOUT ROWID');
      db.exec('CREATE INDEX "pac_q_pending_decisions" ON "pac_q_decisions" (tenant, command, id) WHERE outcome IS NULL');
    }
    for(const entity of plan.entities) db.exec(ddl(plan,entity));
    for(const entity of plan.entities) {
      const args=entity.fields.map(()=>'?').join(',');
      const insert=db.prepare('INSERT INTO '+table(entity)+' ('+entity.fields.map(f=>quote(f.name)).join(',')+') VALUES ('+args+')');
      for(const row of snapshot[entity.name]) insert.run(...entity.fields.map(field=>toStore(field,row[field.name])));
    }
    if(subscriptions){
      if(subscriptions.schema!=='pac.subscription-plan/v1'||!Array.isArray(subscriptions.subscriptions))
        throw Error('Invalid subscription fixture binding');
      db.exec('CREATE TABLE pac_watch_signal (id INTEGER PRIMARY KEY CHECK (id=1), epoch TEXT NOT NULL, plan_hash TEXT NOT NULL, head INTEGER NOT NULL, published INTEGER NOT NULL, CHECK(published BETWEEN 0 AND head)) STRICT');
      db.prepare('INSERT INTO pac_watch_signal VALUES (1, ?, ?, 0, 0)').run(randomUUID(),fingerprint(subscriptions));
      const indexes=[...new Set(subscriptions.subscriptions.flatMap(w=>w.entities))];
      for(const i of indexes){
        const entity=plan.entities[i];
        if(!entity)throw Error('Invalid subscription dependency');
        for(const operation of ['insert','update','delete']){
          const prefix='CREATE TRIGGER '+quote('pac_w_'+i+'_'+operation);
          db.exec(prefix+' AFTER '+operation+' ON '+table(entity)+
            ' BEGIN UPDATE pac_watch_signal SET head=head+1 WHERE id=1; END');
        }
      }
    }
    db.exec('COMMIT');
  } catch(error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  } finally { db.close(); }
}

function guards(entity,actor,alias,params) {
  const policy=entity.access[actor.role];
  return policy.where.map(test=>{
    params.push(toStore(entity.fields[test.index],test.actor?actor.id:test.value));
    return addr(alias,entity,test.index)+' = ?';
  });
}
const SQL_OP={eq:'=',lt:'<',lte:'<=',gt:'>',gte:'>='};
function selectSQL(plan,request) {
  const {actor,entity,query,filterPlan,sortPlan}=request;
  const params=[];
  let from=' FROM '+table(entity)+' AS src';
  const required=new Set(query.visibleRelations??[]);
  const needed=[...new Set([...required,...query.select.filter(ref=>ref.relation!==null).map(ref=>ref.relation)])].sort((a,b)=>a-b);
  for(const index of needed) {
    const rel=entity.relations[index], target=plan.entities[rel.entity], alias='rel'+index;
    const match=[
      addr(alias,target,target.tenant)+' = '+addr('src',entity,entity.tenant),
      addr(alias,target,target.id)+' = '+addr('src',entity,rel.using),
      ...guards(target,actor,alias,params)
    ];
    from+=(required.has(index)?' INNER JOIN ':' LEFT JOIN ')+table(target)+' AS '+alias+' ON '+match.join(' AND ');
  }
  const column=ref=>ref.relation===null ? addr('src',entity,ref.index) :
    addr('rel'+ref.relation,plan.entities[entity.relations[ref.relation].entity],ref.index);
  const policy=[addr('src',entity,entity.tenant)+' = ?'];
  params.push(toStore(entity.fields[entity.tenant],actor.tenant));
  policy.push(...guards(entity,actor,'src',params));
  for(const filter of filterPlan) {
    const ref=query.select[filter.index], arg=toStore(ref.field,filter.value), col=column(ref);
    if(filter.op==='prefix') {
      policy.push('substr('+col+', 1, length(?)) = ?');
      params.push(arg,arg);
    } else {
      if(!Object.hasOwn(SQL_OP,filter.op)) throw Error('Unsupported compiled query operator');
      policy.push(col+' '+SQL_OP[filter.op]+' ?');
      params.push(arg);
    }
  }
  from+=' WHERE '+policy.join(' AND ');
  const selected=query.select.map((ref,i)=>column(ref)+' AS col'+i).join(', ');
  const order=sortPlan.map(sort=>column(query.select[sort.index])+ (sort.direction==='asc'?' ASC':' DESC') +' NULLS LAST');
  order.push(addr('src',entity,entity.id)+' ASC');
  return {
    count:'SELECT count(*) AS total'+from,
    page:'SELECT '+selected+from+' ORDER BY '+order.join(', ')+' LIMIT ? OFFSET ?',
    params
  };
}

// Never materializes tenant snapshots in JS. Only the authorized aggregate count and
// selected page cross the SQL boundary, in one read-transaction view of the file.
export function createSQLiteQueryEngine(source,path) {
  const {plan,prepare}=bindQueryRead(source);
  const db=new DatabaseSync(path,{...options,readOnly:true});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000');
    const manifest=db.prepare('SELECT plan_hash FROM "pac_q_manifest" LIMIT 2').all();
    if(manifest.length!==1||manifest[0].plan_hash!==fingerprint(plan)) throw Error('Database/query-plan binding mismatch');
  } catch(error) { db.close(); throw error; }
  function run(actor,name,input,onSnapshot) {
    const request=prepare(actor,name,input);
    if(!request.ok) return request;
    const {query,limit,offset}=request;
    const sql=selectSQL(plan,request);
    db.exec('BEGIN');
    try {
      const count=db.prepare(sql.count).get(...sql.params).total;
      const items=db.prepare(sql.page).all(...sql.params,limit,offset).map(row=>
        Object.fromEntries(query.select.map((ref,i)=>[ref.alias,fromStore(ref.field,row['col'+i])])));
      const result={ok:true,items,count,offset,limit,nextOffset:offset+items.length<count?offset+items.length:null};
      const output=onSnapshot?onSnapshot(db,result):result;
      db.exec('COMMIT');
      return output;
    } catch(error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  }
  return Object.freeze({run,close:()=>db.close()});
}

export {quote,table,toStore,fromStore,fingerprint,options};
