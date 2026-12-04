// Synthetic practice notes only. Authoritative commands never read this store.
import {replica} from './notes.mjs';
export async function persistPracticeNotes(indexedDB){
 const db=await new Promise((resolve,reject)=>{
  const request=indexedDB.open('app-contracts-lab',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('notes');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction('notes','readwrite'), store=tx.objectStore('notes');
   const get=store.get('practice');let result;
   tx.oncomplete=()=>resolve(result);
   tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Note transaction aborted.'));
   get.onsuccess=()=>{
    const existing=replica(),left=replica(),right=replica();
    try{
     if(get.result){existing.merge(get.result);left.merge(get.result);right.merge(get.result);}
     left.add('manager-a','Practice price discovery.');
     right.add('rep-b','Ask a follow-up before quoting a discount.');
     const l=left.export(),r=right.export();
     left.merge(r);right.merge(l);existing.merge(l);existing.merge(r);
     store.put(existing.export(),'practice');
     result={left:left.list(),right:right.list(),restored:Boolean(get.result)};
    }catch{tx.abort()}
    finally{existing.close();left.close();right.close()}
   };
  });
 }finally{db.close()}
}
