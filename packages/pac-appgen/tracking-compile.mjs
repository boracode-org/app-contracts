import {shape,validValue} from '../pac-compiler/query-runtime.mjs';

export function compileTracking(source,command,projection,asked,entity,text,need,commands=[]) {
  need(command.defer&&shape(source,['state','states','history']),'tracking requires a deferred create');
  const projected=asked(projection,source.state);
  const stateField=entity.fields[command.defer.at];
  need(projected?.relation===null&&projected.index===command.defer.at&&stateField.type==='text',
    'tracking state must project the exact deferred field');
  const pending=command.defer.pending, outcomes=Object.values(command.defer.decisions);
  const values=[pending,...new Set([...outcomes,...commands.filter(c=>c.lifecycle?.decisionOf===command.name).map(c=>c.lifecycle.to)])];
  need(shape(source.states,values),'tracking must describe all pending and terminal states with no extras');
  for(const state of values){
    const u=source.states[state];
    need(validValue(stateField,state)&&shape(u,['label','copy','tone'])&&text(u.label,48)&&text(u.copy,180)&&
      (state===pending?u.tone==='pending':['positive','negative','neutral'].includes(u.tone)),
      'tracking copy or tone is invalid for a declared state');
  }
  const h=source.history, fields=['title','intro','refresh','empty','loading','error','fallback'];
  need(shape(h,['item','pageSize',...fields])&&
    fields.every(x=>text(h[x],x==='intro'?240:120))&&
    Number.isInteger(h.pageSize)&&h.pageSize>=1&&h.pageSize<=Math.min(12,projection.maxPage),
    'tracking history copy or page bound');
  need(h.item!==source.state&&['id','text'].includes(asked(projection,h.item)?.field.type),'tracking history item label must have a readable ID or title');
  return {state:source.state,states:Object.fromEntries(values.map(state=>[state,source.states[state]])),history:{...h}};
}
