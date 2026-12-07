import {collectionLifecycleArtifacts} from './collection-lifecycle-formal.mjs';
import {compileCollectionCommand,sameCollectionAuthority} from './collection-command-compile.mjs';
import {createHash} from 'node:crypto';
import {compileAtomicCommand,sameAtomicAuthority} from './atomic-command-compile.mjs';
import {compileCreateCommand,sameCreateAuthority} from './create-command-compile.mjs';
import {deferredFormalArtifacts} from './deferred-formal.mjs';
import {subscriptionFormalArtifacts} from './subscription-formal.mjs';
import {atomicFormalArtifacts} from './atomic-command-formal.mjs';
import {fieldPlan} from '../pac-compiler/query-profile.mjs';
import {cmp,object,shape,own,list,validValue} from '../pac-compiler/query-runtime.mjs';
export const COMMAND_PROFILE='pac.command-profile/v1';
export const COMMAND_PLAN='pac.command-plan/v1';
const ident=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x)&&!['constructor','prototype'].includes(x);
const sorted=o=>Object.keys(o).sort(cmp);
const unique=xs=>new Set(xs).size===xs.length;
const registry=(o,max)=>object(o)&&Object.keys(o).length<=max&&Object.keys(o).every(ident);
const sha=x=>createHash('sha256').update(x).digest('hex');
const json=x=>JSON.stringify(x,null,2)+'\n';
const need=(x,path)=>{if(!x) throw Error('Invalid entity command: '+path);};
const sameType=(a,b)=>a.type===b.type&&a.currency===b.currency;
const numeric=f=>['int','money'].includes(f.type);
const failCodes=new Set(['COMMAND_DENIED','COMMAND_INPUT','COMMAND_KEY_REUSED','COMMAND_STALE','COMMAND_CONSTRAINT','COMMAND_UNAVAILABLE']);

export function composeCommandProfiles(leaves,query,app,release) {
  if(!leaves?.length) {
    if(release.commandEffects!==undefined) throw Error('Stale entity command release policy');
    return null;
  }
  if(!query) throw Error('Entity commands require a pinned typed query profile');
  const commands=new Map(), ids=new Set(), profiles=[];
  for(const {source,path,sha256} of leaves) {
    need(shape(source,['schema','id','commands'])&&source.schema===COMMAND_PROFILE&&ident(source.id)&&
      registry(source.commands,32)&&Object.keys(source.commands).length>0,path);
    need(!ids.has(source.id),path+' duplicate command profile '+source.id);
    ids.add(source.id);profiles.push({id:source.id,path,sha256});
    for(const name of sorted(source.commands)) {
      const where=path+':'+name;
      const cmd=source.commands[name];
      need(!commands.has(name),where+' duplicate command');
      if(object(cmd)&&own(cmd,'collection')){
        commands.set(name,compileCollectionCommand(name,cmd,query.plan,app,where));
        continue;
      }
      if(object(cmd)&&own(cmd,'create')){
        commands.set(name,compileCreateCommand(name,cmd,query.plan,app,where));
        continue;
      }
      if(object(cmd)&&(own(cmd,'records')||own(cmd,'bindings'))){
        commands.set(name,compileAtomicCommand(name,cmd,query.plan,app,where));
        continue;
      }
      need(shape(cmd,['entity','roles','scope','input','before','after','set','returns'],['lifecycle','collectionTransition']),where+' shape');
      const index=query.plan.entities.findIndex(e=>e.name===cmd.entity);
      const entity=query.plan.entities[index];
      need(!!entity,where+' unknown entity');
      const slot=f=>entity.fields.findIndex(x=>x.name===f);
      need(list(cmd.roles,16)&&cmd.roles.length>0&&unique(cmd.roles)&&
        cmd.roles.every(r=>own(app.roles,r)&&own(entity.access,r)),where+' unauthorized role');
      const roles=[...cmd.roles].sort(cmp);
      const readable=i=>i>=0&&roles.every(role=>entity.access[role].read.includes(i));
      need(readable(entity.id),where+' primary key not readable');
      const kind=cmd.scope?.kind;
      need(kind==='tenant'&&shape(cmd.scope,['kind'])||
        kind==='owner'&&shape(cmd.scope,['kind','field']),where+' scope');
      const owner=kind==='owner'?slot(cmd.scope.field):null;
      if(kind==='owner') need(entity.fields[owner]?.type==='id'&&owner!==entity.tenant&&owner!==entity.id,where+' owner field');
      const protectedFields=new Set([entity.id,entity.tenant,owner,...entity.relations.map(r=>r.using),
        ...Object.values(entity.access).flatMap(a=>a.where.map(p=>p.index))]);
      need(registry(cmd.input,16),where+' typed input');
      const input=sorted(cmd.input).map(key=>fieldPlan(key,cmd.input[key],where+'.input.'+key));
      const inputSlot=key=>input.findIndex(f=>f.name===key);
      function operand(rhs,field,p) {
        if(shape(rhs,['arg'])) {
          const arg=inputSlot(rhs.arg);
          need(arg>=0&&sameType(input[arg],field),p+' incompatible argument');
          return {arg};
        }
        need(shape(rhs,['value'])&&validValue(field,rhs.value),p+' invalid literal');
        return {value:rhs.value};
      }
      function guards(phase) {
        need(list(cmd[phase],10),where+' '+phase+' guards');
        return cmd[phase].map((guard,i)=>{
          const p=where+'.'+phase+'.'+i;
          need(shape(guard,['field','op','rhs','code']),p+' shape');
          const at=slot(guard.field);
          need(readable(at),p+' guard field not readable');
          need(guard.op==='eq'||guard.op==='ne'||numeric(entity.fields[at])&&['lt','lte','gt','gte'].includes(guard.op),p+' unsupported operator');
          need(typeof guard.code==='string'&&/^RULE_[A-Z0-9_]{1,30}$/.test(guard.code)&&!failCodes.has(guard.code),p+' invalid failure code');
          return {at,op:guard.op,rhs:operand(guard.rhs,entity.fields[at],p),code:guard.code};
        });
      }
      need(registry(cmd.set,12)&&(Object.keys(cmd.set).length>0||own(cmd,'lifecycle')||own(cmd,'collectionTransition')),where+' assignments');
      const set=sorted(cmd.set).map(field=>{
        const pos=slot(field), assignment=cmd.set[field], p=where+'.set.'+field;
        need(readable(pos)&&!protectedFields.has(pos),p+' not writable');
        need(shape(assignment,['op','rhs'])&&
          (assignment.op==='assign'||numeric(entity.fields[pos])&&['add','sub'].includes(assignment.op)),p+' unsupported assignment');
        return {at:pos,op:assignment.op,rhs:operand(assignment.rhs,entity.fields[pos],p)};
      });
      need(list(cmd.returns,16)&&unique(cmd.returns)&&cmd.returns.every(f=>readable(slot(f))),where+' unreadable output');
      const scope={kind,...(owner===null?{}:{field:entity.fields[owner].name})};
      commands.set(name,{name,entity:index,roles,owner,input,set,before:guards('before'),after:guards('after'),
        project:cmd.returns.map(slot).sort((a,b)=>a-b),authority:{entity:entity.name,roles,scope,data:'synthetic'},
        ...(own(cmd,'lifecycle')?{lifecycle:cmd.lifecycle}:{}),...(own(cmd,'collectionTransition')?{collectionTransition:cmd.collectionTransition}:{})});
    }
  }
  need(commands.size<=64,'command limit');
  const ownership=new Map();
  const participants=command=>command.atomic||command.creation?command.records:[command];
  for(const command of commands.values()) for(const record of [...participants(command),...(command.creation?[command.create]:[])]) if(record.owner!==null) {
    if(!ownership.has(record.entity))ownership.set(record.entity,new Set());
    ownership.get(record.entity).add(record.owner);
  }
  for(const command of commands.values()) for(const record of participants(command))
    need(record.set.every(entry=>!ownership.get(record.entity)?.has(entry.at)),command.name+' shared owner field not writable');
  for(const command of commands.values())if(command.collection?.lifecycle){
    const {stock,available}=command.collection.lifecycle;
    need(!ownership.get(stock)?.has(available),command.name+' cannot reserve against a shared owner field');
  }
  const deferred=new Map();
  for(const command of commands.values())if(command.defer){
    const entity=command.create.entity;
    need(!deferred.has(entity),command.name+' only one lifecycle per typed entity is supported');
    deferred.set(entity,command.defer.at);
  }
  const projections=new Map(), protectedLines=new Set();
  for(const command of commands.values()){
    const p=command.collection?.lifecycle?.projection;
    if(!p)continue;
    need(!deferred.has(p.entity)&&!projections.has(p.entity),command.name+' conflicting projection writer');
    projections.set(p.entity,command);
    for(const child of [p.lines,p.reviewedRecord].filter(Boolean)){
      need(!protectedLines.has(child.entity)&&!deferred.has(child.entity),command.name+' duplicate immutable projection authority');
      protectedLines.add(child.entity);
    }
  }
  for(const index of protectedLines)need(!projections.has(index),'order-lines cannot also be a lifecycle root');
  const usedProjection=new Set();
  for(const command of commands.values()){
    const link=command.collectionTransition;
    if(link===undefined){
      need([...participants(command),...(command.creation?[command.create]:[])].every(r=>!projections.has(r.entity)&&!protectedLines.has(r.entity)),
        command.name+' only the bound lifecycle may write a collection projection');
      continue;
    }
    const source=projections.get(command.entity), p=source?.collection.lifecycle.projection;
    need(!command.lifecycle&&shape(link,['of','action'])&&p&&source.name===link.of&&p.final.name===link.action&&
      !usedProjection.has(p.entity)&&command.owner===p.assigned&&command.roles.every(r=>p.final.roles.includes(r))&&
      command.input.length===0&&command.before.length===0&&command.after.length===0&&command.set.length===0&&
      command.project.includes(p.status),command.name+' invalid scoped collection finalization');
    usedProjection.add(p.entity);
    command.before=[{at:p.status,op:'eq',rhs:{value:p.final.from},code:'RULE_TRANSITION_STATE'}];
    command.set=[{at:p.status,op:'assign',rhs:{value:p.final.to}}];
    command.authority.collectionTransition=link;
    command.collectionTransition={...link,field:query.plan.entities[p.entity].fields[p.status].name,event:p.final.event,from:p.final.from,to:p.final.to};
  }
  for(const [entity,source] of projections)need(usedProjection.has(entity),source.name+' projection lacks controlled finalization');
  const boundTransitions=new Set();
  for(const cmd of commands.values())if(cmd.lifecycle!==undefined){
    const link=cmd.lifecycle;
    need(shape(link,['decisionOf','decision','action'])&&ident(link.decisionOf)&&ident(link.decision)&&ident(link.action),
      cmd.name+' lifecycle binding');
    const start=commands.get(link.decisionOf), definition=start?.defer;
    const edges=app.machine.edges.filter(edge=>edge[1]===link.action);
    const action=app.actions[link.action], decision=definition?.decisions[link.decision];
    const entity=query.plan.entities[cmd.entity], field=entity.fields[definition?.at];
    need(start?.create.entity===cmd.entity&&typeof decision==='string'&&decision!==definition.pending&&
      definition.reverse?.decision!==link.decision&&edges.length===1&&decision===edges[0][0]&&own(app.actions,link.action)&&
      !boundTransitions.has(cmd.entity+':'+link.action)&&cmd.roles.every(r=>action.roles.includes(r))&&
      Object.keys(action.input).length===0&&action.checks.length===0&&Object.keys(action.set).length===0&&
      cmd.input.length===0&&cmd.set.length===0&&cmd.before.length===0&&cmd.after.length===0&&
      field?.type==='text'&&validValue(field,edges[0][2])&&edges[0][2]!==decision&&
      cmd.roles.every(role=>entity.access[role].read.includes(definition.at)&&entity.access[role].where.length>0&&
        entity.access[role].where.some(guard=>guard.actor===true)&&!definition.roles.includes(role))&&
      cmd.project.includes(definition.at),cmd.name+' lifecycle must bind one post-decision action and independent scoped staff');
    const [eventSource,,eventTarget]=edges[0];
    boundTransitions.add(cmd.entity+':'+link.action);
    cmd.lifecycle={...link,field:field.name,from:decision,to:eventTarget,eventSource};
    cmd.before=[{at:definition.at,op:'eq',rhs:{value:decision},code:'RULE_TRANSITION_STATE'}];
    cmd.set=[{at:definition.at,op:'assign',rhs:{value:eventTarget}}];
    cmd.authority.lifecycle=link;
  }
  for(const command of commands.values()){
    if(command.creation&&deferred.has(command.create.entity))
      need(command.defer,command.name+' all creates for a lifecycle entity must enqueue the same decision');
    for(const record of participants(command))
      need(record.set.every(entry=>deferred.get(record.entity)!==entry.at||command.lifecycle?.field===query.plan.entities[record.entity].fields[entry.at].name),command.name+' lifecycle state only writable by decision or approved transition');
  }
  const rules=release.commandEffects;
  if(!object(rules)||Object.keys(rules).length!==commands.size) throw Error('Incomplete entity command release policy');
  for(const [name,cmd] of commands){
    const r=rules[name], want=cmd.authority;
    if(cmd.collection){
      if(!own(rules,name)||!sameCollectionAuthority(r,want))throw Error('Collection command release authority mismatch: '+name);
      continue;
    }
    if(cmd.creation){
      if(!own(rules,name)||!sameCreateAuthority(r,want))throw Error('Create entity command release authority mismatch: '+name);
      continue;
    }
    if(cmd.collectionTransition){
      if(!own(rules,name)||!sameCollectionAuthority(r,want))throw Error('Collection transition release authority mismatch: '+name);
      continue;
    }
    if(cmd.atomic) {
      if(!own(rules,name)||!sameAtomicAuthority(r,want))throw Error('Atomic entity command release authority mismatch: '+name);
      continue;
    }
    if(!own(rules,name)||!shape(r,['entity','roles','scope','data',...(cmd.lifecycle?['lifecycle']:[])])||
      cmd.lifecycle&&(!shape(r.lifecycle,Object.keys(want.lifecycle))||
        Object.keys(want.lifecycle).some(key=>r.lifecycle[key]!==want.lifecycle[key]))||
      r.entity!==want.entity||r.data!=='synthetic'||!Array.isArray(r.roles)||!unique(r.roles)||
      JSON.stringify([...r.roles].sort(cmp))!==JSON.stringify(want.roles)||
      !shape(r.scope,Object.keys(want.scope))||Object.keys(want.scope).some(key=>r.scope[key]!==want.scope[key]))
      throw Error('Entity command release authority mismatch: '+name);
  }
  const plan={schema:COMMAND_PLAN,id:app.machine.id,readPlanSha256:query.manifest.sha256,
    commands:[...commands.values()].sort((a,b)=>cmp(a.name,b.name))};
  const bytes=json(plan);
  return {plan,profiles:profiles.sort((a,b)=>cmp(a.id,b.id)),manifest:{
    schema:COMMAND_PLAN,sha256:sha(bytes),readPlanSha256:query.manifest.sha256,
    commands:plan.commands.map(c=>c.name)
  },artifacts:{'command-plan.json':bytes,...atomicFormalArtifacts(plan),...deferredFormalArtifacts(plan),...subscriptionFormalArtifacts(plan),...collectionLifecycleArtifacts(plan)}};
}

const obj=(properties)=>({type:'object',required:Object.keys(properties),additionalProperties:false,properties});
const idSchema={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$'};
const rev={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
const payload=schema=>({content:{'application/json':{schema}}});
const fieldSchema=f=>f.type==='text'?{type:'string',maxLength:f.maxLength}:f.type==='id'?idSchema:
  f.type==='bool'?{type:'boolean'}:{type:'integer',minimum:f.min,maximum:f.max,...(f.currency?{'x-pac-currency-minor-units':f.currency}:{})};
export function mergeCommandOpenAPI(apiJSON,compiled,readPlan) {
  const api=JSON.parse(apiJSON);
  api.components.securitySchemes.queryToken.description='Host-bound principal; separately scoped read and command grants';
  const seen=new Set(Object.values(api.paths).flatMap(path=>Object.values(path).map(method=>method.operationId).filter(Boolean)));
  for(const cmd of compiled.plan.commands) {
    const path='/commands/'+cmd.name, revisionPath=path+'/revision', revisionId=cmd.name+'_revision';
    for(const [candidate,operation] of [[path,cmd.name],[revisionPath,revisionId]]) {
      if(own(api.paths,candidate)||seen.has(operation))throw Error('Entity command API collision: '+operation);
      seen.add(operation);
    }
    const properties=Object.fromEntries(cmd.input.map(f=>[f.name,fieldSchema(f)]));
    if(cmd.collection){
      const payment=cmd.collection.lifecycle?.payment;
      if(payment)properties[payment.input]={...properties[payment.input],enum:Object.keys(payment.fixtures).sort(cmp)};
      const snapshot={type:'string',pattern:'^[a-f0-9]{64}$'};
      const row=obj(Object.fromEntries(cmd.project.map(i=>readPlan.entities[cmd.entity].fields[i]).map(f=>[f.name,fieldSchema(f)])));
      const review={ok:{const:true},snapshot,items:{type:'array',maxItems:cmd.collection.limit,items:row},
        ...(cmd.collection.total?{total:{type:'integer',minimum:0},currency:{const:cmd.collection.total.currency}}:{})};
      const failures={400:{description:'Invalid command input'},401:{description:'Missing principal'},403:{description:'Not authorized'},409:{description:'Snapshot stale or key reused'},422:{description:'Collection empty or above bound'},503:{description:'Authority unavailable'}};
      const shared={security:[{queryToken:[]}],'x-pac-roles':cmd.roles,'x-pac-collection':cmd.authority.collection};
      const record=cmd.collection.lifecycle?.projection?.reviewedRecord;
      const revisionInput=record?{[record.reference]:properties[record.reference]}:{};
      const preview=record?{...review,reviewedRecord:obj(Object.fromEntries(record.fields.map(f=>[
        f.name,fieldSchema(readPlan.entities[record.source].fields[f.from])
      ])))}:review;
      api.paths[revisionPath]={post:{operationId:revisionId,...shared,requestBody:{required:true,...payload(obj(revisionInput))},responses:{200:{description:'Read-only authoritative review',...payload(obj(preview))},...failures}}};
      api.paths[path]={post:{operationId:cmd.name,...shared,requestBody:{required:true,...payload(obj({snapshot,key:{type:'string',pattern:'^[A-Za-z0-9_-]{8,64}$'},input:obj(properties)}))},responses:{202:{description:'Snapshot and effect committed, or exact retained receipt',...payload(obj({...review,id:idSchema,effect:obj({id:idSchema,type:{const:cmd.collection.effect.type},dueAt:{type:'integer',minimum:0}})}))},...failures}}};
      const l=cmd.collection.lifecycle;
      if(l){
        const roleSet=(...steps)=>[...new Set(steps.flatMap(x=>x.roles))].sort(cmp);
        const protect=(roles)=>({security:[{queryToken:[]}],'x-pac-roles':roles});
        for(const kind of ['pending','resolve']){
          const operation=cmd.name+'_'+kind;
          if(own(api.paths,path+'/'+kind)||seen.has(operation))throw Error('Collection lifecycle API collision: '+operation);
          seen.add(operation);
        }
        const inputs=[l.cancel,l.expire,l.accept,...(l.payment?[l.payment.yes]:[])], results=[...inputs,l.reject,...(l.payment?[l.payment.no]:[])];
        api.paths[path+'/pending']={post:{operationId:cmd.name+'_pending',...protect(roleSet(l.expire,l.accept,...(l.payment?[l.payment.yes]:[]))),
          requestBody:{required:true,...payload(obj({limit:{type:'integer',minimum:1,maximum:25}}))},
          responses:{200:{description:'Due authority-scoped work only',...payload(obj({ok:{const:true},items:{type:'array',maxItems:25,items:obj({id:idSchema})}}))},...failures}}};
        api.paths[path+'/resolve']={post:{operationId:cmd.name+'_resolve',...protect(roleSet(...inputs)),
          'x-pac-decision-roles':Object.fromEntries(inputs.map(x=>[x.name,x.roles])),
          requestBody:{required:true,...payload(obj({id:idSchema,decision:{enum:inputs.map(x=>x.name)}}))},
          responses:{200:{description:'Applied transition or scoped exact replay',...payload(obj({ok:{const:true},id:idSchema,decision:{enum:results.map(x=>x.name)},state:{enum:[...new Set(results.map(x=>x.to))]},event:{enum:[...new Set(results.map(x=>x.event))]}}))},...failures}}};
      }
      continue;
    }
    if(cmd.atomic||cmd.creation){
      const keyed=spec=>obj(Object.fromEntries(cmd.records.map(record=>[record.alias,obj(spec(record))])));
      const metadata={id:idSchema,revision:rev};
      const rowSchema=record=>{
        const selected=record.project.map(i=>readPlan.entities[record.entity].fields[i]);
        return {...metadata,record:obj(Object.fromEntries(selected.map(f=>[f.name,fieldSchema(f)])))};
      };
      const responseShape=withRecord=>obj({ok:{const:true},records:obj({
        ...keyed(record=>withRecord?rowSchema(record):metadata).properties,
        ...(withRecord&&cmd.creation?{created:obj(rowSchema(cmd.create))}:{})
      }),...(withRecord&&cmd.defer?{job:obj({id:idSchema,status:{const:'pending'}})}:{})});
      const protection={security:[{queryToken:[]}],'x-pac-roles':cmd.roles,
        'x-pac-atomic-records':cmd.authority.records,...(cmd.creation?{'x-pac-create':cmd.authority.create}:{})};
      const failures={
        400:{description:'Invalid command input'},401:{description:'No authenticated host principal'},
        403:{description:'Command or participant unavailable to principal'},409:{description:'Stale revision, binding mismatch or reused key'},
        413:{description:'Body exceeds limit'},415:{description:'JSON required'},503:{description:'Host or store unavailable'}
      };
      api.paths[path]={post:{operationId:cmd.name,...protection,
        requestBody:{required:true,...payload(obj({records:keyed(()=>metadata),
          key:{type:'string',pattern:'^[A-Za-z0-9_-]{8,64}$'},input:obj(properties)}))},
        responses:{[cmd.defer?202:200]:{description:cmd.defer?'Created and queued, or exact prior acceptance':cmd.creation?'Created or exact prior committed result':'Atomically applied or exact prior result',...payload(responseShape(true))},
          422:{description:'Typed guard or constraint failed'},...failures}
      }};
      api.paths[revisionPath]={post:{operationId:revisionId,...protection,
        requestBody:{required:true,...payload(obj({records:keyed(()=>({id:idSchema}))}))},
        responses:{200:{description:'Current authorized revisions after binding validation; no mutation',...payload(responseShape(false))},...failures}
      }};
      if(cmd.defer) {
        const granted={security:[{queryToken:[]}],'x-pac-roles':cmd.defer.roles};
        const operation=kind=>cmd.name+'_'+kind;
        for(const kind of ['pending','resolve']){
          if(own(api.paths,path+'/'+kind)||seen.has(operation(kind)))throw Error('Deferred API collision: '+operation(kind));
          seen.add(operation(kind));
        }
        api.paths[path+'/pending']={post:{operationId:operation('pending'),...granted,
          requestBody:{required:true,...payload(obj({limit:{type:'integer',minimum:1,maximum:25}}))},
          responses:{200:{description:'Authorized pending work only',...payload(obj({ok:{const:true},items:{type:'array',maxItems:25,
            items:obj({id:idSchema,target:idSchema})}}))},...failures}
        }};
        api.paths[path+'/resolve']={post:{operationId:operation('resolve'),...granted,
          requestBody:{required:true,...payload(obj({id:idSchema,decision:{type:'string',enum:Object.keys(cmd.defer.decisions)}}))},
          responses:{200:{description:'Applied decision or exact replay',...payload(obj({ok:{const:true},id:idSchema,
            target:idSchema,revision:rev,decision:{type:'string',enum:Object.keys(cmd.defer.decisions)},state:{enum:Object.values(cmd.defer.decisions),type:'string'}}))},
            ...failures}
        }};
      }
      continue;
    }
    const record=Object.fromEntries(cmd.project.map(i=>readPlan.entities[cmd.entity].fields[i]).map(f=>[f.name,fieldSchema(f)]));
    const metadata={ok:{const:true},id:idSchema,revision:rev};
    const protectedSurface={security:[{queryToken:[]}],'x-pac-roles':cmd.roles,'x-pac-scope':cmd.authority.scope};
    const failures={
      400:{description:'Invalid command input'},401:{description:'No authenticated host principal'},
      403:{description:'Command or record unavailable to principal'},413:{description:'Body exceeds limit'},
      415:{description:'JSON required'},503:{description:'Host or store unavailable'}
    };
    api.paths[path]={post:{operationId:cmd.name,...protectedSurface,
      requestBody:{required:true,...payload(obj({id:idSchema,revision:rev,key:{type:'string',pattern:'^[A-Za-z0-9_-]{8,64}$'},input:obj(properties)}))},
      responses:{
        200:{description:'Applied or exact prior result',...payload(obj({...metadata,record:obj(record)}))},
        409:{description:'Stale revision or reused key'},422:{description:'Typed guard or constraint failed'},...failures
      }
    }};
    api.paths[revisionPath]={post:{operationId:revisionId,...protectedSurface,
      requestBody:{required:true,...payload(obj({id:idSchema}))},
      responses:{200:{description:'Current authorized record version, no mutation',...payload(obj(metadata))},...failures}
    }};
  }
  return json(api);
}
