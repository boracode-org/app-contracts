import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createSQLiteQueryFixture,fingerprint,options,quote,table,toStore,fromStore} from './query-sqlite.mjs';
import {shape,own,validActor,validValue} from './query-runtime.mjs';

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
export function createSQLiteCommandFixture(readPlan,commandPlan,snapshot,path) {
  commandScope(readPlan,commandPlan);
  createSQLiteQueryFixture(readPlan,snapshot,path,{commandHash:fingerprint(commandPlan)});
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
  }catch(error){db.close();throw error;}
  function authority(actor,name){
    if(!validActor(actor))return null;
    const cmd=queries.get(name);
    if(!cmd||!cmd.roles.includes(actor.role))return null;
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
  function revision(actor,name,input) {
    const auth=authority(actor,name);
    if(!auth)return denied();
    if(!shape(input,['id'])||!validValue(genericId,input.id))return err('COMMAND_INPUT');
    const row=scopedRow(actor,auth.entity,auth.cmd,input.id);
    return row?{ok:true,id:row.before[auth.entity.id],revision:row.revision}:denied();
  }
  function run(actor,name,input) {
    const auth=authority(actor,name);
    if(!auth)return denied();
    const {entity,cmd}=auth;
    const args=request(cmd,input);
    if(!args)return err('COMMAND_INPUT');
    const principal=toStore(genericId,actor.id);
    const requestHash=sha(JSON.stringify([cmd.name,actor.role,input.id,input.revision,args]));
    const result=(value)=>{db.exec('COMMIT');return value;};
    db.exec('BEGIN IMMEDIATE');
    try{
      // SQL applies scoped authorization before materializing a row. No receipt is
      // fetched or modified until authorization succeeds on the current record.
      const row=scopedRow(actor,entity,cmd,input.id);
      if(!row)return result(denied());
      const {tenant,key,columns,keySQL,before,revision}=row;
      const keyArgs=[tenant,principal,input.key];
      const prior=db.prepare('SELECT request_hash,response FROM "pac_q_command_receipts" WHERE tenant=? AND actor=? AND key=?').get(...keyArgs);
      if(prior)return result(prior.request_hash===requestHash?JSON.parse(prior.response):err('COMMAND_KEY_REUSED'));
      if(revision!==input.revision||revision===MAX_REVISION)return result(err('COMMAND_STALE'));
      const rejectBefore=firstFailure(cmd.before,before,args);
      if(rejectBefore)return result(err(rejectBefore));
      const after=[...before], assign=[];
      for(const entry of cmd.set) {
        const field=entity.fields[entry.at], value=rhs(entry.rhs,args);
        const next=entry.op==='assign'?value:entry.op==='add'?before[entry.at]+value:entry.op==='sub'?before[entry.at]-value:undefined;
        if(!validValue(field,next))return result(err('COMMAND_CONSTRAINT'));
        after[entry.at]=next===0?0:next;
        assign.push(toStore(field,after[entry.at]));
      }
      if(!canAct(entity,cmd,after,actor))return result(denied());
      const rejectAfter=firstFailure(cmd.after,after,args);
      if(rejectAfter)return result(err(rejectAfter));
      const response={ok:true,id:before[entity.id],revision:revision+1,
        record:Object.fromEntries(cmd.project.map(i=>[entity.fields[i].name,after[i]]))};
      const bytes=JSON.stringify(response);
      if(Buffer.byteLength(bytes)>MAX_RESPONSE_BYTES)return result(err('COMMAND_CONSTRAINT'));
      if(db.prepare('SELECT count(*) AS n FROM "pac_q_command_receipts"').get().n>=MAX_RECEIPTS)
        return result(err('COMMAND_UNAVAILABLE'));
      const setSQL=cmd.set.map(e=>columns[e.at]+' = ?');
      const changed=db.prepare('UPDATE '+table(entity)+' SET '+setSQL.join(', ')+', "_pac_revision" = ? WHERE '+keySQL+' AND "_pac_revision" = ?')
        .run(...assign,revision+1,tenant,key,revision);
      if(changed.changes!==1)throw Error('Unexpected command revision mismatch');
      db.prepare('INSERT INTO "pac_q_command_receipts" (tenant,actor,key,request_hash,response) VALUES (?,?,?,?,?)')
        .run(...keyArgs,requestHash,bytes);
      return result(response);
    }catch(error){
      try{db.exec('ROLLBACK');}catch{}
      throw error;
    }
  }
  return Object.freeze({revision,run,close:()=>db.close()});
}
