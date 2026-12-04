import {stop} from '../runtime.mjs';
export const identities=Object.freeze({
 rep:Object.freeze({id:'rep-1',role:'rep',team:'demo'}),
 manager:Object.freeze({id:'manager-1',role:'manager',team:'demo'}),
 outside:Object.freeze({id:'manager-2',role:'manager',team:'elsewhere'})
});
const transcript=()=>[{speaker:'homeowner',second:12,text:'That sounds too expensive.'},{speaker:'rep',second:16,text:'I can offer a discount.'}];
const project=({transcript,...rest})=>rest;
const effect=state=>({state,result:project(state)});
export const ridealong={
 initial:()=>({phase:'awaiting',score:null,cue:null,evidenceSecond:null,rubric:null,transcript:null}),
 inScope:({actor,input})=>actor.team==='demo'&&input.appointmentId==='demo-1',
 operations:{
  appointment:project,
  recordConsent(state,{granted}){
   if(!['awaiting','declined','ready'].includes(state.phase))stop('STATE_CONFLICT','Consent cannot rewrite a captured fixture.',409);
   return effect({...state,phase:granted?'ready':'declined'});
  },
  capture(state){
   if(state.phase!=='ready')stop('CONSENT_REQUIRED','Grant consent before capturing the fixture.',409);
   return effect({...state,phase:'captured',transcript:transcript()});
  },
  score(state){
   if(state.phase!=='captured')stop('STATE_CONFLICT','Capture once before scoring.',409);
   const line=state.transcript.find(x=>x.speaker==='rep'&&x.text.includes('discount'));
   return effect({...state,phase:'scored',score:line?20:100,cue:line?'Ask what feels too expensive before offering a discount.':null,evidenceSecond:line?.second??null,rubric:'pricing-objection@1'});
  }
 }
};
