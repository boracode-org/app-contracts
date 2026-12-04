import {createHash} from 'node:crypto';
import {compileQueryArtifacts} from '../pac-compiler/query-artifacts.mjs';
import {compileQueryProfile, QUERY_PROFILE} from '../pac-compiler/query-profile.mjs';

const own=(value,key)=>Object.hasOwn(value,key);
const lex=(a,b)=>a<b?-1:a>b?1:0;
const json=value=>JSON.stringify(value,null,2)+'\n';
const sha256=value=>createHash('sha256').update(value).digest('hex');

export function composeQueryProfiles(leaves,app) {
  if (!leaves?.length) return null;
  const merged={
    schema:QUERY_PROFILE,
    id:app.machine.id,
    roles:[],
    entities:Object.create(null),
    queries:Object.create(null)
  };
  const profiles=[];
  const ids=new Set(), roles=new Set();
  for (const {source,path,sha256} of leaves) {
    try { compileQueryProfile(source); }
    catch (error) { throw Error('Invalid query profile '+path+': '+error.message,{cause:error}); }
    if (ids.has(source.id)) throw Error('Duplicate query profile '+source.id);
    ids.add(source.id);
    profiles.push({id:source.id,path,sha256});
    for (const role of source.roles) {
      if (!own(app.roles,role)) throw Error('Query role not declared in app: '+role+' ('+path+')');
      roles.add(role);
    }
    for (const key of ['entities','queries']) {
      for (const name of Object.keys(source[key]).sort(lex)) {
        if (own(merged[key],name)) throw Error('Duplicate imported '+key+'.'+name);
        merged[key][name]=source[key][name];
      }
    }
  }
  merged.roles=[...roles].sort(lex);
  profiles.sort((a,b)=>lex(a.id,b.id));
  const {plan,artifacts}=compileQueryArtifacts(merged);
  return {
    plan,artifacts,profiles,
    manifest:{
      schema:plan.schema,
      sha256:sha256(artifacts['query-plan.json']),
      entities:plan.entities.map(entity=>entity.name),
      queries:plan.queries.map(query=>query.name)
    }
  };
}

export function mergeQueryOpenAPI(appJSON,queryJSON) {
  const app=JSON.parse(appJSON), read=JSON.parse(queryJSON);
  const operationIds=new Set(Object.values(app.paths).flatMap(path=>
    Object.values(path).map(method=>method.operationId).filter(Boolean)));
  app.components??={};
  app.components.securitySchemes??={};
  if(own(app.components.securitySchemes,'queryToken')) throw Error('Query API security scheme collision');
  app.components.securitySchemes.queryToken={type:'http',scheme:'bearer',description:'Separate host-bound read principal'};
  for (const [path,methods] of Object.entries(read.paths)) {
    if (own(app.paths,path)) throw Error('Query API route collision: '+path);
    for (const op of Object.values(methods)) {
      if (operationIds.has(op.operationId)) throw Error('Query API operation collision: '+op.operationId);
      operationIds.add(op.operationId);
      op.security=[{queryToken:[]}];
      op.responses['503'].description='Query store or host authentication unavailable';
    }
    app.paths[path]=methods;
  }
  return json(app);
}
