import {empty} from './runtime.mjs'
export async function browserStore(name,indexedDB=globalThis.indexedDB) {
 const db=await new Promise((resolve,reject)=>{
   const req=indexedDB.open(name,1)
   req.onupgradeneeded=()=>req.result.createObjectStore('pac')
   req.onerror=()=>reject(req.error)
   req.onsuccess=()=>resolve(req.result)
 })
 function access(fn){
   return new Promise((resolve,reject)=>{
     const tx=db.transaction('pac',fn?'readwrite':'readonly'), table=tx.objectStore('pac'), req=table.get('state')
     let out, reason
     req.onsuccess=()=>{
       try{const state=req.result??empty();out=fn?fn(state):state;if(fn)table.put(state,'state')}
       catch(e){reason=e;tx.abort()}
     }
     tx.oncomplete=()=>resolve(out)
     tx.onabort=()=>reject(reason??tx.error??new Error('transaction aborted'))
     tx.onerror=()=>reject(tx.error)
   })
 }
 return {read:()=>access(),update:fn=>access(fn),close:()=>db.close()}
}
