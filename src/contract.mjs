import Ajv from 'ajv';
export const objectSchema=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
export const fieldName=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const forbidden=new Set(['constructor','prototype','toString','valueOf','hasOwnProperty']);
const validName=s=>typeof s==='string'&&fieldName.test(s)&&!forbidden.has(s);
const version=/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const must=(v,m)=>{if(!v)throw new Error('Invalid App Contract: '+m)};
const fields=(obj,allowNull)=>{
 must(record(obj)&&Object.keys(obj).length>0&&Object.keys(obj).length<=32,'expected 1–32 fields');
 for(const [name,s] of Object.entries(obj)){
  must(validName(name)&&record(s),'unsupported field '+name);
  const types=Array.isArray(s.type)?s.type:[s.type];
  must(types.length===1||(allowNull&&types.length===2&&types.includes('null')),'unsupported type union: '+name);
  must(types.filter(t=>t!=='null').length===1&&types.every(t=>['string','integer','boolean','null'].includes(t)),'unsupported wire type: '+name);
 }
};
export function compileContract(source){
 const c=structuredClone(source);
 must(record(c)&&c.formatVersion===1,'formatVersion must be 1');
 must(typeof c.id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(c.id),'bad id');
 must(typeof c.title==='string'&&c.title.length>0&&c.title.length<=100,'bad title');
 must(typeof c.contractVersion==='string'&&version.test(c.contractVersion),'revision must be semver');
 must(record(c.operations)&&Object.keys(c.operations).length<=64,'expected up to 64 operations');
 must(c.policy?.scope==='host','host scope policy required');
 const ajv=new Ajv({strict:true,allowUnionTypes:true,ownProperties:true});
 const operations=new Map(), graphqlNames=new Set();
 let queries=0;
 for(const [name,o] of Object.entries(c.operations)){
  must(validName(name)&&record(o),'invalid operation '+name);
  must(typeof o.description==='string'&&o.description.length>0&&o.description.length<=240,'missing description for '+name);
  must(['query','command'].includes(o.kind),'missing operation kind for '+name);
  if(o.kind==='query')queries++;
  must(typeof o.agent==='boolean'&&(!o.agent||o.kind==='query'),'agent access must be explicit and read-only');
  must(Array.isArray(o.roles)&&o.roles.length>0&&o.roles.every(validName)&&new Set(o.roles).size===o.roles.length,'bad roles for '+name);
  fields(o.input,false);
  if(o.kind==='command'){
   must(o.input.commandId?.type==='string'&&typeof o.input.commandId.pattern==='string','missing idempotency field for '+name);
  }
  must(Boolean(o.output)!==Boolean(o.result),'declare either output or result for '+name);
  if(o.output){
   fields(o.output,true);
   const type=name[0].toUpperCase()+name.slice(1);
   must(!graphqlNames.has(type),'GraphQL output type collision: '+name);
   graphqlNames.add(type);
  }
  must(!o.result||(validName(o.result)&&Object.hasOwn(c.operations,o.result)&&c.operations[o.result]?.output),'bad output reference for '+name);
  const inSchema=objectSchema(o.input), outSchema=objectSchema(o.output??c.operations[o.result].output);
  operations.set(name,{name,spec:o,inSchema,outSchema,validInput:ajv.compile(inSchema),validOutput:ajv.compile(outSchema)});
 }
 must(queries>0,'at least one query required');
 for(const scenario of c.scenarios??[]){
  must(validName(scenario.id)&&Array.isArray(scenario.steps)&&scenario.steps.length>0&&scenario.steps.length<=30,'invalid conformance scenario');
  for(const step of scenario.steps){
   must(operations.has(step.operation)&&validName(step.identity)&&record(step.input),'invalid scenario step');
   must(Boolean(step.expect)!==Boolean(step.error),'scenario step must declare expected values or error');
  }
 }
 return {contract:c,operations};
}
export function stable(value){
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 if(record(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
export function compatibility(previous,next){
 const a=compileContract(previous),b=compileContract(next),breaks=[];
 if(a.contract.id!==b.contract.id)breaks.push('contract id changed');
 for(const [name,x] of a.operations){
  const y=b.operations.get(name);
  if(!y){breaks.push(name+': removed');continue}
  if(x.spec.kind!==y.spec.kind)breaks.push(name+': operation kind changed');
  if(stable(x.inSchema)!==stable(y.inSchema))breaks.push(name+': input schema changed');
  if(stable(x.outSchema)!==stable(y.outSchema))breaks.push(name+': output schema changed');
  if(stable([...x.spec.roles].sort())!==stable([...y.spec.roles].sort())||x.spec.agent!==y.spec.agent)
   breaks.push(name+': access policy changed; explicit review required');
 }
 return breaks;
}
