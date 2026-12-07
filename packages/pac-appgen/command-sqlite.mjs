import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {createSQLiteQueryFixture,fingerprint,options,quote,table,toStore,fromStore} from './query-sqlite.mjs';
import {cmp,shape,own,validActor,validValue} from './query-runtime.mjs';

const MAX_REVISION=Number.MAX_SAFE_INTEGER;
const MAX_RECEIPTS=10_000;
const MAX_RESPONSE_BYTES=16_384;
const genericId={type:'id'};
const sha=x=>createHash('sha256').update(x).digest('hex');
const json=x=>JSON.stringify(x,null,2)+'\n';
const denied=()=>({ok:false,code:'COMMAND_DENIED'});
const err=code=>({ok:false,code});
const commandScope=(readPlan,commands)=>{
  if(readPlan.schema!=='pac.query-plan/v1'||commands?.schema!=='pac.command-plan/v1'||
    commands.id!==readPlan.id||commands.readPlanSha256!==sha(json(readPlan)))
    throw Error('Command/read-plan binding mismatch');
};
function request(cmd,input) {
  if(!shape(input,['id','revision','key','input'])||!validValue(genericId,input.id)||
    !Number.isSafeInteger(input.revision)||input.revision<0||input.revision>MAX_REVISION||
    typeof input.key!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(input.key)||
    !shape(input.input,cmd.input.map(f=>f.name)))return null;
  const values=cmd.input.map(f=>input.input[f.name]);
  if(!values.every((v,i)=>validValue(cmd.input[i],v)))return null;
  return values;
}
const rhs=(operand,values)=>own(operand,'arg')?values[operand.arg]:operand.value;
function pass(op,a,b) {
  switch(op) {
    case 'eq': return a===b;
    case 'ne': return a!==b;
    case 'lt': return a<b;
    case 'lte': return a<=b;
    case 'gt': return a>b;
    case 'gte': return a>=b;
    default: throw Error('Invalid compiled command guard');
  }
}
function firstFailure(guards,row,args) {
  return guards.find(g=>!pass(g.op,row[g.at],rhs(g.rhs,args)))?.code;
}
function canAct(entity,cmd,row,actor) {
  const role=entity.access[actor.role];
  return !!role&&row[entity.tenant]===actor.tenant&&
    (cmd.owner===null||row[cmd.owner]===actor.id)&&
    role.where.every(test=>row[test.index]===(test.actor?actor.id:test.value));
}

// This is a synthetic initialization tool, not the write command transport. All tables,
// including the receipt ledger and its plan binding, are created in a new DB transaction.
export function createSQLiteCommandFixture(readPlan,commandPlan,snapshot,path,subscriptions) {
  commandScope(readPlan,commandPlan);
  createSQLiteQueryFixture(readPlan,snapshot,path,{commandHash:fingerprint(commandPlan),deferred:commandPlan.commands.some(c=>c.defer),collections:commandPlan.commands.some(c=>c.collection),subscriptions});
}
export function createSQLiteCommandEngine(readSource,commandSource,path) {
  commandScope(readSource,commandSource);
  const readPlan=JSON.parse(JSON.stringify(readSource)), commandPlan=JSON.parse(JSON.stringify(commandSource));
  const queries=new Map(commandPlan.commands.map(c=>[c.name,c]));
  if(!statSync(path,{throwIfNoEntry:false})?.isFile())throw Error('Command store requires an existing bound database');
  const db=new DatabaseSync(path,options);
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL');
    for(const [name,hash] of [['pac_q_manifest',fingerprint(readPlan)],['pac_q_command_manifest',fingerprint(commandPlan)]]) {
      const seen=db.prepare('SELECT plan_hash FROM '+quote(name)+' LIMIT 2').all();
      if(seen.length!==1||seen[0].plan_hash!==hash)throw Error('Command store plan binding mismatch');
    }
    if(commandPlan.commands.some(c=>c.collection)){
      db.prepare('SELECT id, tenant, actor, command, input, snapshot FROM pac_q_collection_results LIMIT 0');
      db.prepare('SELECT id, type, due_at FROM pac_q_collection_outbox LIMIT 0');
    }
    if(commandPlan.commands.some(c=>c.collection?.lifecycle)){
      db.prepare('SELECT id, state FROM pac_q_collection_state LIMIT 0');
      db.prepare('SELECT id, operation, actor, response FROM pac_q_collection_steps LIMIT 0');
      db.prepare('SELECT id, sku, units, status FROM pac_q_collection_holds LIMIT 0');
      db.prepare('SELECT id, status FROM pac_q_collection_payment LIMIT 0');
    }
    for(const cmd of commandPlan.commands){
      const projection=cmd.collection?.lifecycle?.projection;
      for(const target of [projection,projection?.lines])if(target){
        const e=readPlan.entities[target.entity];
        db.prepare('SELECT '+e.fields.map(f=>quote(f.name)).join(',')+' FROM '+table(e)+' LIMIT 0');
      }
    }
    if(commandPlan.commands.some(c=>c.defer))db.prepare('SELECT command, id, target, linked, put_back, outcome, response FROM pac_q_decisions LIMIT 0');
  }catch(error){db.close();throw error;}
  function authority(actor,name){
    if(!validActor(actor))return null;
    const cmd=queries.get(name);
    if(!cmd||!cmd.roles.includes(actor.role))return null;
    if(cmd.atomic||cmd.creation) {
      const roles=[...cmd.records,...(cmd.creation?[cmd.create]:[])];
      return roles.every(record=>own(readPlan.entities[record.entity]?.access??{},actor.role))?{cmd}:null;
    }
    const entity=readPlan.entities[cmd.entity];
    return entity&&own(entity.access,actor.role)?{entity,cmd}:null;
  }
  function scopedRow(actor,entity,cmd,id) {
    const tenant=toStore(entity.fields[entity.tenant],actor.tenant), key=toStore(entity.fields[entity.id],id);
    const columns=entity.fields.map(f=>quote(f.name));
    const keySQL=columns[entity.tenant]+' = ? AND '+columns[entity.id]+' = ?';
    const where=[keySQL], params=[tenant,key];
    if(cmd.owner!==null) {
      where.push(columns[cmd.owner]+' = ?');
      params.push(toStore(entity.fields[cmd.owner],actor.id));
    }
    for(const test of entity.access[actor.role].where) {
      where.push(columns[test.index]+' = ?');
      params.push(toStore(entity.fields[test.index],test.actor?actor.id:test.value));
    }
    const raw=db.prepare('SELECT '+columns.join(', ')+', "_pac_revision" FROM '+table(entity)+' WHERE '+where.join(' AND ')).get(...params);
    if(!raw)return null;
    const before=entity.fields.map(f=>fromStore(f,raw[f.name]));
    if(!canAct(entity,cmd,before,actor))return null;
    const revision=raw._pac_revision;
    if(!Number.isSafeInteger(revision)||revision<0)throw Error('Invalid command store revision');
    return {tenant,key,columns,keySQL,before,revision};
  }
  function transact(write,fn) {
    db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
    try{
      const value=fn();
      db.exec('COMMIT');
      return value;
    }catch(error){
      try{db.exec('ROLLBACK');}catch{}
      throw error;
    }
  }
  function prior(keyArgs,requestHash) {
    const hit=db.prepare('SELECT request_hash,response FROM "pac_q_command_receipts" WHERE tenant=? AND actor=? AND key=?').get(...keyArgs);
    return hit?(hit.request_hash===requestHash?JSON.parse(hit.response):err('COMMAND_KEY_REUSED')):null;
  }
  function prepareReceipt(response) {
    const bytes=JSON.stringify(response);
    if(Buffer.byteLength(bytes)>MAX_RESPONSE_BYTES)return err('COMMAND_CONSTRAINT');
    if(db.prepare('SELECT count(*) AS n FROM "pac_q_command_receipts"').get().n>=MAX_RECEIPTS)
      return err('COMMAND_UNAVAILABLE');
    return bytes;
  }
  function update(record,row,assigned) {
    const entity=readPlan.entities[record.entity];
    const assignments=record.set.map(entry=>row.columns[entry.at]+' = ?');
    const changed=db.prepare('UPDATE '+table(entity)+' SET '+assignments.join(', ')+', "_pac_revision" = ? WHERE '+row.keySQL+' AND "_pac_revision" = ?')
      .run(...assigned,row.revision+1,row.tenant,row.key,row.revision);
    if(changed.changes!==1)throw Error('Unexpected command revision mismatch');
  }
  function retain(keyArgs,hash,bytes) {
    db.prepare('INSERT INTO "pac_q_command_receipts" (tenant,actor,key,request_hash,response) VALUES (?,?,?,?,?)')
      .run(...keyArgs,hash,bytes);
  }
  function targetInputs(cmd,raw,write) {
    if(!shape(raw,cmd.records.map(r=>r.alias)))return null;
    const targets=cmd.records.map(record=>raw[record.alias]);
    if(!targets.every(t=>shape(t,write?['id','revision']:['id'])&&validValue(genericId,t.id)&&
      (!write||Number.isSafeInteger(t.revision)&&t.revision>=0&&t.revision<=MAX_REVISION)))return null;
    const physical=targets.map((target,i)=>JSON.stringify([cmd.records[i].entity,target.id]));
    return new Set(physical).size===physical.length?targets:null;
  }
  function affected(cmd,actor,target) {
    // Stable physical SQL order independent of role-alias declaration and client key order.
    const order=cmd.records.map((_,i)=>i).sort((a,b)=>cmp(
      readPlan.entities[cmd.records[a].entity].name,readPlan.entities[cmd.records[b].entity].name)||
      cmp(target[a].id,target[b].id));
    const rows=new Array(target.length);
    for(const i of order) {
      const record=cmd.records[i];
      rows[i]=scopedRow(actor,readPlan.entities[record.entity],record,target[i].id);
      if(!rows[i])return denied();
    }
    if((cmd.bindings??[]).some(link=>rows[link.from].before[link.using]!==rows[link.to].before[link.id]))
      return err('COMMAND_TARGET_MISMATCH');
    return {ok:true,rows,order};
  }
  function atomicRevision(actor,cmd,input) {
    if(!shape(input,['records']))return err('COMMAND_INPUT');
    const targets=targetInputs(cmd,input.records,false);
    if(!targets)return err('COMMAND_INPUT');
    return transact(false,()=>{
      const bound=affected(cmd,actor,targets);
      if(!bound.ok)return bound;
      return {ok:true,records:Object.fromEntries(cmd.records.map((r,i)=>[
        r.alias,{id:targets[i].id,revision:bound.rows[i].revision}
      ]))};
    });
  }
  function atomicRun(actor,cmd,input) {
    if(!shape(input,['records','key','input'])||typeof input.key!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(input.key)||
       !shape(input.input,cmd.input.map(f=>f.name)))return err('COMMAND_INPUT');
    const targets=targetInputs(cmd,input.records,true);
    const args=cmd.input.map(f=>input.input[f.name]);
    if(!targets||!args.every((v,i)=>validValue(cmd.input[i],v)))return err('COMMAND_INPUT');
    const keys=[toStore(genericId,actor.tenant),toStore(genericId,actor.id),input.key];
    const hash=sha(JSON.stringify([cmd.name,actor.role,targets.map(target=>[target.id,target.revision]),args]));
    const operand=(expr,stage)=>own(expr,'record')?stage[expr.record][expr.at]:rhs(expr,args);
    const failure=(checks,stage)=>checks.find(test=>!pass(test.op,stage[test.record][test.at],operand(test.rhs,stage)))?.code;
    return transact(true,()=>{
      const bound=affected(cmd,actor,targets);
      if(!bound.ok)return bound;
      const {rows,order}=bound;
      const retained=prior(keys,hash);
      if(retained)return retained;
      if(rows.some((r,i)=>r.revision!==targets[i].revision||r.revision===MAX_REVISION))return err('COMMAND_STALE');
      const before=rows.map(row=>row.before);
      const failureBefore=failure(cmd.before,before);
      if(failureBefore)return err(failureBefore);
      const after=before.map(row=>[...row]),writes=[];
      for(const i of order) {
        const record=cmd.records[i], entity=readPlan.entities[record.entity];
        const assigned=[];
        for(const entry of record.set) {
          const field=entity.fields[entry.at], right=operand(entry.rhs,before);
          const next=entry.op==='assign'?right:entry.op==='add'?before[i][entry.at]+right:
            entry.op==='sub'?before[i][entry.at]-right:undefined;
          if(!validValue(field,next))return err('COMMAND_CONSTRAINT');
          after[i][entry.at]=next===0?0:next;
          assigned.push(toStore(field,after[i][entry.at]));
        }
        if(!canAct(entity,record,after[i],actor))return denied();
        writes[i]=assigned;
      }
      const failureAfter=failure(cmd.after,after);
      if(failureAfter)return err(failureAfter);
      const response={ok:true,records:Object.fromEntries(cmd.records.map((record,i)=>{
        const fields=readPlan.entities[record.entity].fields;
        return [record.alias,{id:targets[i].id,revision:rows[i].revision+1,
          record:Object.fromEntries(record.project.map(j=>[fields[j].name,after[i][j]]))}];
      }))};
      const bytes=prepareReceipt(response);
      if(typeof bytes!=='string')return bytes;
      for(const i of order)update(cmd.records[i],rows[i],writes[i]);
      retain(keys,hash,bytes);
      return response;
    });
  }
  function createRun(actor,cmd,input) {
    if(!shape(input,['records','key','input'])||typeof input.key!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(input.key)||
       !shape(input.input,cmd.input.map(f=>f.name)))return err('COMMAND_INPUT');
    const expected=targetInputs(cmd,input.records,true);
    const args=cmd.input.map(f=>input.input[f.name]);
    if(!expected||!args.every((value,i)=>validValue(cmd.input[i],value)))return err('COMMAND_INPUT');
    const keys=[toStore(genericId,actor.tenant),toStore(genericId,actor.id),input.key];
    const hash=sha(JSON.stringify([cmd.name,actor.role,expected.map(x=>[x.id,x.revision]),args]));
    return transact(true,()=>{
      const bound=affected(cmd,actor,expected);
      if(!bound.ok)return bound;
      const [row]=bound.rows, [record]=cmd.records, entity=readPlan.entities[record.entity];
      const target=readPlan.entities[cmd.create.entity];
      const retained=prior(keys,hash);
      if(retained) {
        if(!retained.ok)return retained;
        const saved=retained.records?.created?.id;
        return validValue(genericId,saved)&&scopedRow(actor,target,cmd.create,saved)?retained:denied();
      }
      if(row.revision!==expected[0].revision||record.set.length&&row.revision===MAX_REVISION)return err('COMMAND_STALE');
      const reject=firstFailure(cmd.before,row.before,args);
      if(reject)return err(reject);
      const after=[...row.before], assigned=[];
      for(const entry of record.set) {
        const field=entity.fields[entry.at], value=rhs(entry.rhs,args);
        const next=entry.op==='assign'?value:entry.op==='add'?row.before[entry.at]+value:
          entry.op==='sub'?row.before[entry.at]-value:undefined;
        if(!validValue(field,next))return err('COMMAND_CONSTRAINT');
        after[entry.at]=next===0?0:next;
        assigned.push(toStore(field,after[entry.at]));
      }
      if(!canAct(entity,record,after,actor))return denied();
      const initial=new Array(target.fields.length), id=randomUUID();
      initial[target.id]=id;
      initial[target.tenant]=actor.tenant;
      initial[cmd.create.owner]=actor.id;
      for(const entry of cmd.create.init)
        initial[entry.at]=own(entry.rhs,'record')?row.before[entry.rhs.record]:rhs(entry.rhs,args);
      if(!target.fields.every((field,i)=>validValue(field,initial[i]))||
         cmd.create.nonblank.some(i=>initial[i].trim().length===0))return err('COMMAND_CONSTRAINT');
      if(!canAct(target,cmd.create,initial,actor))return denied();
      const project=(definition,fields,values)=>Object.fromEntries(definition.project.map(i=>[fields[i].name,values[i]]));
      if(cmd.defer&&db.prepare('SELECT count(*) AS n FROM pac_q_decisions').get().n>=MAX_RECEIPTS)
        return err('COMMAND_UNAVAILABLE');
      const job=cmd.defer?{id:randomUUID(),status:'pending'}:null;
      const response={ok:true,records:{
        [record.alias]:{id:expected[0].id,revision:row.revision+(record.set.length?1:0),record:project(record,entity.fields,after)},
        created:{id,revision:0,record:project(cmd.create,target.fields,initial)}
      },...(job?{job}:{})};
      const bytes=prepareReceipt(response);
      if(typeof bytes!=='string')return bytes;
      if(record.set.length)update(record,row,assigned);
      const columns=target.fields.map(field=>quote(field.name));
      const wrote=db.prepare('INSERT INTO '+table(target)+' ('+columns.join(', ')+') VALUES ('+columns.map(()=>'?').join(', ')+')')
        .run(...target.fields.map((field,i)=>toStore(field,initial[i])));
      if(wrote.changes!==1)throw Error('Expected exactly one created entity row');
      if(job) {
        const reverse=cmd.defer.reverse;
        db.prepare('INSERT INTO pac_q_decisions (tenant, command, id, target, linked, put_back) VALUES (?,?,?,?,?,?)')
          .run(toStore(genericId,actor.tenant),cmd.name,job.id,toStore(genericId,id),
            reverse?row.key:null,reverse?args[reverse.arg]:null);
      }
      retain(keys,hash,bytes);
      return response;
    });
  }
  function activeDecision(actor,name) {
    if(!validActor(actor))return null;
    const cmd=queries.get(name);
    if(!cmd?.defer||!cmd.defer.roles.includes(actor.role))return null;
    const target=readPlan.entities[cmd.create.entity];
    return own(target.access,actor.role)?{cmd,target,scope:{entity:cmd.create.entity,owner:null,set:[{at:cmd.defer.at}]}}:null;
  }
  function pending(actor,name,input) {
    const candidate=queries.get(name);
    if(candidate?.collection?.lifecycle)return dueCollections(actor,candidate,input);
    const auth=activeDecision(actor,name);
    if(!auth)return denied();
    if(!shape(input,['limit'])||!Number.isInteger(input.limit)||input.limit<1||input.limit>25)return err('COMMAND_INPUT');
    const {cmd,target}=auth, col=i=>'q.'+quote(target.fields[i].name);
    const where=['j.tenant=?','j.command=?','j.outcome IS NULL',col(cmd.defer.at)+'=?'];
    const params=[toStore(genericId,actor.tenant),cmd.name,toStore(target.fields[cmd.defer.at],cmd.defer.pending)];
    for(const test of target.access[actor.role].where){
      where.push(col(test.index)+'=?');
      params.push(toStore(target.fields[test.index],test.actor?actor.id:test.value));
    }
    const rows=db.prepare('SELECT j.id, j.target FROM pac_q_decisions AS j INNER JOIN '+table(target)+
      ' AS q ON '+col(target.tenant)+'=j.tenant AND '+col(target.id)+'=j.target WHERE '+
      where.join(' AND ')+' ORDER BY j.id LIMIT ?').all(...params,input.limit);
    return {ok:true,items:rows.map(r=>({id:r.id,target:fromStore(genericId,r.target)}))};
  }
  function resolve(actor,name,input) {
    const candidate=queries.get(name);
    if(candidate?.collection?.lifecycle)return resolveCollection(actor,candidate,input);
    const auth=activeDecision(actor,name);
    if(!auth)return denied();
    if(!shape(input,['id','decision'])||!validValue(genericId,input.id)||typeof input.decision!=='string'||
      !own(auth.cmd.defer.decisions,input.decision))return err('COMMAND_INPUT');
    const {cmd,target,scope}=auth;
    const keys=[toStore(genericId,actor.tenant),cmd.name,input.id];
    return transact(true,()=>{
      const job=db.prepare('SELECT target, linked, put_back, outcome, response FROM pac_q_decisions WHERE tenant=? AND command=? AND id=?').get(...keys);
      if(!job)return denied();
      const id=fromStore(genericId,job.target), row=scopedRow(actor,target,scope,id);
      if(!row)return denied();
      if(job.outcome!==null) return job.outcome===input.decision?JSON.parse(job.response):err('COMMAND_KEY_REUSED');
      if(row.before[cmd.defer.at]!==cmd.defer.pending||row.revision===MAX_REVISION)return err('COMMAND_STALE');
      const after=[...row.before], state=cmd.defer.decisions[input.decision];
      after[cmd.defer.at]=state;
      if(!canAct(target,scope,after,actor))return denied();
      const response={ok:true,id:input.id,target:id,decision:input.decision,state,revision:row.revision+1};
      const reverse=cmd.defer.reverse;
      if(reverse?.decision===input.decision) {
        const related=readPlan.entities[reverse.entity];
        const sourceScope={entity:reverse.entity,owner:null,set:[{at:reverse.at}]};
        const source=scopedRow(actor,related,sourceScope,fromStore(genericId,job.linked));
        if(!source)return denied();
        const delta=job.put_back,next=source.before[reverse.at]+delta;
        if(!Number.isSafeInteger(delta)||delta<=0||!validValue(related.fields[reverse.at],next))return err('COMMAND_CONSTRAINT');
        if(source.revision===MAX_REVISION)return err('COMMAND_STALE');
        update(sourceScope,source,[toStore(related.fields[reverse.at],next)]);
      }
      update(scope,row,[toStore(target.fields[cmd.defer.at],state)]);
      const changed=db.prepare('UPDATE pac_q_decisions SET outcome=?, response=? WHERE tenant=? AND command=? AND id=? AND outcome IS NULL')
        .run(input.decision,JSON.stringify(response),...keys);
      if(changed.changes!==1)throw Error('Unexpected deferred decision race');
      return response;
    });
  }
  function collectionReview(actor,entity,cmd,reference) {
    const c=cmd.collection,columns=entity.fields.map(f=>quote(f.name));
    const keySQL=columns[entity.tenant]+' = ? AND '+columns[entity.id]+' = ?';
    const tenant=toStore(genericId,actor.tenant), owner=toStore(genericId,actor.id);
    const params=[tenant,owner,toStore(entity.fields[c.active.at],c.active.value)];
    const where=[columns[entity.tenant]+' = ?',columns[cmd.owner]+' = ?',
      columns[c.active.at]+(c.active.op==='gt'?' > ?':' = ?')];
    for(const test of entity.access[actor.role].where){
      where.push(columns[test.index]+' = ?');
      params.push(toStore(entity.fields[test.index],test.actor?actor.id:test.value));
    }
    const raw=db.prepare('SELECT '+columns.join(', ')+', "_pac_revision" FROM '+table(entity)+' WHERE '+where.join(' AND ')+' ORDER BY '+columns[entity.id]+' LIMIT ?')
      .all(...params,c.limit+1);
    if(raw.length>c.limit)return err('COMMAND_CONSTRAINT');
    const rows=raw.map(item=>({tenant,key:item[entity.fields[entity.id].name],columns,keySQL,
      revision:item._pac_revision,before:entity.fields.map(f=>fromStore(f,item[f.name]))}));
    if(rows.some(row=>!canAct(entity,cmd,row.before,actor)))return denied();
    const items=rows.map(row=>Object.fromEntries(cmd.project.map(i=>[entity.fields[i].name,row.before[i]])));
    const total=c.total?rows.reduce((sum,row)=>sum+BigInt(row.before[c.total.quantity])*BigInt(row.before[c.total.unit]),0n):null;
    if(total!==null&&total>BigInt(MAX_REVISION))return err('COMMAND_CONSTRAINT');
    const binding=c.lifecycle?.projection?.reviewedRecord;
    let record;
    if(binding){
      const source=readPlan.entities[binding.source];
      const row=scopedRow(actor,source,{owner:binding.sourceOwner},reference);
      if(!row)return denied();
      record={id:reference,rev:row.revision,values:Object.fromEntries(binding.fields.map(f=>[f.name,row.before[f.from]]))};
    }
    const snapshot=sha(JSON.stringify([cmd.name,actor.tenant,actor.id,rows.map(r=>[r.before[entity.id],r.revision]),items,
      ...(record?[record]:[])]));
    return {ok:true,rows,record,view:{ok:true,snapshot,items,...(total===null?{}:{total:Number(total),currency:c.total.currency})}};
  }
  function insertOrder(projection,actor,id,state,total) {
    const entity=readPlan.entities[projection.entity];
    const values=[];
    for(const [pos,value] of [[entity.id,id],[entity.tenant,actor.tenant],[projection.owner,actor.id],
      [projection.status,state],[projection.amount,total],[projection.display,id],[projection.assigned,projection.assignment]]){
      if(!validValue(entity.fields[pos],value))throw Error('Generated order fields do not fit');
      values[pos]=toStore(entity.fields[pos],value);
    }
    const columns=entity.fields.map(f=>quote(f.name));
    db.prepare('INSERT INTO '+table(entity)+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')').run(...values);
  }
  function insertOrderLines(l, actor, order, items) {
    const p=l.projection, shape=p.lines, entity=readPlan.entities[shape.entity];
    const cols=entity.fields.map(f=>quote(f.name));
    const stmt=db.prepare('INSERT INTO '+table(entity)+' ('+cols.join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')');
    for(const item of items){
      const values=[];
      for(const [pos,value] of [[entity.id,randomUUID()],[entity.tenant,actor.tenant],[shape.parent,order],[shape.owner,actor.id],
        [shape.assigned,p.assignment],...shape.fields.map(x=>[x.at,item[x.source]])]){
        if(!validValue(entity.fields[pos],value))throw Error('Order line does not fit typed projection');
        values[pos]=toStore(entity.fields[pos],value);
      }
      stmt.run(...values);
    }
  }
  function insertReviewedRecord(p,actor,id,record) {
    const r=p.reviewedRecord, e=readPlan.entities[r.entity], values=[];
    for(const [i,value] of [[e.id,id],[e.tenant,actor.tenant],[r.parent,id],[r.buyer,actor.id],[r.desk,p.assignment],
      ...r.fields.map(f=>[f.at,record.values[f.name]])]){
      if(!validValue(e.fields[i],value))throw Error('Reviewed snapshot does not fit typed projection');
      values[i]=toStore(e.fields[i],value);
    }
    const columns=e.fields.map(f=>quote(f.name));
    db.prepare('INSERT INTO '+table(e)+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')').run(...values);
  }
  function projectOrder(projection,tenant,id,from,to) {
    if(!projection)return;
    const entity=readPlan.entities[projection.entity], field=entity.fields[projection.status], c=quote(field.name);
    const changed=db.prepare('UPDATE '+table(entity)+' SET '+c+'=?, "_pac_revision"="_pac_revision"+1 WHERE '+
      quote(entity.fields[entity.tenant].name)+'=? AND '+quote(entity.fields[entity.id].name)+'=? AND '+c+'=? AND "_pac_revision"<?')
      .run(toStore(field,to),tenant,toStore(genericId,id),toStore(field,from),MAX_REVISION);
    if(changed.changes!==1)throw Error('Order projection diverged from authoritative phase');
  }
  function collect(actor,entity,cmd,input) {
    if(!shape(input,['snapshot','key','input'])||typeof input.snapshot!=='string'||!/^[a-f0-9]{64}$/.test(input.snapshot)||
       typeof input.key!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(input.key)||!shape(input.input,cmd.input.map(f=>f.name)))return err('COMMAND_INPUT');
    const args=cmd.input.map(f=>input.input[f.name]);
    if(!args.every((v,i)=>validValue(cmd.input[i],v)))return err('COMMAND_INPUT');
    const payment=cmd.collection.lifecycle?.payment;
    const keys=[toStore(genericId,actor.tenant),toStore(genericId,actor.id),input.key];
    const digest=sha(JSON.stringify([cmd.name,actor.role,input.snapshot,args]));
    return transact(true,()=>{
      const retained=prior(keys,digest);
      if(retained)return retained;
      if(payment&&!own(payment.fixtures,input.input[payment.input]))return err('COMMAND_INPUT');
      const binding=cmd.collection.lifecycle?.projection?.reviewedRecord;
      const reviewed=collectionReview(actor,entity,cmd,binding?input.input[binding.reference]:undefined);
      if(!reviewed.ok)return reviewed;
      if(reviewed.view.snapshot!==input.snapshot)return err('COMMAND_STALE');
      if(!reviewed.rows.length||reviewed.rows.some(r=>r.revision===MAX_REVISION))return err('COMMAND_CONSTRAINT');
      const id=randomUUID(),effect={id,type:cmd.collection.effect.type,dueAt:Date.now()+cmd.collection.effect.delayMs};
      const response={...reviewed.view,id,effect};
      const bytes=prepareReceipt(response);
      if(typeof bytes!=='string')return bytes;
      db.prepare('INSERT INTO pac_q_collection_results VALUES (?,?,?,?,?,?)')
        .run(id,keys[0],keys[1],cmd.name,JSON.stringify(input.input),JSON.stringify(reviewed.view));
      db.prepare('INSERT INTO pac_q_collection_outbox VALUES (?,?,?)').run(id,effect.type,effect.dueAt);
      if(cmd.collection.lifecycle){
        const l=cmd.collection.lifecycle;
        db.prepare('INSERT INTO pac_q_collection_state VALUES (?,?)').run(id,l.submit.to);
        if(l.projection){
          insertOrder(l.projection,actor,id,l.submit.to,reviewed.view.total);
          if(l.projection.lines)insertOrderLines(l,actor,id,reviewed.view.items);
          if(l.projection.reviewedRecord)insertReviewedRecord(l.projection,actor,id,reviewed.record);
        }
      }
      const next=toStore(entity.fields[cmd.collection.active.at],cmd.collection.consume);
      for(const row of reviewed.rows)update(cmd,row,[next]);
      retain(keys,digest,bytes);
      return response;
    });
  }
  function dueCollections(actor,cmd,input) {
    if(!validActor(actor))return denied();
    const l=cmd.collection.lifecycle;
    const step=[l.expire,l.accept,l.payment?.yes].find(x=>x?.roles.includes(actor.role));
    if(!step)return denied();
    if(!shape(input,['limit'])||!Number.isInteger(input.limit)||input.limit<1||input.limit>25)return err('COMMAND_INPUT');
    const tenant=toStore(genericId,actor.tenant);
    const rows=db.prepare('SELECT r.id FROM pac_q_collection_results r JOIN pac_q_collection_outbox o USING(id) JOIN pac_q_collection_state s USING(id) WHERE r.tenant=? AND r.command=? AND s.state=? AND o.due_at<=? ORDER BY o.due_at,r.id LIMIT ?')
      .all(tenant,cmd.name,step.from,Date.now(),input.limit);
    return {ok:true,items:rows.map(x=>({id:x.id}))};
  }
  function planStock(l,actor,snapshot) {
    const target=readPlan.entities[l.stock], field=target.fields[l.available];
    const grouped=new Map();
    for(const item of snapshot.items) {
      const sku=item[l.key], units=item[l.quantity];
      if(!validValue(genericId,sku)||!Number.isSafeInteger(units)||units<=0)throw Error('Invalid captured demand');
      const sum=(grouped.get(sku)??0)+units;
      if(!Number.isSafeInteger(sum))throw Error('Unsafe captured demand');
      grouped.set(sku,sum);
    }
    if(!grouped.size)throw Error('Missing captured demand');
    const record={entity:l.stock,owner:null,set:[{at:l.available}]}, plan=[];
    for(const [sku,units] of [...grouped].sort(([a],[b])=>cmp(a,b))){
      const row=scopedRow(actor,target,record,sku);
      if(!row||!validValue(field,row.before[l.available]-units))return null;
      if(row.revision===MAX_REVISION)throw Error('Inventory revision exhausted');
      plan.push({record,row,units,next:toStore(field,row.before[l.available]-units)});
    }
    return plan;
  }
  function settleFixture(l,actor,id,input) {
    const payment=l.payment, fixture=input[payment.input];
    if(!own(payment.fixtures,fixture))throw Error('Unknown immutable payment fixture');
    const job=db.prepare('SELECT status FROM pac_q_collection_payment WHERE id=?').get(id);
    if(job?.status!=='queued')throw Error('Synthetic payment must have a durable queued result');
    const holds=db.prepare('SELECT sku,units,status FROM pac_q_collection_holds WHERE id=? ORDER BY sku').all(id);
    if(!holds.length||holds.some(h=>h.status!=='held'))throw Error('Synthetic payment requires unresolved holds');
    const accept=payment.fixtures[fixture]==='accept';
    if(!accept){
      const record={entity:l.stock,owner:null,set:[{at:l.available}]}, entity=readPlan.entities[l.stock];
      const restores=[];
      for(const hold of holds){
        const row=scopedRow(actor,entity,record,fromStore(genericId,hold.sku));
        const field=entity.fields[l.available], next=row?.before[l.available]+hold.units;
        if(!row||row.revision===MAX_REVISION||!validValue(field,next))return null;
        restores.push([row,toStore(field,next)]);
      }
      for(const [row,next] of restores)update(record,row,[next]);
    }
    const finalized=db.prepare("UPDATE pac_q_collection_holds SET status=? WHERE id=? AND status='held'")
      .run(accept?'committed':'released',id);
    const updated=db.prepare("UPDATE pac_q_collection_payment SET status=? WHERE id=? AND status='queued'")
      .run(accept?'accepted':'declined',id);
    if(finalized.changes!==holds.length||updated.changes!==1)throw Error('Unexpected synthetic settlement race');
    return accept?payment.yes:payment.no;
  }
  function resolveCollection(actor,cmd,input) {
    if(!validActor(actor))return denied();
    if(!shape(input,['id','decision'])||!validValue(genericId,input.id))return err('COMMAND_INPUT');
    const l=cmd.collection.lifecycle, step=[l.cancel,l.expire,l.accept,l.payment?.yes].find(x=>x?.name===input.decision);
    if(!step)return err('COMMAND_INPUT');
    if(!step.roles.includes(actor.role))return denied();
    const tenant=toStore(genericId,actor.tenant), principal=toStore(genericId,actor.id);
    return transact(true,()=>{
      const row=db.prepare('SELECT r.actor,r.snapshot,r.input,s.state,o.due_at FROM pac_q_collection_results r JOIN pac_q_collection_state s USING(id) JOIN pac_q_collection_outbox o USING(id) WHERE r.id=? AND r.tenant=? AND r.command=?')
        .get(input.id,tenant,cmd.name);
      if(!row||step===l.cancel&&!Buffer.from(row.actor).equals(principal))return denied();
      const retained=db.prepare('SELECT response,actor FROM pac_q_collection_steps WHERE id=? AND operation=?').get(input.id,step.name);
      if(retained)return Buffer.from(retained.actor).equals(principal)?JSON.parse(retained.response):denied();
      const now=Date.now();
      if(row.state!==step.from||(step===l.cancel?now>=row.due_at:now<row.due_at))return err('COMMAND_STALE');
      const plan=step===l.accept?planStock(l,actor,JSON.parse(row.snapshot)):null;
      let outcome=step===l.accept&&!plan?l.reject:step;
      for(const hold of plan??[]){
        update(hold.record,hold.row,[hold.next]);
        db.prepare('INSERT INTO pac_q_collection_holds (id,sku,units) VALUES (?,?,?)').run(input.id,hold.row.key,hold.units);
      }
      if(l.payment&&step===l.accept&&plan)
        db.prepare("INSERT INTO pac_q_collection_payment VALUES (?,'queued')").run(input.id);
      if(l.payment&&step===l.payment.yes){
        const result=settleFixture(l,actor,input.id,JSON.parse(row.input));
        if(!result)return err('COMMAND_UNAVAILABLE');
        outcome=result;
      }
      const response={ok:true,id:input.id,decision:outcome.name,state:outcome.to,event:outcome.event};
      const changed=db.prepare('UPDATE pac_q_collection_state SET state=? WHERE id=? AND state=?').run(outcome.to,input.id,step.from);
      if(changed.changes!==1)throw Error('Unexpected collection lifecycle race');
      projectOrder(l.projection,tenant,input.id,step.from,outcome.to);
      db.prepare('INSERT INTO pac_q_collection_steps VALUES (?,?,?,?)').run(input.id,step.name,principal,JSON.stringify(response));
      return response;
    });
  }
  function revision(actor,name,input) {
    const auth=authority(actor,name);
    if(!auth)return denied();
    if(auth.cmd.collection){
      const binding=auth.cmd.collection.lifecycle?.projection?.reviewedRecord;
      if(!shape(input,binding?[binding.reference]:[])||
        binding&&!validValue(genericId,input[binding.reference]))return err('COMMAND_INPUT');
      const r=transact(false,()=>collectionReview(actor,auth.entity,auth.cmd,binding?input[binding.reference]:undefined));
      return r.record?{...r.view,reviewedRecord:r.record.values}:r.view??r;
    }
    if(auth.cmd.atomic||auth.cmd.creation)return atomicRevision(actor,auth.cmd,input);
    if(!shape(input,['id'])||!validValue(genericId,input.id))return err('COMMAND_INPUT');
    const row=scopedRow(actor,auth.entity,auth.cmd,input.id);
    return row?{ok:true,id:row.before[auth.entity.id],revision:row.revision}:denied();
  }
  function run(actor,name,input) {
    const auth=authority(actor,name);
    if(!auth)return denied();
    const {entity,cmd}=auth;
    if(cmd.collection)return collect(actor,entity,cmd,input);
    if(cmd.creation)return createRun(actor,cmd,input);
    if(cmd.atomic)return atomicRun(actor,cmd,input);
    const args=request(cmd,input);
    if(!args)return err('COMMAND_INPUT');
    const principal=toStore(genericId,actor.id);
    const requestHash=sha(JSON.stringify([cmd.name,actor.role,input.id,input.revision,args]));
    return transact(true,()=>{
      const row=scopedRow(actor,entity,cmd,input.id);
      if(!row)return denied();
      const {tenant,before,revision}=row;
      const keyArgs=[tenant,principal,input.key];
      const retained=prior(keyArgs,requestHash);
      if(retained)return retained;
      if(revision!==input.revision||revision===MAX_REVISION)return err('COMMAND_STALE');
      const rejectBefore=firstFailure(cmd.before,before,args);
      if(rejectBefore)return err(rejectBefore);
      const after=[...before], assign=[];
      for(const entry of cmd.set) {
        const field=entity.fields[entry.at], value=rhs(entry.rhs,args);
        const next=entry.op==='assign'?value:entry.op==='add'?before[entry.at]+value:entry.op==='sub'?before[entry.at]-value:undefined;
        if(!validValue(field,next))return err('COMMAND_CONSTRAINT');
        after[entry.at]=next===0?0:next;
        assign.push(toStore(field,after[entry.at]));
      }
      if(!canAct(entity,cmd,after,actor))return denied();
      const rejectAfter=firstFailure(cmd.after,after,args);
      if(rejectAfter)return err(rejectAfter);
      const response={ok:true,id:before[entity.id],revision:revision+1,
        record:Object.fromEntries(cmd.project.map(i=>[entity.fields[i].name,after[i]]))};
      const bytes=prepareReceipt(response);
      if(typeof bytes!=='string')return bytes;
      if(cmd.collectionTransition){
        const binding=cmd.collectionTransition;
        const shifted=db.prepare('UPDATE pac_q_collection_state SET state=? WHERE id=? AND state=? AND EXISTS (SELECT 1 FROM pac_q_collection_results r WHERE r.id=? AND r.tenant=? AND r.command=?)')
          .run(binding.to,input.id,binding.from,input.id,tenant,binding.of);
        if(shifted.changes!==1)return err('COMMAND_STALE');
        db.prepare('INSERT INTO pac_q_collection_steps VALUES (?,?,?,?)')
          .run(input.id,binding.action,principal,JSON.stringify({...response,event:binding.event}));
      }
      update(cmd,row,assign);
      retain(keyArgs,requestHash,bytes);
      return response;
    });
  }
  return Object.freeze({revision,run,pending,resolve,close:()=>db.close()});
}
