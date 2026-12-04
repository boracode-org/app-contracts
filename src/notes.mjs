import * as Y from 'yjs';
export function replica(){
 const doc=new Y.Doc(), notes=doc.getMap('notes');
 return {
  add(key,text){if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)||typeof text!=='string'||text.length>240) throw new TypeError('Invalid note');notes.set(key,text)},
  list:()=>[...notes.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0),
  export:()=>Y.encodeStateAsUpdate(doc),
  merge:update=>Y.applyUpdate(doc,update),
  close:()=>doc.destroy()
 };
}
export function offlineDemo(){
 const a=replica(),b=replica();
 try{
  a.add('manager-a','Practice price discovery.');
  b.add('rep-b','Ask a follow-up before quoting a discount.');
  const ua=a.export(),ub=b.export();
  a.merge(ub); b.merge(ua); a.merge(ub);
  return {left:a.list(),right:b.list()};
 }finally{a.close();b.close()}
}
