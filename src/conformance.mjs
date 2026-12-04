import {stable} from './contract.mjs';
export async function verifyScenarios(contract,invoke){
 const results=[];
 for(const scenario of contract.scenarios??[]){
  for(const [index,step] of scenario.steps.entries()){
   let actual,error=null;
   try{actual=await invoke(step.operation,step.input,step.identity)}catch(e){error=e.code||'RUNNER_ERROR'}
   const passed=step.error?step.error===error:!error&&Object.entries(step.expect).every(([name,value])=>stable(actual?.[name])===stable(value));
   results.push({scenario:scenario.id,step:index+1,operation:step.operation,passed,error});
  }
 }
 return results;
}
export function graphqlInvoker(contract,transport,base='http://127.0.0.1:4317'){
 return async (name,input,role)=>{
  const op=contract.operations[name], result=op.output??contract.operations[op.result].output;
  const arg=Object.entries(input).map(([k,v])=>k+':'+JSON.stringify(v)).join(',');
  const request=new Request(base+'/graphql',{method:'POST',headers:{authorization:'Bearer demo-'+role,'content-type':'application/json'},body:JSON.stringify({query:(op.kind==='command'?'mutation':'query')+' { '+name+'('+arg+'){ '+Object.keys(result).join(' ')+' } }'})});
  const response=await transport(request);const data=await response.json();
  if(data.errors)throw Object.assign(new Error(data.errors[0].message),{code:data.errors[0].extensions?.code});
  if(!response.ok)throw Object.assign(new Error(data.message),{code:data.error});
  return data.data[name];
 };
}
