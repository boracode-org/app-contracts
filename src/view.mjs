import React,{useSyncExternalStore} from 'react';
const h = React.createElement;
export function Workflow({controller,renderers,runMerge}){
 const {appointment,role,busy,notice,notes}=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const {Panel,Label,Action}=renderers;
 const act=(name,input)=>()=>void controller.run(name,input);
 const rep=role==='rep';
 return h(Panel,null,
  h(Label,{kind:'eyebrow'},'01 / SYNTHETIC APPOINTMENT'),
  h(Label,{kind:'title'},'From capture to coaching'),
  h(Label,null,'Marcus is meeting Dana for a home-services quote. No microphone or real customer data.'),
  h(Label,{kind:'status'},'Phase: '+appointment.phase),
  h(Action,{shortcut:'c',act:act('capture'),disabled:busy||!rep},'Capture fixture'),
  h(Action,{shortcut:'g',act:act('recordConsent',{granted:true}),disabled:busy||!rep},'Grant consent'),
  h(Action,{shortcut:'d',act:act('recordConsent',{granted:false}),disabled:busy||!rep},'Decline consent'),
  h(Action,{shortcut:'s',act:act('score'),disabled:busy||!rep},'Score appointment'),
  h(Action,{shortcut:'r',act:()=>void controller.run('appointment',{},rep?'manager':'rep'),disabled:busy},rep?'Switch to manager':'Switch to rep'),
  h(Label,{kind:'notice'},notice),
  appointment.score!==null&&h(Label,{kind:'evidence'},appointment.score+'/100 · '+appointment.rubric+' · evidence at '+appointment.evidenceSecond+'s. '+appointment.cue),
  h(Label,{kind:'eyebrow'},'02 / OFFLINE REPLICA TEST'),
  h(Action,{shortcut:'m',act:()=>{try{const result=runMerge();if(result?.then)void result.then(controller.notes,()=>controller.notes({error:'This browser could not save practice notes.'}));else controller.notes(result)}catch{controller.notes({error:'Could not merge practice notes.'})}}},'Merge offline notes'),
  notes&&h(Label,{kind:'evidence'},notes.error??(JSON.stringify(notes.left)===JSON.stringify(notes.right)?'Two replicas converged. '+(notes.restored?'Restored from this browser. ':'')+notes.left.map(([,n])=>n).join(' '):'Replicas disagree.'))
 );
}
const domTags={title:'h2',notice:'p',status:'p',evidence:'p',eyebrow:'p'};
export const domRenderers={
 Panel:({children})=>h('section',{className:'flow','aria-label':'Synthetic workflow'},children),
 Label:({kind='plain',children})=>h(domTags[kind]||'p',{className:kind,...(kind==='notice'?{role:'status'}:{})},children),
 Action:({act,disabled,children})=>h('button',{type:'button',onClick:act,disabled},children)
};
