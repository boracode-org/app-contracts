import {createHash} from 'node:crypto';
import {shape,list} from '../pac-compiler/query-runtime.mjs';

export const MEDIA_PROFILE='pac.media-profile/v1';
export const MEDIA_PLAN='pac.media-plan/v1';
const id=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const check=(ok,what)=>{if(!ok)throw Error('Invalid media profile: '+what);};

export function compileMedia(leaves,query) {
  if(!leaves?.length)return null;
  check(query?.plan&&leaves.length<=8,'typed query and profile bounds');
  const profiles=[],admitted=[];
  for(const {source,path,sha256} of leaves){
    check(shape(source,['schema','id','catalog','roles','delivery'])&&source.schema===MEDIA_PROFILE&&
      id(source.id)&&!admitted.some(x=>x.id===source.id),path+' shape');
    check(shape(source.catalog,['query','id','asset'])&&id(source.catalog.id)&&id(source.catalog.asset),
      path+' catalog binding');
    const {catalog,roles,delivery}=source,q=query.plan.queries.find(v=>v.name===catalog.query);
    check(q&&list(roles,16)&&roles.length>0&&new Set(roles).size===roles.length&&roles.every(r=>q.roles.includes(r)),
      path+' query / role binding');
    const item=q.select.find(f=>f.alias===catalog.id),asset=q.select.find(f=>f.alias===catalog.asset);
    check(item?.relation===null&&item.index===query.plan.entities[q.entity].id&&item.field.type==='id'&&
      item.ops.includes('eq')&&asset?.relation===null&&asset.field.type==='id',
      path+' catalog ID equality and asset binding');
    check(shape(delivery,['portable','fallback','maxDurationMs','maxBytes'])&&delivery.portable==='webm_vp8_opus'&&
      ['disabled','webm_vp8_opus'].includes(delivery.fallback)&&
      Number.isSafeInteger(delivery.maxDurationMs)&&delivery.maxDurationMs>=1000&&delivery.maxDurationMs<=30000&&
      Number.isSafeInteger(delivery.maxBytes)&&delivery.maxBytes>=32768&&delivery.maxBytes<=8388608,
      path+' supported codec and limits');
    admitted.push({id:source.id,catalog:{...catalog},roles:[...roles].sort(),delivery:{...delivery}});
    profiles.push({id:source.id,path,sha256});
  }
  const plan={schema:MEDIA_PLAN,queryPlanSha256:query.manifest.sha256,profiles:admitted.sort((a,b)=>a.id.localeCompare(b.id))};
  const bytes=JSON.stringify(plan,null,2)+'\n';
  return {plan,bytes,profiles,manifest:{schema:MEDIA_PLAN,queryPlanSha256:plan.queryPlanSha256,sha256:hash(bytes)}};
}
export function mergeMediaOpenAPI(apiSource,media) {
  const api=JSON.parse(apiSource);
  const ident={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$'};
  const sid={type:'string',pattern:'^[a-f0-9]{32}$'};
  const integer={type:'integer',minimum:0};
  const checkCode=(status,description)=>[status,{description}];
  for(const p of media.plan.profiles){
    for(const [action,params,safe] of [
      ['resume',{id:ident},true],
      ['open',{id:ident,accept:{type:'string',const:p.delivery.portable}},false],
      ['progress',{session:sid,sequence:{...integer,minimum:1},positionMs:{...integer,maximum:p.delivery.maxDurationMs}},false],
      ['stop',{session:sid},false]
    ]){
      api.paths['/playback/'+p.id+'/'+action]={post:{operationId:'media_'+p.id+'_'+action,
        'x-pac-roles':p.roles,'x-pac-effect':safe?'read':'scoped playback session',security:[{queryToken:[]}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',additionalProperties:false,required:Object.keys(params),properties:params}}}},
        responses:Object.fromEntries([checkCode(200,'Scoped playback result'),checkCode(400,'Invalid request'),checkCode(401,'Authentication required'),
          checkCode(403,'Media inaccessible or unauthorized'),checkCode(409,'Outdated playback session or progress packet'),checkCode(503,'Unavailable')])}};
    }
  }
  api.components.securitySchemes.mediaCookie={type:'apiKey',in:'cookie',name:'pac_media'};
  api.paths['/playback/file/{session}']={get:{operationId:'media_stream',security:[{mediaCookie:[]}],
    parameters:[{name:'session',in:'path',required:true,schema:sid},{name:'Range',in:'header',required:false,schema:{type:'string'}}],
    responses:{200:{description:'Authorized WebM',content:{'video/webm':{schema:{type:'string',format:'binary'}}}},
      206:{description:'Authorized single range'},403:{description:'Session denied'},416:{description:'Range not satisfiable'}}}};
  return JSON.stringify(api,null,2)+'\n';
}
