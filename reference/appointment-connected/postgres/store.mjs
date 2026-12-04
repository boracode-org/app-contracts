import pg from 'pg'
import {createHash} from 'node:crypto'
import {contract,contractHash,caseIDs,validateCommand} from '../store.mjs'
import {appointmentStep,slots} from '../../../packages/pac-compiler/appointment.mjs'
const {Pool}=pg
const fail=(status,code)=>({status,body:{ok:false,code}})
const snapshotRow=e=>e?{caseId:e.id,revision:e.rev,state:e.state,visit:e.visit}:null
const selectCase='SELECT id,rev,state,visit FROM pac_case_state WHERE id=$1'
export async function createPgStore(config) {
 const pool=new Pool({...config,max:4,connectionTimeoutMillis:3000,statement_timeout:4000})
 const init=await pool.connect()
 try{
  await init.query('BEGIN')
  // Serialize concurrent boot migrations: both independently started servers see the same schema.
  await init.query('SELECT pg_advisory_xact_lock(5876161)')
  await init.query(`
   CREATE TABLE IF NOT EXISTS pac_case_state(id text PRIMARY KEY, rev integer NOT NULL CHECK (rev>=0), state text NOT NULL, visit jsonb);
   CREATE TABLE IF NOT EXISTS pac_reservations(slot text PRIMARY KEY,case_id text UNIQUE REFERENCES pac_case_state(id));
   CREATE TABLE IF NOT EXISTS pac_receipts(actor text NOT NULL, cmd_key text NOT NULL, hash text NOT NULL, result jsonb NOT NULL, PRIMARY KEY(actor,cmd_key));
   CREATE TABLE IF NOT EXISTS pac_changes(case_id text REFERENCES pac_case_state(id), rev integer NOT NULL, snapshot jsonb NOT NULL, PRIMARY KEY(case_id,rev));
   CREATE TABLE IF NOT EXISTS pac_meta(key text PRIMARY KEY, value text NOT NULL);
  `)
  await init.query("INSERT INTO pac_meta VALUES ('contract',$1) ON CONFLICT DO NOTHING",[contractHash])
  const {rows}=await init.query("SELECT value FROM pac_meta WHERE key='contract'")
  if(rows[0]?.value!==contractHash)throw Error('Database contract version mismatch')
  for(const id of caseIDs)await init.query('INSERT INTO pac_case_state VALUES ($1,0,$2,NULL) ON CONFLICT DO NOTHING',[id,contract.initial])
  await init.query('COMMIT')
 }catch(e){
  await init.query('ROLLBACK').catch(()=>{});init.release();await pool.end();throw e
 }
 init.release()
 const snapshot=async id=>snapshotRow((await pool.query(selectCase,[id])).rows[0])
 async function availability(){
  const {rows}=await pool.query('SELECT slot FROM pac_reservations WHERE case_id IS NOT NULL')
  const taken=new Set(rows.map(r=>r.slot))
  return slots.map(slot=>({slot,available:!taken.has(slot)}))
 }
 async function changes(id,after){
  const {rows}=await pool.query('SELECT snapshot FROM pac_changes WHERE case_id=$1 AND rev>$2 ORDER BY rev LIMIT 50',[id,after])
  return rows.map(r=>r.snapshot)
 }
 async function transact(actor,raw){
  const cmd=validateCommand(raw)
  if(!cmd)return fail(400,'BAD_COMMAND')
  if(!actor.cases.includes(cmd.caseId))return fail(403,'CASE_DENIED')
  const fingerprint=createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
  const db=await pool.connect()
  try{
   await db.query('BEGIN')
   await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[actor.id,cmd.key])
   const result=await apply(db,actor,cmd,fingerprint)
   await db.query('COMMIT')
   return result
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}
  finally{db.release()}
 }
 return {snapshot,availability,changes,transact,close:()=>pool.end()}
}
async function apply(db,actor,cmd,fingerprint){
 const prior=(await db.query('SELECT hash,result FROM pac_receipts WHERE actor=$1 AND cmd_key=$2',[actor.id,cmd.key])).rows[0]
 if(prior)return prior.hash===fingerprint?{status:200,body:prior.result}:fail(409,'KEY_REUSE')
 const s=snapshotRow((await db.query(selectCase+' FOR UPDATE',[cmd.caseId])).rows[0])
 if(!s||s.revision!==cmd.expectedRevision)return fail(409,'STALE_REVISION')
 const next=appointmentStep(contract,{state:s.state,visit:s.visit,history:[]},actor.role,cmd.event,cmd.payload)
 if(!next.ok)return fail(next.reason==='role_denied'?403:409,next.reason.toUpperCase())
 if(cmd.event==='schedule'){
  const r=await db.query(`INSERT INTO pac_reservations AS r VALUES ($1,$2)
   ON CONFLICT (slot) DO UPDATE SET case_id=excluded.case_id WHERE r.case_id IS NULL RETURNING slot`,[cmd.payload.slot,cmd.caseId])
  if(!r.rowCount)return fail(409,'SLOT_TAKEN')
 }else if(['reschedule','cancel','complete'].includes(cmd.event)){
  await db.query('UPDATE pac_reservations SET case_id=NULL WHERE case_id=$1',[cmd.caseId])
 }
 const v=next.next.visit
 const {rows}=await db.query('UPDATE pac_case_state SET rev=rev+1,state=$2,visit=$3 WHERE id=$1 RETURNING id,rev,state,visit',[cmd.caseId,next.next.state,v===null?null:JSON.stringify(v)])
 const state=snapshotRow(rows[0])
 const body={ok:true,contractSha256:contractHash,key:cmd.key,...state}
 const saved=await db.query('INSERT INTO pac_receipts VALUES ($1,$2,$3,$4) RETURNING result',[actor.id,cmd.key,fingerprint,JSON.stringify(body)])
 await db.query('INSERT INTO pac_changes VALUES ($1,$2,$3)',[cmd.caseId,state.revision,JSON.stringify(state)])
 return {status:200,body:saved.rows[0].result}
}
