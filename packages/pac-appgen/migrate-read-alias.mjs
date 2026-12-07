import {createHash} from 'node:crypto';
const fingerprint=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const wireHash=p=>createHash('sha256').update(JSON.stringify(p,null,2)+'\n').digest('hex');

// Offline only. Callers must stop old hosts and retain a recoverable snapshot.
// This does not change the physical schema or migrate existing client watches.
export function migrateReadAlias(db,prior,next) {
  const reject=()=>{throw Error('Unsupported SQLite migration: expected one exact read alias');};
  const {query:q,command:c,subscription:s}=prior;
  const {query:n,command:d,subscription:t}=next;
  if(q?.schema!=='pac.query-plan/v1'||c?.schema!=='pac.command-plan/v1'||s?.schema!=='pac.subscription-plan/v1'||
     c.id!==q.id||c.readPlanSha256!==wireHash(q)||s.queryPlanSha256!==wireHash(q)||
     !Array.isArray(q.queries)||!Array.isArray(n?.queries)||n.queries.length!==q.queries.length+1)reject();
  const isIntroduced=x=>!q.queries.some(y=>y.name===x.name);
  const added=n.queries.filter(isIntroduced);
  if(added.length!==1||!/^[a-z][a-z0-9_]{0,46}$/.test(added[0].name)||
     !q.queries.some(x=>eq({...x,name:added[0].name},added[0]))||
     !eq({...n,queries:n.queries.filter(x=>!isIntroduced(x))},q)||
     !eq(d,{...c,readPlanSha256:wireHash(n)})||
     !eq(t,{...s,queryPlanSha256:wireHash(n)}))reject();
  const bindings=[['pac_q_manifest','',q,n],['pac_q_command_manifest','',c,d],['pac_watch_signal',' WHERE id=1',s,t]];
  db.exec('BEGIN EXCLUSIVE');
  try{
    for(const [table,where,oldPlan] of bindings){
      const rows=db.prepare('SELECT plan_hash FROM '+table+where+' LIMIT 2').all();
      if(rows.length!==1||rows[0].plan_hash!==fingerprint(oldPlan))throw Error('SQLite baseline plan binding mismatch: '+table);
    }
    for(const [table,where,oldPlan,newPlan] of bindings){
      const predicate=where?where+' AND plan_hash=?':' WHERE plan_hash=?';
      if(db.prepare('UPDATE '+table+' SET plan_hash=?'+predicate).run(fingerprint(newPlan),fingerprint(oldPlan)).changes!==1)
        throw Error('SQLite plan binding changed: '+table);
    }
    db.exec('COMMIT');
    return {alias:added[0].name,oldQuery:fingerprint(q),newQuery:fingerprint(n)};
  }catch(error){ db.exec('ROLLBACK'); throw error; }
}
