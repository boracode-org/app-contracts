import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {compile} from '../../packages/pac-compiler/spec.mjs'
import {guardCompilation} from '../../packages/pac-compiler/intent-check.mjs'
import {appointmentStep,slots,services} from '../../packages/pac-compiler/appointment.mjs'
const read=name=>readFileSync(new URL('../../examples/appointment-intake/'+name,import.meta.url),'utf8')
const checked=await guardCompilation(compile(JSON.parse(read('pac.json'))),read('intent.json'))
if(!checked.ok)throw Error('Appointment workflow failed its independent intent checks')
export const contract=checked.spec
export const contractHash=checked.intent.pacSha256
export const caseIDs=['case_a','case_b']
const eventIDs=new Set(contract.edges.map(x=>x[1]))
const commandKeys='caseId,event,expectedRevision,key,payload'
const token=/^[a-zA-Z0-9_-]{12,96}$/
const fail=(status,code)=>({status,body:{ok:false,code}})
export function validateCommand(o){
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).sort().join(',')!==commandKeys||
 !caseIDs.includes(o.caseId)||!eventIDs.has(o.event)||!Number.isSafeInteger(o.expectedRevision)||o.expectedRevision<0||typeof o.key!=='string'||!token.test(o.key))return null
 if(o.event==='schedule'){
  const p=o.payload
  if(!p||Object.keys(p).sort().join(',')!=='service,slot'||!services.includes(p.service)||!slots.includes(p.slot))return null
 }else if(o.payload!==null)return null
 return {caseId:o.caseId,event:o.event,expectedRevision:o.expectedRevision,key:o.key,payload:o.payload?{service:o.payload.service,slot:o.payload.slot}:null}
}
export function createStore(path){
 const db=new DatabaseSync(path)
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;')
 db.exec(`CREATE TABLE IF NOT EXISTS case_state(id TEXT PRIMARY KEY, rev INTEGER NOT NULL, state TEXT NOT NULL, visit TEXT);
 CREATE TABLE IF NOT EXISTS reservations(slot TEXT PRIMARY KEY, case_id TEXT UNIQUE REFERENCES case_state(id));
 CREATE TABLE IF NOT EXISTS receipts(actor TEXT NOT NULL, cmd_key TEXT NOT NULL, hash TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(actor,cmd_key));
 CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
 db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('contract',checked.intent.pacSha256)
 if(db.prepare("SELECT value FROM meta WHERE key='contract'").get().value!==checked.intent.pacSha256){db.close();throw Error('Database contract version mismatch')}
 const init=db.prepare('INSERT OR IGNORE INTO case_state VALUES (?,0,?,NULL)')
 for(const c of caseIDs)init.run(c,contract.initial)
 const snapshot=id=>{
  const e=db.prepare('SELECT id,rev,state,visit FROM case_state WHERE id=?').get(id)
  return e?{caseId:e.id,revision:e.rev,state:e.state,visit:e.visit===null?null:JSON.parse(e.visit)}:null
 }
 function transact(actor,raw){
  const cmd=validateCommand(raw)
  if(!cmd)return fail(400,'BAD_COMMAND')
  if(!actor.cases.includes(cmd.caseId))return fail(403,'CASE_DENIED')
  const fingerprint=createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
  db.exec('BEGIN IMMEDIATE')
  let result
  try{
   const prior=db.prepare('SELECT hash,result FROM receipts WHERE actor=? AND cmd_key=?').get(actor.id,cmd.key)
   if(prior)result=prior.hash===fingerprint?{status:200,body:JSON.parse(prior.result)}:fail(409,'KEY_REUSE')
   else {
    const s=snapshot(cmd.caseId)
    if(s.revision!==cmd.expectedRevision)result=fail(409,'STALE_REVISION')
    else {
     const next=appointmentStep(contract,{state:s.state,visit:s.visit,history:[]},actor.role,cmd.event,cmd.payload)
     if(!next.ok)result=fail(next.reason==='role_denied'?403:409,next.reason.toUpperCase())
     else {
      if(cmd.event==='schedule'){
       const existing=db.prepare('SELECT case_id FROM reservations WHERE slot=?').get(cmd.payload.slot)
       if(existing?.case_id)result=fail(409,'SLOT_TAKEN')
       else db.prepare('INSERT INTO reservations VALUES (?,?) ON CONFLICT(slot) DO UPDATE SET case_id=excluded.case_id').run(cmd.payload.slot,cmd.caseId)
      }else if(['reschedule','cancel','complete'].includes(cmd.event)){
       // Releases only the reservation for this synthetic case, not historical data.
       db.prepare('UPDATE reservations SET case_id=NULL WHERE case_id=?').run(cmd.caseId)
      }
      if(!result){
       db.prepare('UPDATE case_state SET rev=rev+1,state=?,visit=? WHERE id=?').run(next.next.state,next.next.visit?JSON.stringify(next.next.visit):null,cmd.caseId)
       const body={ok:true,contractSha256:checked.intent.pacSha256,key:cmd.key,...snapshot(cmd.caseId)}
       db.prepare('INSERT INTO receipts VALUES (?,?,?,?)').run(actor.id,cmd.key,fingerprint,JSON.stringify(body))
       result={status:200,body}
      }
     }
    }
   }
   db.exec('COMMIT')
   return result
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function availability(){
  const taken=new Set(db.prepare('SELECT slot FROM reservations WHERE case_id IS NOT NULL').all().map(s=>s.slot))
  return slots.map(slot=>({slot,available:!taken.has(slot)}))
 }
 return {snapshot,availability,transact,close:()=>db.close()}
}
