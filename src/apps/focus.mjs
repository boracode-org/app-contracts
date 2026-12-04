import {stop} from '../runtime.mjs';
const effect=state=>({state,result:state});
export const focus={
 initial:()=>({phase:'idle',completed:0}),
 inScope:({actor,input})=>actor.team==='garden-a'&&input.sessionId==='sample',
 operations:{
  session:state=>state,
  startBlock(state){
   if(state.phase!=='idle')stop('STATE_CONFLICT','A focus block is already active.',409);
   return effect({...state,phase:'focused'});
  },
  finishBlock(state){
   if(state.phase!=='focused')stop('STATE_CONFLICT','Start a focus block first.',409);
   return effect({phase:'idle',completed:state.completed+1});
  }
 }
};
export const focusIdentities={ operator:{id:'operator-1',role:'operator',team:'garden-a'}, observer:{id:'observer-1',role:'observer',team:'garden-a'}, outside:{id:'observer-2',role:'observer',team:'garden-b'} };
