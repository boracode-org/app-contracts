import {DatabaseSync} from 'node:sqlite';
import {fingerprint,options} from './query-sqlite.mjs';

// The durable invalidation high-watermark is committed by generated SQLite
// triggers in the same transaction as state and receipts. It is not a row log.
// Multiple writes can be coalesced to a present-tense projection; the browser
// never receives raw changes, global offsets, row keys, or tenant addresses.
export function openSubscriptionStore(path,plan) {
  const db=new DatabaseSync(path,options);
  const read=connection=>connection.prepare(
    'SELECT epoch,plan_hash,head,published FROM pac_watch_signal WHERE id=1').get();
  const store=read(db);
  if(!store||store.plan_hash!==fingerprint(plan)||!/^[a-f0-9-]{36}$/.test(store.epoch)){
    db.close();throw Error('Subscription store plan binding mismatch');
  }
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA busy_timeout=2000');
  return Object.freeze({epoch:store.epoch,
    snapshot(query,actor,name,input){
      return query.run(actor,name,input,(connection,result)=>({data:result,head:read(connection).head}));
    },
    pending:()=>{
      const {head,published}=read(db);
      return head>published?head:null;
    },
    acknowledge:head=>{
      db.prepare('UPDATE pac_watch_signal SET published=? WHERE id=1 AND published<? AND head>=?').run(head,head,head);
    },
    close:()=>db.close()
  });
}
