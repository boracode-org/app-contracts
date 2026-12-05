import {fail,has,id} from './common.mjs';

// Runtime integration events that have a reviewed local compiler adapter.
// The contract decides action names, labels, requirements, roles and order.
export const adapters=Object.freeze({
  workspace_opened:'admit_workspace',contract_validated:'validate_pac',
  artifacts_generated:'generate_pac',build_verified:'verify_pac',build_inspected:'inspect_pac',
});
const toCommand=id=>id.replaceAll('_','-');
const compiled=(plan,api,mcp)=>{
  const operations=Object.create(null),visited=new Set();
  let cursor=plan.machine.initial;
  const pipeline=[];
  while(!plan.machine.terminal.includes(cursor)){
    const matches=plan.machine.edges.filter(x=>x[0]===cursor);
    if(matches.length!==1||visited.has(cursor))throw fail('STUDIO_WORKFLOW','Studio requires a single acyclic operation path.');
    visited.add(cursor);
    const [,action,to]=matches[0],a=plan.actions[action],binding=adapters[a.emit];
    const types=Object.entries(a.input);
    if(!id(action)||!has(adapters,a.emit)||types.length!==1||types[0][1].type!=='boolean')
      throw fail('STUDIO_BINDING','Studio operation requires a reviewed local adapter and one boolean evidence input.');
    const route=api.paths['/api/actions/'+action]?.post;
    const tool=mcp.tools.find(row=>row.name===action);
    if(route?.operationId!==action||!tool)throw fail('STUDIO_SURFACE','Compiler omitted a workflow operation.');
    operations[action]={id:action,command:toCommand(action),label:route.summary,from:cursor,to,
      roles:[...route['x-pac-roles']],adapter:binding,compilerProofField:types[0][0],prerequisites:[...pipeline]};
    pipeline.push(action);
    cursor=to;
  }
  if(pipeline.length!==Object.keys(plan.actions).length||pipeline.length!==Object.keys(adapters).length||
      new Set(pipeline.map(x=>operations[x].adapter)).size!==pipeline.length)
    throw fail('STUDIO_COVERAGE','Studio must cover each compiled action and adapter exactly once.');
  const expected=Object.values(adapters);
  if(pipeline.some((next,i)=>operations[next].adapter!==expected[i]))
    throw fail('STUDIO_ADAPTER_ORDER','Local compiler phases must remain admitted, validated, generated, verified, then inspected.');
  return {schema:'pac.studio-operations/v1',app:plan.machine.id,title:plan.title,pipeline,operations};
};
export function makeSurfaces(plan,api,mcp){
  const operations=compiled(plan,api,mcp);
  const actions=operations.pipeline;
  const request={
    $schema:'https://json-schema.org/draft/2020-12/schema',title:plan.title+' machine request',
    type:'object',additionalProperties:false,required:['action','project'],
    properties:{action:{enum:actions},project:{type:'string',maxLength:32,pattern:'^[a-z][a-z0-9_]{0,31}$'}},
    'x-pac-local-operations':actions.map(id=>{
      const o=operations.operations[id];
      return {action:id,roles:o.roles,description:o.label,prerequisites:o.prerequisites};
    }),
  };
  return {operations,request};
}
