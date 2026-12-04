import contract from '../contracts/ridealong.json' with {type:'json'};
import focusContract from '../contracts/focus.json' with {type:'json'};
import {createRuntime} from './runtime.mjs';
import {createApi} from './api.mjs';
import {ridealong,identities} from './apps/ridealong.mjs';
import {focus,focusIdentities} from './apps/focus.mjs';
export {contract,identities};
export const bundles={
 'ridealong-lab':{contract,domain:ridealong,identities,defaultInput:{appointmentId:'demo-1'},defaultRole:'rep'},
 'focus-ledger':{contract:focusContract,domain:focus,identities:focusIdentities,defaultInput:{sessionId:'sample'},defaultRole:'operator'}
};
export function bindSystem(bundle,opts){
 const tokens=new Map(Object.entries(bundle.identities).map(([role,identity])=>['Bearer demo-'+role,identity]));
 const runtime=createRuntime(bundle.contract,{...opts,domain:bundle.domain});
 return {runtime,...createApi(bundle.contract,runtime,request=>tokens.get(request.headers.get('authorization')))};
}
export function createSystem(opts){return bindSystem(bundles['ridealong-lab'],opts)}
export function client(transport=globalThis.fetch,base='http://127.0.0.1:4317',bundle=bundles['ridealong-lab']){
 return async (name,input={},role=bundle.defaultRole)=>{
   const response=await transport(new Request(base+'/api/'+name,{method:'POST',headers:{authorization:'Bearer demo-'+role,'content-type':'application/json'},body:JSON.stringify({...bundle.defaultInput,...input})}));
   const result=await response.json();
   if(!response.ok)throw Object.assign(new Error(result.message),{code:result.error,status:response.status});
   return result;
 };
}
