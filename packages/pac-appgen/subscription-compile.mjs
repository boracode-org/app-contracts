import {createHash} from 'node:crypto';
import {object,shape} from '../pac-compiler/query-runtime.mjs';

export const SUBSCRIPTION_PROFILE='pac.subscription-profile/v1';
const SUBSCRIPTION_PLAN='pac.subscription-plan/v1';
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const sha=x=>createHash('sha256').update(x).digest('hex');
const need=(v,msg)=>{if(!v)throw Error('Invalid query subscription: '+msg);};
export function compileSubscriptions(sources,query) {
  if(!sources?.length)return null;
  need(query?.plan,'requires typed queries');
  const watches=new Map(), profiles=[], seen=new Set();
  for(const {source,path,sha256} of sources){
    need(shape(source,['schema','id','subscriptions'])&&source.schema===SUBSCRIPTION_PROFILE&&ident(source.id)&&
      !seen.has(source.id)&&object(source.subscriptions),path+' shape or duplicate profile');
    seen.add(source.id);profiles.push({id:source.id,path,sha256});
    for(const [name,spec] of Object.entries(source.subscriptions).sort(([a],[b])=>a<b?-1:a>b?1:0)){
      need(ident(name)&&!watches.has(name)&&watches.size<16,path+' subscription name or limit');
      need(shape(spec,['query','roles','maxPage','replayWindow'])&&Array.isArray(spec.roles)&&
        new Set(spec.roles).size===spec.roles.length&&spec.roles.length>0,path+' watch shape');
      const q=query.plan.queries.find(q=>q.name===spec.query);
      need(q&&!q.requireId&&spec.roles.every(r=>q.roles.includes(r)),path+' query or authorized roles');
      need(Number.isInteger(spec.maxPage)&&spec.maxPage>=1&&spec.maxPage<=q.maxPage&&
        Number.isInteger(spec.replayWindow)&&spec.replayWindow>=1&&spec.replayWindow<=4096,path+' snapshot/replay bounds');
      const entity=query.plan.entities[q.entity];
      const dependencies=[q.entity,...(q.visibleRelations??[]).map(i=>entity.relations[i].entity),
        ...q.select.filter(f=>f.relation!==null).map(f=>entity.relations[f.relation].entity)];
      watches.set(name,{name,query:q.name,roles:[...spec.roles].sort(),maxPage:spec.maxPage,
        replayWindow:spec.replayWindow,entities:[...new Set(dependencies)].sort((a,b)=>a-b)});
    }
  }
  need(watches.size,'empty subscriptions');
  const plan={schema:SUBSCRIPTION_PLAN,queryPlanSha256:query.manifest.sha256,subscriptions:[...watches.values()].sort((a,b)=>a.name<b.name?-1:1)};
  const bytes=JSON.stringify(plan,null,2)+'\n';
  return {plan,bytes,manifest:{schema:SUBSCRIPTION_PLAN,sha256:sha(bytes),queryPlanSha256:plan.queryPlanSha256},profiles};
}
export function mergeSubscriptionOpenAPI(source,compiled) {
  const api=JSON.parse(source);
  for(const watch of compiled.plan.subscriptions){
    const base=api.paths['/queries/'+watch.query].post;
    const queryRequest=base.requestBody.content['application/json'].schema;
    api.paths['/subscriptions/'+watch.name]={post:{
      operationId:'subscribe_'+watch.name,description:'Scoped typed query updates. Reconnect with the last opaque cursor.',
      security:[{queryToken:[]}],'x-pac-roles':watch.roles,'x-pac-query':watch.query,'x-pac-cursor':'opaque/scope-bound',
      requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['query'],additionalProperties:false,
        properties:{query:queryRequest,cursor:{type:'string',maxLength:512}}}}}},
      responses:{200:{description:'Typed projection snapshots via server-sent event stream',content:{'text/event-stream':{schema:{type:'string'}}}},
        400:{description:'Invalid cursor or query'},401:{description:'Authentication required'},403:{description:'Access denied'},503:{description:'Subscription unavailable'}}
    }};
  }
  return JSON.stringify(api,null,2)+'\n';
}
