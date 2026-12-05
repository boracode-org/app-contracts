import {DatabaseSync} from 'node:sqlite';
import {closeSync,existsSync,openSync} from 'node:fs';
import {createHash} from 'node:crypto';

export function openPlaybackState(path,plan) {
  if(!existsSync(path))closeSync(openSync(path,'wx',0o600));
  const db=new DatabaseSync(path,{allowExtension:false,enableDoubleQuotedStringLiterals:false});
  const seal=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1500;');
  try{
    db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS pac_media_manifest (id INTEGER PRIMARY KEY CHECK(id=1), plan TEXT NOT NULL) STRICT;');
    db.prepare('INSERT OR IGNORE INTO pac_media_manifest VALUES(1,?)').run(seal);
    if(db.prepare('SELECT plan FROM pac_media_manifest WHERE id=1').get()?.plan!==seal)throw Error('Media state plan binding mismatch');
    db.exec("CREATE TABLE IF NOT EXISTS pac_media_checkpoint (scope TEXT PRIMARY KEY, position INTEGER NOT NULL CHECK(position>=0), sequence INTEGER NOT NULL CHECK(sequence>=0), active TEXT) STRICT, WITHOUT ROWID; CREATE TABLE IF NOT EXISTS pac_media_track_choice (scope TEXT PRIMARY KEY, audio TEXT NOT NULL, caption TEXT) STRICT, WITHOUT ROWID; COMMIT;");
  }catch(error){try{db.exec('ROLLBACK');}catch{}db.close();throw error;}
  const read=db.prepare('SELECT position, sequence, active FROM pac_media_checkpoint WHERE scope=?');
  function tx(fn){db.exec('BEGIN IMMEDIATE');try{const x=fn();db.exec('COMMIT');return x;}catch(error){try{db.exec('ROLLBACK');}catch{}throw error;}}
  return Object.freeze({
    open(scope,session,selection){
      return tx(()=>{
        const current=read.get(scope);
        if(!current){
          if(db.prepare('SELECT count(*) AS n FROM pac_media_checkpoint').get().n>=10000)return null;
          db.prepare('INSERT INTO pac_media_checkpoint VALUES(?,0,0,?)').run(scope,session);
        }else db.prepare('UPDATE pac_media_checkpoint SET active=?,sequence=0 WHERE scope=?').run(session,scope);
        if(selection)db.prepare('INSERT INTO pac_media_track_choice VALUES(?,?,?) ON CONFLICT(scope) DO UPDATE SET audio=excluded.audio,caption=excluded.caption')
          .run(scope,selection.audioTrackId,selection.captionTrackId);
        return current?.position??0;
      });
    },
    resume:scope=>read.get(scope)?.position??0,
    tracks(scope){
      const p=db.prepare('SELECT audio,caption FROM pac_media_track_choice WHERE scope=?').get(scope);
      return p?{audioTrackId:p.audio,captionTrackId:p.caption}:null;
    },
    active:(scope,session)=>read.get(scope)?.active===session,
    progress(scope,session,sequence,position){
      return tx(()=>{
        const current=read.get(scope);
        if(!current||current.active!==session||sequence<current.sequence)return null;
        if(sequence===current.sequence)return position===current.position?{positionMs:position,sequence,replayed:true}:null;
        db.prepare('UPDATE pac_media_checkpoint SET position=?,sequence=? WHERE scope=? AND active=?')
          .run(position,sequence,scope,session);
        return {positionMs:position,sequence,replayed:false};
      });
    },
    stop:(scope,session)=>{db.prepare('UPDATE pac_media_checkpoint SET active=NULL WHERE scope=? AND active=?').run(scope,session);},
    close:()=>db.close()
  });
}
