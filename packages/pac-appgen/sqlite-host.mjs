import {DatabaseSync} from 'node:sqlite'
import {createApp} from './runtime.mjs'
export function sqliteApp(plan,path,version){
 const db=new DatabaseSync(path)
 db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS pac_app(id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL, state TEXT);`)
 db.prepare('INSERT OR IGNORE INTO pac_app(id,version) VALUES(1,?)').run(version)
 const query=db.prepare('SELECT version,state FROM pac_app WHERE id=1')
 const update=db.prepare('UPDATE pac_app SET state=? WHERE id=1 AND version=?')
 function load(){
  const row=query.get()
  if(row.version!==version)throw Error('Database is pinned to a different generated program')
  return row.state?JSON.parse(row.state):undefined
 }
 load()
 function mutate(fn){
  db.exec('BEGIN IMMEDIATE')
  try{
   const app=createApp(plan,{restored:load(),persist:s=>{
    if(update.run(JSON.stringify(s),version).changes!==1)throw Error('Version changed')
   }})
   const r=fn(app)
   db.exec('COMMIT')
   return r
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {
  read:()=>createApp(plan,{restored:load()}).read(),
  dispatch:(actor,id,args)=>mutate(app=>app.dispatch(actor,id,args)),
  checkout:(actor,product,args)=>mutate(app=>app.checkout(actor,product,args)),
  close:()=>db.close()
 }
}
