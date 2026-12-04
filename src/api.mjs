import {buildSchema, graphql, GraphQLError} from 'graphql';
import {Fault} from './runtime.mjs';
import {compileContract,objectSchema} from './contract.mjs';
const output=(c,op)=> (op.result?c.operations[op.result]:op).output;
const gqlType=(s,nonNull=true)=>{
  const flags=Array.isArray(s.type)?s.type:[s.type];
  const t={string:'String',integer:'Int',boolean:'Boolean'}[flags.find(x=>x!=='null')];
  if(!t) throw new Error('Unsupported GraphQL type');
  return t+(nonNull&&!flags.includes('null')?'!':'');
};
const gqlFields = obj => Object.entries(obj).map(([name,s])=>name+': '+gqlType(s)).join('\n');
const toType = n => n[0].toUpperCase()+n.slice(1)+'Result';
const isName = n => /^[A-Za-z][A-Za-z0-9_]*$/.test(n);
export function generate(contract){
  contract=compileContract(contract).contract;
 const entries=Object.entries(contract.operations);
  for(const [n,o] of entries) if(!isName(n)||![...Object.keys(o.input),...Object.keys(output(contract,o))].every(isName)) throw new Error('Invalid identifier');
  const schema=entries.filter(([,o])=>o.output).map(([n,o])=>'type '+toType(n)+' {\n'+gqlFields(o.output)+'\n}').join('\n');
  const groups = [['Query','query'],['Mutation','command']].map(([t,k])=>{
    const fields=entries.filter(([,o])=>o.kind===k).map(([n,o])=>n+'('+Object.entries(o.input).map(([k,s])=>k+': '+gqlType(s)).join(', ')+'): '+toType(o.result||n)+'!');
    return fields.length?'type '+t+' {\n'+fields.join('\n')+'\n}':'';
  }).join('\n');
  const json = schema=>({content:{'application/json':{schema}}});
  const error = status=>({description:status,...json(objectSchema({error:{type:'string'},message:{type:'string'}}))});
  const openapi={openapi:'3.1.0',info:{title:contract.title,version:contract.contractVersion},servers:[{url:'http://127.0.0.1:4317'}],security:[{demoBearer:[]}],components:{securitySchemes:{demoBearer:{type:'http',scheme:'bearer',description:'Synthetic loopback demo token; not production authentication.'}}},paths:Object.fromEntries(entries.map(([n,o])=>['/api/'+n,{post:{operationId:n,description:o.description,'x-roles':o.roles,'x-agent':o.agent,requestBody:{required:true,...json(objectSchema(o.input))},responses:{200:{description:'Success',...json(objectSchema(output(contract,o)))},400:error('Invalid input'),401:error('Identity required'),403:error('Forbidden'),409:error('State conflict'),500:error('Internal error')}}}]))};
  const tools=entries.filter(([,o])=>o.agent===true).map(([name,o])=>({name,description:o.description,inputSchema:objectSchema(o.input),outputSchema:objectSchema(output(contract,o)),annotations:{readOnlyHint:o.kind==='query'}}));
  return {openapi,graphql:schema+'\n'+groups,mcp:{tools}};
}
export function createApi(contract,runtime,resolveIdentity){
  const artifacts=generate(contract), schema=buildSchema(artifacts.graphql);
  const response=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}});
  async function fetchHandler(request){
    try {
      const path=new URL(request.url).pathname;
      if(request.method==='GET' && path==='/openapi.json') return response(artifacts.openapi);
      if(request.method==='GET' && path==='/schema.graphql') return new Response(artifacts.graphql,{headers:{'content-type':'text/plain'}});
      if(request.method==='GET' && path==='/mcp-tools.json') return response(artifacts.mcp);
      if (request.method!=='POST' || !(path.startsWith('/api/')||path==='/graphql')) throw new Fault('NOT_FOUND','Unknown route.',404);
      const actor=await resolveIdentity(request);
      if(!actor) throw new Fault('UNAUTHENTICATED','Identity required.',401);
      let body;
      try {
        const reader=request.body?.getReader(); let bytes=0,parts=[];
        if (reader) for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.length;if(bytes>16384){await reader.cancel();throw new Fault('TOO_LARGE','Request exceeds 16 KiB.',413)}parts.push(r.value);}
        body=JSON.parse(await new Blob(parts).text());
      } catch(e){if(e instanceof Fault)throw e;throw new Fault('INVALID_JSON','JSON body required.',400)}
      if(path==='/graphql'){
        if(typeof body?.query!=='string') throw new Fault('INVALID_INPUT','GraphQL query required.',400);
        const rootValue=Object.fromEntries(Object.keys(contract.operations).map(name=>[name,input=>{
          try {return runtime.execute(name,input,actor,{surface:'graphql'})}
          catch(e){if(!(e instanceof Fault)) throw new Error('Internal error.');throw new GraphQLError(e.message,{extensions:{code:e.code}});}
        }]));
        return response(await graphql({schema,source:body.query,variableValues:body.variables,operationName:body.operationName,rootValue}));
      }
      return response(runtime.execute(path.slice(5),body,actor,{surface:'rest'}));
    }catch(e){
      return e instanceof Fault?response({error:e.code,message:e.message},e.status):response({error:'INTERNAL',message:'Internal error.'},500);
    }
  }
  function callTool(name,args,actor){
    try {
      if(!artifacts.mcp.tools.some(t=>t.name===name)) throw new Fault('NOT_FOUND','Unknown tool.',404);
      const result=runtime.execute(name,args,actor,{surface:'mcp'});
      return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
    } catch(e){return {isError:true,content:[{type:'text',text:e instanceof Fault?e.code:'INTERNAL'}]}}
  }
  return {fetch:fetchHandler,callTool,artifacts};
}
