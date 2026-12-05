import {compile as machine} from '../pac-compiler/spec.mjs'
import {checkFieldWrite} from './ownership.mjs'
const id=/^[a-z][a-z0-9_]{0,31}$/
const upper=/^[A-Z][A-Z0-9_]{0,40}$/
const dict=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const own=(o,k)=>Object.hasOwn(o,k)
const keys=(v,s)=>dict(v)&&Object.keys(v).sort().join()===s.split(',').sort().join()
const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=240
const fail=m=>{throw Error(m)}
const check=(b,m)=>b||fail(m)
function entries(o,name){
 check(dict(o)&&Object.keys(o).length<=40,name)
 for(const [k] of Object.entries(o))check(id.test(k)&&!['constructor','prototype'].includes(k),'unsafe '+name+' key')
 return Object.entries(o)
}
const property=f=>({type:f.type,...(f.type==='integer'?{minimum:f.min,maximum:f.max}:{})})
export function valid(f,v){return f.type==='boolean'?typeof v==='boolean':f.type==='integer'&&Number.isSafeInteger(v)&&v>=f.min&&v<=f.max}
function constraint(f){
 check(dict(f)&&['integer','boolean'].includes(f.type),'invalid field type')
 if(f.type==='integer')check(Number.isSafeInteger(f.min)&&Number.isSafeInteger(f.max)&&f.min<=f.max,'invalid numeric bound')
}
function typeOf(x,scope,depth=0){
 check(depth<=8,'expression too deep')
 if(typeof x==='boolean')return 'boolean'
 if(Number.isSafeInteger(x))return 'integer'
 check(Array.isArray(x)&&typeof x[0]==='string','invalid expression')
 const [op,a,b]=x
 if(['field','arg'].includes(op)){check(x.length===2&&own(scope[op],a),'unknown expression path');return scope[op][a].type}
 check(x.length===3&&['add','sub','gte','gt','eq','or'].includes(op),'invalid operator')
 const l=typeOf(a,scope,depth+1),r=typeOf(b,scope,depth+1)
 check(l===r&&(op==='eq'||(op==='or'?l==='boolean':l==='integer')),'incompatible expression operands')
 return ['add','sub'].includes(op)?'integer':'boolean'
}
export function compileApp(source){
 check(keys(source,'schema,title,description,machine,roles,services,fields,actions')&&source.schema==='pac.app/v1','invalid app schema')
 check(label(source.title)&&label(source.description),'invalid title or description')
 const m=machine(source.machine)
 check(m.ok,JSON.stringify(m.diagnostics))
 for(const group of ['roles','services'])for(const [,v] of entries(source[group],group))check(label(v),'invalid group label')
 const services=new Map(Object.keys(source.services).sort().map((name,index)=>[name,index]))
 const fields=new Map()
 for(const [k,f] of entries(source.fields,'fields')){
  constraint(f);check(label(f.label)&&typeof f.owner==='string'&&services.has(f.owner)&&valid(f,f.initial),'invalid state field '+k)
  fields.set(k,{id:fields.size,owner:services.get(f.owner)})
 }
 const events=new Set(m.spec.edges.map(x=>x[1]))
 const emit=new Set()
 for(const [k,a] of entries(source.actions,'actions')){
  check(events.delete(k)&&keys(a,'label,service,roles,input,checks,set,emit')&&label(a.label)&&typeof a.service==='string'&&services.has(a.service),'invalid action '+k)
  check(Array.isArray(a.roles)&&a.roles.length>0&&a.roles.every(x=>own(source.roles,x)),'invalid action roles')
  check(id.test(a.emit)&&!emit.has(a.emit),'invalid integration event');emit.add(a.emit)
  for(const [,f] of entries(a.input,'input'))constraint(f)
  const scope={field:source.fields,arg:a.input}
  check(Array.isArray(a.checks)&&a.checks.length<=12,'invalid guards')
  for(const g of a.checks)check(keys(g,'rule,code')&&upper.test(g.code)&&typeOf(g.rule,scope)==='boolean','invalid invariant')
  for(const [field,x] of entries(a.set,'writes')){
   const target=fields.get(field)
   const decision=checkFieldWrite(services.get(a.service),target?.id??-1,target?.owner??-1)
   if(decision==='UNKNOWN_STATE_FIELD'||decision==='FIELD_WRITE_OWNER_MISMATCH')fail('cross-service state write: '+field)
   if(decision!==null)fail('PAC ownership pass integrity check failed')
   check(typeOf(x,scope)===source.fields[field].type,'invalid assignment type')
  }
 }
 check(events.size===0,'missing handler')
 const json=v=>JSON.stringify(v,null,2)+'\n'
 const command={type:'object',required:['key','revision','input'],additionalProperties:false,properties:{key:{type:'string',minLength:8,maxLength:100},revision:{type:'integer',minimum:0},input:{type:'object'}}}
 const paths={'/api/state':{get:{security:[{fixtureToken:[]}],responses:{200:{description:'Current normalized state and revision'}}}}}
 const tools=[{name:'read_app_state',description:'Read synthetic app state',inputSchema:{type:'object',properties:{},additionalProperties:false}}]
 for(const [k,a] of Object.entries(source.actions)){
  const schema={...command,properties:{...command.properties,input:{type:'object',properties:Object.fromEntries(Object.entries(a.input).map(([n,f])=>[n,property(f)])),required:Object.keys(a.input),additionalProperties:false}}}
  paths['/api/actions/'+k]={post:{operationId:k,summary:a.label,'x-pac-service':a.service,'x-pac-roles':a.roles,security:[{fixtureToken:[]}],requestBody:{required:true,content:{'application/json':{schema}}},responses:{200:{description:'Committed result or identical replay'},403:{description:'Denied role'},409:{description:'Conflict or failed precondition'}}}}
  tools.push({name:k,description:a.label,inputSchema:schema})
 }
 return {plan:{...structuredClone(source),machine:m.spec},artifacts:{...m.artifacts,'openapi.json':json({openapi:'3.1.0',info:{title:source.title,version:'0.1.0'},components:{securitySchemes:{fixtureToken:{type:'http',scheme:'bearer'}}},paths}),'mcp-tools.json':json({tools}),'events.json':json([...emit])}}
}
