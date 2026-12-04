import {compileQueryProfile} from './query-profile.mjs';
const json = value => JSON.stringify(value,null,2) + '\n';
const object = (properties,required) => ({type:'object',additionalProperties:false,properties,required});
function fieldSchema(field) {
  switch (field.type) {
    case 'id': return {type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$'};
    case 'text': return {type:'string',maxLength:field.maxLength};
    case 'bool': return {type:'boolean'};
    case 'int': return {type:'integer',minimum:field.min,maximum:field.max};
    case 'money': return {type:'integer',minimum:field.min,maximum:field.max,'x-pac-currency-minor-units':field.currency};
    default: throw Error('Unsupported query artifact field');
  }
}
function querySchemas(query) {
  const filters = query.select.flatMap(ref => ref.ops.map(op => object({
    field:{const:ref.alias},op:{const:op},
    value:{...fieldSchema(ref.field),...(op==='prefix'?{minLength:1}:{})}
  },['field','op','value'])));
  const sort = query.select.filter(ref=>ref.sort).map(ref=>ref.alias);
  const integer = (minimum,maximum) => ({type:'integer',minimum,maximum});
  const input = object({
    offset:integer(0,10_000),limit:integer(1,query.maxPage),
    filters:{type:'array',maxItems:filters.length?12:0,items:filters.length?{oneOf:filters}:false},
    sort:{type:'array',maxItems:sort.length?6:0,items:sort.length?object({
      field:{enum:sort},direction:{enum:['asc','desc']}
    },['field','direction']):false},
  },[]);
  const fields = Object.fromEntries(query.select.map(ref=>{
    const value=fieldSchema(ref.field);
    return [ref.alias,ref.relation === null ? value : {anyOf:[value,{type:'null'}]}];
  }));
  const output = object({
    ok:{const:true},items:{type:'array',maxItems:query.maxPage,items:object(fields,Object.keys(fields))},
    count:integer(0,10_000),offset:integer(0,10_000),limit:integer(1,query.maxPage),
    nextOffset:{type:['integer','null'],minimum:1,maximum:10_000},
  },['ok','items','count','offset','limit','nextOffset']);
  return {input,output};
}
export function compileQueryArtifacts(source) {
  const plan = compileQueryProfile(source);
  const paths = Object.fromEntries(plan.queries.map(query=>{
    const {input,output}=querySchemas(query);
    const descriptions = {
      400:'Invalid query input',401:'No authenticated principal',403:'Query not visible to principal',
      413:'Request body exceeds read profile limit',415:'JSON request body required',503:'Host authentication unavailable'
    };
    const failures = Object.fromEntries(Object.entries(descriptions).map(([status,description])=>[status,{
      description,content:{'application/json':{schema:object({ok:{const:false},code:{type:'string'}},['ok','code'])}}
    }]));
    return ['/queries/'+query.name,{post:{
      operationId:query.name,'x-pac-host-auth-required':true,'x-pac-roles':query.roles,
      description:'Read from the principal’s authorized view; the host must authenticate the principal. No mutations.',
      requestBody:{required:true,content:{'application/json':{schema:input}}},
      responses:{200:{description:'Authorized result page',content:{'application/json':{schema:output}}},...failures}
    }}];
  }));
  return {plan,artifacts:{
    'query-plan.json':json(plan),
    'query-openapi.json':json({openapi:'3.1.0',info:{title:plan.id+' query profile',version:'1.0.0'},paths})
  }};
}
