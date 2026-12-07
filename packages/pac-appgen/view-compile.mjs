import {compileTracking} from './tracking-compile.mjs';
import {createHash} from 'node:crypto';
import {cmp,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';

export const VIEW_PROFILE='pac.view-profile/v1';
const VIEW_PLAN='pac.view-plan/v1';
const sha=x=>createHash('sha256').update(x).digest('hex');
const json=x=>JSON.stringify(x,null,2)+'\n';
const text=(x,max=180)=>typeof x==='string'&&x.isWellFormed()&&x.trim().length>0&&x.length<=max;
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const count=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const need=(b,path)=>{if(!b)throw Error('Invalid product view: '+path);};
const same=(a,b)=>a?.type===b?.type&&a?.currency===b?.currency;
const unique=xs=>new Set(xs).size===xs.length;
const labels=['brand','eyebrow','title','intro','collection','detail','detailEmpty','search','loading','empty','error','access','accessHint','continue','disconnect','footer'];

export async function compileView(leaves,designs,query,command,legacySurface,subscriptions,mediaCapability) {
  if(!leaves?.length){
    need(!designs?.length,'unused DESIGN.md import');
    return null;
  }
  need(leaves.length===1&&designs?.length===1,'exactly one view and DESIGN.md per app');
  need(!legacySurface&&query?.plan&&(command?.plan||mediaCapability?.plan),'requires typed queries and commands or media, cannot override legacy product shell');
  const [{source,path,sha256}]=leaves,[design]=designs;
  need(shape(source,['schema','id','design','roles','layout','labels','collection','focus'],['action','media','review','mode'])&&
    source.schema===VIEW_PROFILE&&ident(source.id),path+' shape');
  need(source.design===design.path,'unresolved DESIGN.md pin');
  const qpos=name=>query.plan.queries.find(value=>value.name===name);
  const allowed=q=>q&&source.roles.every(role=>q.roles.includes(role));
  function watch(spec,query,size){
    if(!own(spec,'subscription'))return {};
    const bound=subscriptions?.plan.subscriptions.find(s=>s.name===spec.subscription);
    need(bound&&bound.query===query.name&&size<=bound.maxPage&&source.roles.every(role=>bound.roles.includes(role)),
      'subscription must bind the exact typed query, view roles and page size');
    return {watch:'/subscriptions/'+bound.name};
  }
  need(list(source.roles,16)&&source.roles.length&&unique(source.roles)&&source.roles.every(ident),'roles');
  const layout=source.layout;
  need(count(layout?.breakpoint,560,1120)&&(
    shape(layout,['kind','columns','breakpoint'])&&layout.kind==='cards'&&count(layout.columns,2,4)||
    shape(layout,['kind','density','breakpoint'])&&layout.kind==='split'&&['comfortable','compact'].includes(layout.density)
  ),'layout');
  need(shape(source.labels,labels)&&Object.entries(source.labels).every(([k,v])=>text(v,k==='intro'?360:160)),'copy');
  need(shape(source.focus,['initial','afterSelect','afterApply'])&&['search','collection'].includes(source.focus.initial)&&
    ['detail','selection'].includes(source.focus.afterSelect)&&['detail','receipt'].includes(source.focus.afterApply),'focus');
  const collection=source.collection;
  need(shape(collection,['query','id','title','fields','detail','search','pageSize'],['media','subscription','navigation','predicates','recordLabel','detailList','detailRecord','detailLink']),'collection');
  if(own(collection,'recordLabel'))need(text(collection.recordLabel,32),'collection record label');
  const q=qpos(collection.query);
  need(allowed(q)&&count(collection.pageSize,1,q.maxPage),'collection query or page size');
  const asked=(query,alias)=>query.select.find(field=>field.alias===alias);
  const primary=(sourceQuery,alias)=> {
    const selected=asked(sourceQuery,alias);
    return selected&&selected.relation===null&&selected.index===query.plan.entities[sourceQuery.entity].id;
  };
  need(primary(q,collection.id),'collection record key is not the declared primary key');
  need(asked(q,collection.title)?.field.type==='text','collection title');
  const search=asked(q,collection.search);
  need(search?.ops.includes('prefix'),'search must be an allowlisted prefix filter');
  function fields(values,name,projection=q) {
    need(list(values,8)&&values.length>0,name);
    need(values.every(f=>shape(f,['alias','label','format'])&&text(f.label,64)),name+' fields');
    need(unique(values.map(f=>f.alias)),name+' duplicate field');
    return values.map(({alias,label,format})=>{
      const field=asked(projection,alias)?.field;
      need(field&&(
        format==='money'&&field.type==='money'||
        format==='number'&&field.type==='int'||
        format==='boolean'&&field.type==='bool'||
        ['text','badge'].includes(format)&&['text','id'].includes(field.type)
      ),name+'.'+alias+' representation');
      return {alias,label,format,...(field.currency?{currency:field.currency}:{})};
    });
  }
  const display=fields(collection.fields,'collection'), detail=fields(collection.detail,'detail');
  let detailLink;
  if(own(collection,'detailLink')){
    const d=collection.detailLink,key=asked(q,collection.id);
    need(source.mode==='read_only'&&key.field.type==='id'&&key.ops.includes('eq')&&
      shape(d,['open','back','missing'])&&Object.values(d).every(value=>text(value,88)),
      'detail link requires a read-only view with a filterable typed primary ID');
    detailLink={labels:d};
  }
  let detailList;
  if(own(collection,'detailList')){
    const d=collection.detailList;
    need(shape(d,['query','parent','id','fields','labels'])&&shape(d.labels,['heading','loading','empty','error','retry'])&&
      Object.values(d.labels).every(x=>text(x,88)),'typed detail-list shape');
    const child=qpos(d.query);
    const lines=command?.plan.commands.find(c=>c.collection?.lifecycle?.projection?.entity===q.entity)?.collection.lifecycle.projection.lines;
    const parent=child&&asked(child,d.parent);
    need(lines&&allowed(child)&&child.entity===lines.entity&&primary(child,d.id)&&parent?.relation===null&&
      parent.index===lines.parent&&parent.ops.includes('eq')&&child.maxPage>=lines.limit,'detail list must target scoped immutable children');
    detailList={route:'/queries/'+child.name,parent:d.parent,id:d.id,limit:lines.limit,labels:d.labels,fields:fields(d.fields,'detail list',child)};
  }
  let detailRecord;
  if(own(collection,'detailRecord')){
    const d=collection.detailRecord;
    need(shape(d,['query','id','fields','labels'])&&shape(d.labels,['heading','loading','empty','error','retry'])&&
      Object.values(d.labels).every(x=>text(x,88)),'typed detail-record shape');
    const child=qpos(d.query);
    const binding=command?.plan.commands.find(c=>c.collection?.lifecycle?.projection?.entity===q.entity)?.collection.lifecycle.projection.reviewedRecord;
    need(binding&&allowed(child)&&child.entity===binding.entity&&child.requireId===d.id&&primary(child,d.id),
      'detail record must read an exact scoped immutable snapshot');
    detailRecord={route:'/queries/'+child.name,parent:d.id,id:d.id,limit:1,labels:d.labels,fields:fields(d.fields,'detail record',child)};
  }
  let predicates;
  if(own(collection,'predicates')){
    const xs=collection.predicates;
    need(list(xs,4)&&xs.length>0&&xs.every(p=>{
      if(!shape(p,['field','op','value'])||p.field===collection.search||(detailLink&&p.field===collection.id))return false;
      const f=asked(q,p.field);
      return f?.ops.includes(p.op)&&validValue(f.field,p.value);
    })&&unique(xs.map(x=>x.field+':'+x.op)),'collection predicates require distinct typed query filters');
    predicates=xs;
  }
  let navigation;
  if(own(collection,'navigation')){
    const n=collection.navigation;
    const keys=['heading','all','sort','error','retry'];
    need(shape(n,['query','id','title','match','pageSize','labels','sorts'],['additionalFacets'])&&
      shape(n.labels,keys)&&keys.every(k=>text(n.labels[k],80)),'collection navigation shape');
    const base=query.plan.entities[q.entity];
    const compileFacet=(f,labels)=>{
      const section=qpos(f.query), match=asked(q,f.match);
      need(allowed(section)&&primary(section,f.id)&&asked(section,f.title)?.field.type==='text'&&
        count(f.pageSize,1,Math.min(section.maxPage,24)),'navigation requires an authorized typed section query');
      const relation=base.relations.findIndex(rel=>rel.entity===section.entity&&rel.using===match?.index);
      need(match?.relation===null&&match.field.type==='id'&&match.ops.includes('eq')&&
        q.visibleRelations?.includes(relation),'navigation requires a visible section relation and typed equality filter');
      return {route:'/queries/'+section.name,id:f.id,title:f.title,match:f.match,size:f.pageSize,labels};
    };
    const primaryFacet=compileFacet(n,n.labels);
    let extra;
    if(own(n,'additionalFacets')){
      const facetLabels=['heading','all'];
      need(list(n.additionalFacets,3)&&n.additionalFacets.length>0&&n.additionalFacets.every(f=>
        shape(f,['query','id','title','match','pageSize','labels'])&&shape(f.labels,facetLabels)&&
        facetLabels.every(k=>text(f.labels[k],80))),'additional facet shape');
      extra=n.additionalFacets.map(f=>compileFacet(f,f.labels));
      const facets=[primaryFacet,...extra];
      need(unique(facets.map(f=>f.match))&&unique(facets.map(f=>f.labels.heading)),'facets require distinct bindings and labels');
    }
    need(list(n.sorts,6)&&n.sorts.length>0&&n.sorts.every(s=>shape(s,['label','field','direction'])&&
      text(s.label,60)&&asked(q,s.field)?.sort&&['asc','desc'].includes(s.direction))&&
      unique(n.sorts.map(s=>s.label))&&unique(n.sorts.map(s=>s.field+':'+s.direction)),
      'navigation sort must use distinct allowed fields and directions');
    navigation={...primaryFacet,sorts:n.sorts,...(extra?{additionalFacets:extra}:{})};
  }
  let media;
  if(own(collection,'media')){
    const entry=collection.media;
    need(shape(entry,['field','assets'])&&asked(q,entry.field)?.field.type==='id'&&
      entry.assets&&Object.getPrototypeOf(entry.assets)===Object.prototype,'media binding');
    const assets=Object.entries(entry.assets).sort(([a],[b])=>cmp(a,b));
    need(assets.length>0&&assets.length<=24,'media asset count');
    for(const [id,paths] of assets){
      need(validValue({type:'id'},id)&&list(paths,12)&&paths.length>0&&paths.every(path=>
        typeof path==='string'&&path.length<=512&&/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 .,+-]+$/.test(path)&&
        (path.match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)/g)??[]).every(n=>Math.abs(Number(n))<=2000)),
        'unsafe drawing asset '+id);
    }
    media={field:entry.field,assets:Object.fromEntries(assets)};
  }

  const action=source.action;
  let actionPlan, mediaPlan;
  if(own(source,'media')){
    const allowedLabels=['heading','play','resume','restart','save','stop','seeking','loading','error','ready','direct','transcode','saved','initial'];
    const spec=source.media;
    need(shape(spec,['profile','labels'],['trackLabels'])&&shape(spec.labels,allowedLabels)&&allowedLabels.every(k=>text(spec.labels[k],100)),
      'media labels / profile');
    const profile=mediaCapability?.plan.profiles.find(x=>x.id===spec.profile);
    need(profile&&profile.catalog.query===q.name&&profile.catalog.id===collection.id&&source.roles.every(role=>profile.roles.includes(role)),
      'media view must use the exact typed query and admitted roles');
    const trackLabels=spec.trackLabels;
    need(profile.tracks?shape(trackLabels,['audio','captions','off'])&&Object.values(trackLabels).every(x=>text(x,64)):
      !own(spec,'trackLabels'),'track controls require authored labels and a compiled track profile');
    mediaPlan={route:'/playback/'+profile.id,accept:profile.delivery.portable,labels:spec.labels,...(trackLabels?{trackLabels}:{})};
  }
  if(own(source,'action')){
  need(command?.plan,'requires compiled commands for an action view');
  need(shape(action,['command','label','heading','copy','success','empty','records','input'],['availability','unavailable','followup'])&&
    ['label','heading','copy','success','empty'].every(key=>text(action[key])),'command controls');
  const act=command.plan.commands.find(x=>x.name===action.command);
  need(act&&source.roles.every(role=>act.roles.includes(role)),'requires an authorized atomic command or scoped single-record command');
  const single=!act.atomic&&!act.creation;
  const records=single?[{alias:'record',entity:act.entity}]:act.records;
  need(shape(action.records,records.map(x=>x.alias))&&shape(action.input,act.input.map(x=>x.name)),'command binding coverage');
  let selectionCount=0;
  const bindings=records.map(rec=>{
    const binding=action.records[rec.alias],p='action.records.'+rec.alias;
    if(shape(binding,['selection'])&&binding.selection===true) {
      need(q.entity===rec.entity,p+' selected record entity mismatch');
      selectionCount++;
      return {alias:rec.alias,mode:'selection',query:q,id:collection.id};
    }
    need(shape(binding,['query','id','match','label','title'] )&&shape(binding.match,['field','selection'])&&text(binding.label,64),p);
    const related=qpos(binding.query), left=related&&asked(related,binding.match.field), right=asked(q,binding.match.selection);
    need(allowed(related)&&related.entity===rec.entity&&primary(related,binding.id)&&
      left?.ops.includes('eq')&&right&&same(left.field,right.field)&&['id','text'].includes(asked(related,binding.title)?.field.type),p+' scoped query binding');
    return {alias:rec.alias,mode:'related',query:related,id:binding.id,match:binding.match,
      label:binding.label,title:binding.title};
  });
  need(selectionCount===1&&(single||act.creation||bindings.some(rec=>rec.mode==='related')),'one selected record and any required scoped related picker');
  let followup;
  if(act.creation){
    const spec=action.followup;
    need(shape(spec,['query','id','title','label','fields'],['tracking','subscription'])&&text(spec.label,72),'create result readback is required');
    const follow=qpos(spec.query);
    need(allowed(follow)&&follow.entity===act.create.entity&&primary(follow,spec.id)&&
      asked(follow,spec.id).ops.includes('eq')&&['id','text'].includes(asked(follow,spec.title)?.field.type),
      'create result readback requires scoped primary ID equality');
    const tracking=own(spec,'tracking')?compileTracking(spec.tracking,act,follow,asked,query.plan.entities[follow.entity],text,need,command.plan.commands):null;
    followup={route:'/queries/'+follow.name,id:spec.id,title:spec.title,label:spec.label,
      fields:fields(spec.fields,'create result fields',follow),...watch(spec,follow,tracking?.history.pageSize??1),...(tracking?{tracking}:{})};
  }else need(!own(action,'followup'),'create result readback is only available for creation');
  const availability=own(action,'availability')?[...action.availability]:[];
  const lifecycle=act.lifecycle??act.collectionTransition;
  if(lifecycle){
    const fieldIndex=query.plan.entities[q.entity].fields.findIndex(f=>f.name===lifecycle.field);
    const field=q.select.find(f=>f.relation===null&&f.index===fieldIndex);
    need(field&&text(action.unavailable),'lifecycle availability requires state projection and feedback');
    availability.push({record:'record',field:field.alias,equals:lifecycle.from});
  }
  need(list(availability,6)&&(availability.length>0?text(action.unavailable):!own(action,'unavailable')),'availability feedback');
  for(const capability of availability){
    need(shape(capability,['record','field','equals']),'availability shape');
    const selected=bindings.find(x=>x.alias===capability.record);
    const sourceField=selected&&asked(selected.query,capability.field);
    need(sourceField&&validValue(sourceField.field,capability.equals),'availability requires readable typed values');
  }
  const controls=act.input.map(field=>{
    const spec=action.input[field.name], p='action.input.'+field.name;
    if(shape(spec,['record','field'])){
      const bound=bindings.find(rec=>rec.alias===spec.record);
      const selected=bound&&asked(bound.query,spec.field);
      need(selected&&same(field,selected.field),p+' typed source mismatch');
      return {name:field.name,mode:'binding',record:spec.record,field:spec.field};
    }
    if(shape(spec,['value'])){
      need(validValue(field,spec.value),p+' literal not in typed range');
      return {name:field.name,mode:'literal',value:spec.value};
    }
    need(['text','int'].includes(field.type)&&shape(spec,['label','placeholder'],['initial'])&&
      text(spec.label,64)&&text(spec.placeholder,80)&&(!own(spec,'initial')||validValue(field,spec.initial)),p+' unsupported form control');
    return {name:field.name,mode:field.type,label:spec.label,placeholder:spec.placeholder,
      ...(field.type==='text'?{maxLength:field.maxLength}:{min:field.min,max:field.max}),
      ...(own(spec,'initial')?{initial:spec.initial}:{})};
  });
  actionPlan={label:action.label,heading:action.heading,copy:action.copy,success:action.success,empty:action.empty,
      route:'/commands/'+act.name,...(single?{single:true}:{}),...(followup?{followup}:{}),availability,...(availability.length?{unavailable:action.unavailable}:{}),records:bindings.map(({query,...rest})=>({...rest,
        ...(rest.mode==='related'?{route:'/queries/'+query.name,limit:query.maxPage}:{})})),controls};
  }
  let reviewPlan;
  if(own(source,'review')){
    const r=source.review, keys=['heading','copy','open','confirm','retry','empty','saved','pending','total','receipt'];
    need(shape(r,['command','labels','fields','input'],['cancel','receiptLink','reviewedRecord'])&&shape(r.labels,keys)&&keys.every(k=>text(r.labels[k])), 'collection review labels');
    const cmd=command?.plan.commands.find(c=>c.name===r.command);
    need(cmd?.collection&&cmd.entity===q.entity&&source.roles.every(role=>cmd.roles.includes(role)),'collection review must target the same entity and authorized roles');
    need(shape(r.input,cmd.input.map(x=>x.name))&&cmd.input.every(x=>validValue(x,r.input[x.name])),'collection review input requires exact typed fixture values');
    const e=query.plan.entities[cmd.entity];
    need(cmd.project.includes(e.id)&&list(r.fields,12)&&r.fields.length&&r.fields.every(x=>shape(x,['field','label'])&&text(x.label,64))&&unique(r.fields.map(x=>x.field)),'collection review projected fields');
    const fields=r.fields.map(x=>{
      const at=e.fields.findIndex(f=>f.name===x.field);
      need(cmd.project.includes(at),'collection review field not in snapshot');
      const f=e.fields[at],format=f.type==='money'?'money':f.type==='int'?'number':f.type==='bool'?'boolean':'text';
      return {alias:x.field,label:x.label,format,...(f.currency?{currency:f.currency}:{})};
    });
    const binding=cmd.collection.lifecycle?.projection?.reviewedRecord;
    let reviewedRecord;
    if(binding){
      const spec=r.reviewedRecord;
      need(shape(spec,['label','fields'])&&text(spec.label,64)&&list(spec.fields,8)&&
        spec.fields.length===binding.fields.length&&unique(spec.fields.map(x=>x.field))&&spec.fields.every(x=>
          shape(x,['field','label'])&&text(x.label,64)&&binding.fields.some(f=>f.name===x.field)),
        'collection review must render every bound record field');
      reviewedRecord={label:spec.label,reference:binding.reference,fields:spec.fields.map(x=>({alias:x.field,label:x.label,format:'text'}))};
    } else need(!own(r,'reviewedRecord'),'reviewed record view has no binding');
    let cancel;
    if(own(r,'cancel')){
      const labels=['button','cancelled','unavailable','uncertain'];
      const step=cmd.collection.lifecycle?.cancel;
      need(step&&source.roles.every(role=>step.roles.includes(role))&&shape(r.cancel,labels)&&labels.every(k=>text(r.cancel[k])), 'invalid authorized collection cancellation');
      cancel={decision:step.name,labels:r.cancel};
    }
    let receiptLink;
    if(own(r,'receiptLink')){
      const link=r.receiptLink;
      need(cmd.collection.lifecycle?.projection&&shape(link,['view','label'])&&ident(link.view)&&text(link.label,64),'invalid order history link');
      receiptLink={view:link.view,label:link.label,href:'/views/'+link.view,entity:cmd.collection.lifecycle.projection.entity,roles:source.roles};
    }
    reviewPlan={route:'/commands/'+cmd.name,labels:r.labels,fields,id:e.fields[e.id].name,input:r.input,...(reviewedRecord?{reviewedRecord}:{}),
      ...(cmd.collection.total?{currency:cmd.collection.total.currency}:{}),...(cancel?{cancel}:{}),...(receiptLink?{receiptLink}:{})};
  }
  need(own(source,'mode')?(source.mode==='read_only'&&!actionPlan&&!mediaPlan&&!reviewPlan):!!(actionPlan||mediaPlan||reviewPlan),'must render a command/media panel or explicitly be read-only');
  const {compileDesign}=await import('../pac-compiler/design-contract.mjs');
  const {dtcg,...theme}=compileDesign(design.source);
  const plan={
    schema:VIEW_PLAN,id:source.id,labels:source.labels,layout,focus:source.focus,
    collection:{route:'/queries/'+q.name,id:collection.id,title:collection.title,search:collection.search,
      ...(collection.recordLabel?{recordLabel:collection.recordLabel}:{}),...(detailList?{detailList}:{}),...(detailRecord?{detailRecord}:{}),...(detailLink?{detailLink}:{}),
      size:collection.pageSize,searchLength:Math.min(128,search.field.maxLength),fields:display,detail,...watch(collection,q,collection.pageSize),...(media?{media}:{}),...(navigation?{navigation}:{}),...(predicates?{predicates}:{})},
    ...(actionPlan?{action:actionPlan}:{}),...(mediaPlan?{media:mediaPlan}:{}),...(reviewPlan?{review:reviewPlan}:{})
  };
  const bytes=json(plan),style=themeCss(theme,layout);
  return {plan,theme,files:{'pac.view.json':bytes,'pac.view-theme.css':style,'pac.view-tokens.json':json(dtcg)},
    provenance:{id:source.id,path,sha256,design:{path:design.path,sha256:design.sha256}},manifest:{schema:VIEW_PLAN,sha256:sha(bytes),themeSha256:sha(style),
      queryPlanSha256:query.manifest.sha256,commandPlanSha256:command?.manifest.sha256??null,mediaPlanSha256:mediaPlan?mediaCapability.manifest.sha256:null}};
}

function themeCss(theme,layout) {
  const panel=theme.roles.panel,primary=theme.roles['button-primary'];
  const clamp=Math.max(8,theme.spacingPx);
  return [
    ':root{--surface:'+panel.background+';--ink:'+panel.color+';--accent:'+primary.background+';--on-accent:'+primary.color+
      ';--space:'+clamp+'px;--radius:'+theme.radiusPx+'px;--columns:'+(layout.columns??2)+'}',
    '@media(max-width:'+layout.breakpoint+'px){.content.layout-split,.content.layout-cards.has-selection{grid-template-columns:minmax(0,1fr)}.collection-grid,.has-selection .collection-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.detail{position:static!important}}',
    '@media(max-width:480px){.collection-grid,.has-selection .collection-grid{grid-template-columns:minmax(0,1fr)}}',''
  ].join('\n');
}
