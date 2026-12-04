import {DatabaseSync} from 'node:sqlite'
import {empty} from './runtime.mjs'
export function sqlite(file){
 const db=new DatabaseSync(file)
 db.exec("PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS pac(key INTEGER PRIMARY KEY, value TEXT NOT NULL)")
 const get=db.prepare("SELECT value FROM pac WHERE key=1"), put=db.prepare("INSERT INTO pac VALUES(1,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
 const read=()=>JSON.parse(get.get()?.value??JSON.stringify(empty()))
 return {read:async()=>read(),update:async fn=>{
    db.exec('BEGIN IMMEDIATE')
    try {const s=read();const result=fn(s);put.run(JSON.stringify(s));db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
 },close:()=>db.close()}
}
