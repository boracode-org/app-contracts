import {enforce,rootInput,locate,readPinned} from './io.mjs';
const dict=x=>x&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const shape=(x,keys)=>dict(x)&&Object.keys(x).sort().join()===keys.split(',').sort().join();
const id=/^[a-z][a-z0-9_]{0,31}$/;
const names=(a,max=16)=>Array.isArray(a)&&a.length<=max&&new Set(a).size===a.length&&a.every(k=>typeof k==='string'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(k)&&!['constructor','prototype'].includes(k));
function checked(p){
 const schema=x=>typeof x==='string'&&/^pac\.[a-z-]+\/v[1-9][0-9]*$/.test(x);
 const string=x=>typeof x==='string'&&x.length>0&&x.length<=140;
 const cap=(x,n)=>Number.isSafeInteger(x)&&x>0&&x<=n;
 const {root,fragment,machine,admission,merge,output,diagnostics}=p??{};
 enforce(shape(p,'schema,root,fragment,machine,admission,merge,output,diagnostics')&&p.schema==='pac.compose-compiler/v1'&&
  shape(root,'plain,composed,keys,metadata')&&[root.plain,root.composed,fragment,machine].every(schema)&&names(root.keys)&&names(root.metadata)&&
  shape(admission,'maxDepth,maxImports,designFile,maxDesignBytes,profiles')&&cap(admission.maxDepth,12)&&cap(admission.maxImports,48)&&
  admission.designFile==='DESIGN.md'&&cap(admission.maxDesignBytes,16384)&&dict(admission.profiles)&&
  Object.keys(admission.profiles).every(schema)&&names(Object.values(admission.profiles),8)&&
  shape(merge,'orderedMaps,orderedAppend,singletons,specialNamesDenied')&&[merge.orderedMaps,merge.orderedAppend,merge.singletons].every(x=>names(x,8))&&
  Array.isArray(merge.specialNamesDenied)&&merge.specialNamesDenied.every(string)&&
  shape(output,'appMetadata,machineMetadata,machineTail,extras')&&Object.values(output).every(x=>names(x))&&
  shape(diagnostics,'entry,metadata,budget,cycle,conflict,designSize,fragment,nested,type,duplicate,singleton,singletonSuffix')&&
  Object.values(diagnostics).every(string),'invalid composition compiler contract');
 return p;
}
export function createComposer(policy){
 const {root,fragment,machine,admission,merge,output,diagnostics:d}=checked(policy);
 const fragmentKeys=new Set(['schema','imports',...merge.orderedMaps,...merge.orderedAppend,...merge.singletons]);
 return async sourcePath=>{
  const input=await rootInput(sourcePath),source=JSON.parse(input.bytes);
  if(source.schema===root.plain)return {app:source,provenance:{rootSha256:input.sha256,imports:[]}};
  enforce(dict(source)&&source.schema===root.composed&&Array.isArray(source.imports)&&dict(source.app)&&Object.keys(source).every(k=>root.keys.includes(k)),d.entry);
  const metadata=source.app;
  enforce(Object.keys(metadata).sort().join()===[...root.metadata].sort().join(),d.metadata);
  const data=Object.fromEntries([...merge.orderedMaps.map(k=>[k,{}]),...merge.orderedAppend.map(k=>[k,[]]),...output.extras.map(k=>[k,undefined])]);
  for(const k of [...Object.values(admission.profiles),'designs'])data[k]=[];
  const seen=new Map(), active=new Set([input.canonical]), provenance=[];
  function fold(doc,path){
   for(const k of merge.orderedMaps)if(doc[k]!==undefined){
    enforce(dict(doc[k]),d.type+k+' in '+path);
    for(const [key,value] of Object.entries(doc[k])){
     enforce(id.test(key)&&!merge.specialNamesDenied.includes(key)&&!own(data[k],key),d.duplicate+k+'.'+key);
     data[k][key]=value;
    }
   }
   for(const k of merge.orderedAppend)if(doc[k]!==undefined){enforce(Array.isArray(doc[k]),d.type+k);data[k].push(...doc[k]);}
   for(const k of merge.singletons)if(doc[k]!==undefined){
    enforce(data[k]===undefined&&dict(doc[k]),d.singleton+k+d.singletonSuffix);
    data[k]=doc[k];
   }
  }
  async function visit(pin,base,depth){
   enforce(depth<=admission.maxDepth&&provenance.length<admission.maxImports,d.budget);
   const item=await locate(pin,base,input.base);
   const path=item.name,sha256=item.sha256;
   enforce(!active.has(item.actual),d.cycle+path);
   if(seen.has(item.actual)){enforce(seen.get(item.actual)===sha256,d.conflict+path);return;}
   const bytes=await readPinned(item);
   if(path===admission.designFile||path.endsWith('/'+admission.designFile)){
    enforce(bytes.length<=admission.maxDesignBytes,d.designSize+path);
    data.designs.push({source:new TextDecoder('utf-8',{fatal:true}).decode(bytes),path,sha256});
   }else{
    const doc=JSON.parse(bytes);
    const profile=dict(doc)&&typeof doc.schema==='string'&&own(admission.profiles,doc.schema)?admission.profiles[doc.schema]:null;
    if(profile)data[profile].push({source:doc,path,sha256});
    else{
     enforce(dict(doc)&&doc.schema===fragment&&Object.keys(doc).every(k=>fragmentKeys.has(k)),d.fragment+path);
     active.add(item.actual);
     if(doc.imports!==undefined){enforce(Array.isArray(doc.imports),d.nested);for(const next of doc.imports)await visit(next,item.base,depth+1);}
     fold(doc,path);
     active.delete(item.actual);
    }
   }
   seen.set(item.actual,sha256);provenance.push({path,sha256});
  }
  for(const pin of source.imports)await visit(pin,input.base,1);
  const pick=(keys,values)=>Object.fromEntries(keys.map(k=>[k,values[k]]));
  const state={schema:machine,...pick(output.machineMetadata,metadata),states:data.states,
    ...pick(output.machineTail,{...data,terminal:metadata.terminal})};
  const app={schema:root.plain,...pick(output.appMetadata,metadata),machine:state,...pick(merge.orderedMaps,data)};
  return {app,...pick(output.extras,data),provenance:{rootSha256:input.sha256,imports:provenance}};
 };
}
