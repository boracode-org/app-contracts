export function createController(invoke,{onNotes=()=>{}}={}){
 const initial={phase:'awaiting',score:null,cue:null,evidenceSecond:null,rubric:null};
 let current={appointment:initial,role:'rep',notice:'Ready for a synthetic appointment.',busy:false,notes:null},next=0;
 const listeners=new Set();
 const set=patch=>{current={...current,...patch};for(const cb of listeners)cb()};
 async function run(name,input={},role=current.role){
  if(current.busy)return false;
  set({busy:true,role});
  try{
   const appointment=await invoke(name,{...(name==='appointment'?{}:{commandId:'lab-'+(++next)}),...input},role);
   set({appointment,notice:({appointment:'In-scope appointment loaded.',recordConsent:'Consent decision saved.',capture:'Synthetic transcript attached.',score:'Coaching feedback ready.'})[name]});return true;
  }catch(e){set({notice:e.message});return false}
  finally{set({busy:false})}
 }
 return {getSnapshot:()=>current,subscribe:cb=>{listeners.add(cb);return()=>listeners.delete(cb)},
  run,notes:result=>{set({notes:result});onNotes(result)}};
}
