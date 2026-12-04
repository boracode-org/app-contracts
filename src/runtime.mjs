import {compileContract,stable} from './contract.mjs';
export {objectSchema} from './contract.mjs';
export class Fault extends Error {
 constructor(code,message,status){super(message);Object.assign(this,{code,status});}
}
export const stop=(code,msg,status)=>{throw new Fault(code,msg,status)};
const validIdentity=a=>!!a&&typeof a.id==='string'&&a.id.length>0&&a.id.length<=128&&typeof a.role==='string';
export function createMemoryStore(){
 let snapshot=null;
 return {load:()=>structuredClone(snapshot),commit:(_before,after)=>{snapshot=structuredClone(after)}};
}
export function createRuntime(source,{domain,store=createMemoryStore(),observe=()=>{},clock=()=>globalThis.performance.now()}={}){
 const {contract,operations}=compileContract(source);
 if(!domain||typeof domain.initial!=='function'||typeof domain.inScope!=='function')throw new Error('Missing a trusted App Contract domain adapter');
 for (const name of operations.keys())if(!Object.hasOwn(domain.operations,name)||typeof domain.operations[name]!=='function')throw new Error('Missing handler: '+name);
 const key=contract.id+'@'+contract.contractVersion;
 function read(){
  const s=store.load();
  if(s?.contract!==undefined&&s.contract!==key)throw new Error('Stored contract revision is incompatible: explicit migration required');
  return s??{contract:key,state:domain.initial(),ledger:[],receipts:[]};
 }
 function execute(name,input,actor,{surface='direct'}={}){
  const started=clock();let outcome='ok';
  try{
   const op=operations.get(name);
   if(!op)stop('NOT_FOUND','Unknown operation.',404);
   if(!validIdentity(actor))stop('UNAUTHENTICATED','Identity required.',401);
   if(!op.spec.roles.includes(actor.role)||(surface==='mcp'&&op.spec.agent!==true))
    stop('FORBIDDEN','Operation not available to this identity.',403);
   if(!op.validInput(input))stop('INVALID_INPUT','Input did not match the App Contract.',400);
   const before=read();
   const state=structuredClone(before.state);
   if(domain.inScope({actor,operation:name,input,state:structuredClone(state)})!==true)
    stop('FORBIDDEN','Operation not available to this identity.',403);
   if(op.spec.kind==='query'){
    const result=domain.operations[name](state,input,actor);
    if(!op.validOutput(result))throw new Error('Invalid query result: '+name);
    return structuredClone(result);
   }
   const commandKey=stable([actor.id,input.commandId]),fingerprint=stable([name,input]);
   const prior=before.receipts.find(r=>r.key===commandKey);
   if(prior){
    if(prior.fingerprint!==fingerprint)stop('ID_CONFLICT','Command ID was already used for another input.',409);
    outcome='replayed';return structuredClone(prior.result);
   }
   if(before.ledger.length>=256)stop('CAPACITY','Demo command limit reached.',409);
   const effect=domain.operations[name](state,input,actor);
   if(!effect||!Object.hasOwn(effect,'state')||!op.validOutput(effect.result))throw new Error('Invalid handler result: '+name);
   const after={contract:key,state:effect.state,ledger:[...before.ledger,{sequence:before.ledger.length+1,name,actorId:actor.id}],
    receipts:[...before.receipts,{key:commandKey,fingerprint,result:effect.result}]};
   store.commit(before,after);
   return structuredClone(effect.result);
  }catch(e){outcome=e instanceof Fault?e.code:'INTERNAL';throw e}
  finally{try{observe({operation:operations.has(name)?name:'unknown',surface,outcome,durationMs:Math.max(0,clock()-started)})}catch{}}
 }
 return {execute,ledger:()=>structuredClone(read().ledger)};
}
