import {readFile,lstat,realpath} from 'node:fs/promises'
import {resolve,relative,dirname,sep} from 'node:path'
import {createHash} from 'node:crypto'
import {QUERY_PROFILE} from '../pac-compiler/query-profile.mjs'
import {COMMAND_PROFILE} from './command-compile.mjs'
import {MEDIA_PROFILE} from './media-compile.mjs'
import {SUBSCRIPTION_PROFILE} from './subscription-compile.mjs'
import {VIEW_PROFILE} from './view-compile.mjs'
const digest=b=>createHash('sha256').update(b).digest('hex')
const pathOK=/^(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_.-]+\.json|DESIGN\.md)$/
const shaOK=/^[0-9a-f]{64}$/
const dict=x=>x&&typeof x==='object'&&!Array.isArray(x)
const id=/^[a-z][a-z0-9_]{0,31}$/
const maps=['roles','services','fields','actions']
function insist(b,msg){if(!b)throw Error(msg)}
export async function compose(path){
 const file=resolve(path),root=await realpath(dirname(file))
 const bytes=await readFile(file)
 insist(bytes.length<=131072,'oversize root contract')
 const source=JSON.parse(bytes)
 if(source.schema==='pac.app/v1')return {app:source,provenance:{rootSha256:digest(bytes),imports:[]}}
 insist(dict(source)&&source.schema==='pac.compose/v1'&&Array.isArray(source.imports)&&dict(source.app)&&
  Object.keys(source).every(k=>['schema','app','imports'].includes(k)),'invalid composite entry')
 const cfg=source.app
 insist(Object.keys(cfg).sort().join()===['description','id','initial','terminal','title'].join(),'invalid app metadata')
 const parts={roles:{},services:{},fields:{},actions:{},states:[],edges:[]}
 let product,agent,operations,fixtures
 const seen=new Map(),active=new Set([await realpath(file)]),rows=[],queryProfiles=[],commandProfiles=[],viewProfiles=[],subscriptionProfiles=[],mediaProfiles=[],designs=[]
 function merge(o,name){
  for(const k of maps)if(o[k]!==undefined){
   insist(dict(o[k]),'invalid '+k+' in '+name)
   for(const [n,v] of Object.entries(o[k])){
    insist(id.test(n)&&!['constructor','prototype'].includes(n)&&!Object.hasOwn(parts[k],n),'duplicate or invalid '+k+'.'+n)
    parts[k][n]=v
   }
  }
  for(const k of ['states','edges'])if(o[k]!==undefined){insist(Array.isArray(o[k]),'invalid '+k);parts[k].push(...o[k])}
  if(o.product!==undefined){insist(!product&&dict(o.product),'duplicate product contract');product=o.product}
  if(o.fixtures!==undefined){insist(!fixtures&&dict(o.fixtures),'duplicate fixture contract');fixtures=o.fixtures}
  if(o.operations!==undefined){insist(!operations&&dict(o.operations),'duplicate operations contract');operations=o.operations}
  if(o.agent!==undefined){insist(!agent&&dict(o.agent),'duplicate agent contract');agent=o.agent}
 }
 async function visit(entry,base,depth){
  insist(depth<=12&&rows.length<48,'import budget exceeded')
  insist(dict(entry)&&Object.keys(entry).sort().join()==='path,sha256'&&typeof entry.path==='string'&&pathOK.test(entry.path)&&shaOK.test(entry.sha256),'invalid import pin')
  const requested=resolve(base,entry.path)
  const actual=await realpath(requested);const r=relative(root,actual).split(sep).join('/')
  insist(r&&!r.startsWith('../')&&r!=='..'&&!r.startsWith('/')&&requested===actual,'import leaves root or points through a symlink')
  insist(!active.has(actual),'import cycle: '+r)
  if(seen.has(actual)){insist(seen.get(actual)===entry.sha256,'conflicting import pin: '+r);return}
  const st=await lstat(actual);insist(st.isFile()&&st.size<=131072,'invalid import file: '+r)
  const data=await readFile(actual);insist(digest(data)===entry.sha256,'import hash mismatch: '+r)
  if(r.endsWith('/DESIGN.md')||r==='DESIGN.md'){
   insist(data.length<=16384,'oversize DESIGN.md: '+r)
   const source=new TextDecoder('utf-8',{fatal:true}).decode(data)
   designs.push({source,path:r,sha256:entry.sha256})
   seen.set(actual,entry.sha256);rows.push({path:r,sha256:entry.sha256})
   return
  }
  const f=JSON.parse(data)
  if(dict(f)&&[QUERY_PROFILE,COMMAND_PROFILE,VIEW_PROFILE,SUBSCRIPTION_PROFILE,MEDIA_PROFILE].includes(f.schema)){
   const target=f.schema===QUERY_PROFILE?queryProfiles:f.schema===COMMAND_PROFILE?commandProfiles:f.schema===VIEW_PROFILE?viewProfiles:f.schema===SUBSCRIPTION_PROFILE?subscriptionProfiles:mediaProfiles
   target.push({source:f,path:r,sha256:entry.sha256})
   seen.set(actual,entry.sha256);rows.push({path:r,sha256:entry.sha256})
   return
  }
  insist(dict(f)&&f.schema==='pac.fragment/v1'&&Object.keys(f).every(k=>['schema','imports','states','edges','product','agent','operations','fixtures',...maps].includes(k)),'invalid subcontract: '+r)
  active.add(actual)
  if(f.imports!==undefined){insist(Array.isArray(f.imports),'invalid nested imports');for(const i of f.imports)await visit(i,dirname(actual),depth+1)}
  merge(f,r);active.delete(actual);seen.set(actual,entry.sha256);rows.push({path:r,sha256:entry.sha256})
 }
 for(const i of source.imports)await visit(i,root,1)
 const app={schema:'pac.app/v1',title:cfg.title,description:cfg.description,
  machine:{schema:'pac.machine/v1',id:cfg.id,initial:cfg.initial,states:parts.states,terminal:cfg.terminal,edges:parts.edges},
  roles:parts.roles,services:parts.services,fields:parts.fields,actions:parts.actions}
 return {app,product,agent,operations,fixtures,queryProfiles,commandProfiles,viewProfiles,subscriptionProfiles,mediaProfiles,designs,provenance:{rootSha256:digest(bytes),imports:rows}}
}
