import {engine} from './app-semantics/validator.generated.mjs';
const property=f=>({type:f.type,...(f.type==='integer'?{minimum:f.min,maximum:f.max}:{})});
export const valid=engine.valid;
export function compileApp(source){
 const {machine:m,emitted}=engine.validate(source)
 const json=v=>JSON.stringify(v,null,2)+'\n'
 const command={type:'object',required:['key','revision','input'],additionalProperties:false,properties:{key:{type:'string',minLength:8,maxLength:100},revision:{type:'integer',minimum:0},input:{type:'object'}}}
 const paths={'/api/state':{get:{security:[{fixtureToken:[]}],responses:{200:{description:'Current normalized state and revision'}}}}}
 const tools=[{name:'read_app_state',description:'Read synthetic app state',inputSchema:{type:'object',properties:{},additionalProperties:false}}]
 for(const [k,a] of Object.entries(source.actions)){
  const schema={...command,properties:{...command.properties,input:{type:'object',properties:Object.fromEntries(Object.entries(a.input).map(([n,f])=>[n,property(f)])),required:Object.keys(a.input),additionalProperties:false}}}
  paths['/api/actions/'+k]={post:{operationId:k,summary:a.label,'x-pac-service':a.service,'x-pac-roles':a.roles,security:[{fixtureToken:[]}],requestBody:{required:true,content:{'application/json':{schema}}},responses:{200:{description:'Committed result or identical replay'},403:{description:'Denied role'},409:{description:'Conflict or failed precondition'}}}}
  tools.push({name:k,description:a.label,inputSchema:schema})
 }
 return {plan:{...structuredClone(source),machine:m.spec},artifacts:{...m.artifacts,'openapi.json':json({openapi:'3.1.0',info:{title:source.title,version:'0.1.0'},components:{securitySchemes:{fixtureToken:{type:'http',scheme:'bearer'}}},paths}),'mcp-tools.json':json({tools}),'events.json':json(emitted)}}
}
