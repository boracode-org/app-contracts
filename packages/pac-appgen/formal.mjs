const q=JSON.stringify
const set=xs=>'{'+xs.map(q).join(', ')+'}'
const vars=plan=>Object.keys(plan.fields).map(k=>'f_'+k)
function expression(x){
 if(!Array.isArray(x))return typeof x==='boolean'?(x?'TRUE':'FALSE'):String(x)
 const [op,a,b]=x
 if(op==='field')return 'f_'+a
 if(op==='arg')return 'arg_'+a
 const operators={eq:'=',gt:'>',gte:'>=',or:'\\/',add:'+',sub:'-'}
 return '('+expression(a)+' '+operators[op]+' '+expression(b)+')'
}
export function formalArtifacts(plan){
 const fields=vars(plan), all=['stage','used','rev',...fields]
 const init=['stage = '+q(plan.machine.initial),'used = {}','rev = 0',...Object.entries(plan.fields).map(([k,f])=>'f_'+k+' = '+expression(f.initial))]
 const mk=(x,space)=>x.map(line=>space+' /\\ '+line).join('\n')
 const ops=plan.machine.edges.map(([from,id,to],i)=>{
  const a=plan.actions[id]
  const domain=Object.entries(a.input).map(([k,f])=>'arg_'+k+' \\in '+(f.type==='boolean'?'BOOLEAN':f.min+'..'+f.max))
  const args=['k \\in 1..6','role \\in '+set(a.roles),...domain].join(', ')
  return 'Edge'+i+' ==\n  \\E '+args+' :\n'+mk([
   'stage = '+q(from),'rev < 8','<<role,k>> \\notin used',...a.checks.map(g=>expression(g.rule)),
   "stage' = "+q(to),"rev' = rev + 1","used' = used \\cup {<<role,k>>}",...Object.keys(plan.fields).map(k=>"f_"+k+"' = "+(Object.hasOwn(a.set,k)?expression(a.set[k]):'f_'+k))
  ],'   ')
 })
 return {
  'PacAppModel.tla':'---- MODULE PacAppModel ----\nEXTENDS Integers, FiniteSets\nVARIABLES '+all.join(', ')+'\nInit ==\n'+mk(init,'')+'\n'+ops.join('\n')+'\nNext ==\n'+ops.map((_,i)=>' \\/ Edge'+i).join('\n')+'\nSpec == Init /\\ [][Next]_<<'+all.join(', ')+'>>\nTypeOK == stage \\in '+set(plan.machine.states)+' /\\ Cardinality(used) = rev\nFieldBounds ==\n'+mk(Object.entries(plan.fields).map(([k,f])=>'f_'+k+' \\in '+(f.type==='boolean'?'BOOLEAN':f.min+'..'+f.max)),'')+'\n====\n',
  'PacAppModel.cfg':'SPECIFICATION Spec\nINVARIANT TypeOK\nINVARIANT FieldBounds\nCHECK_DEADLOCK FALSE\n'
 }
}
