import {createHash} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

export const routes={index:'pac/v1/index.json'}
const idRE=/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const versionRE=/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/
const hex=/^[a-f0-9]{64}$/
const name=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n
const kind=x=>x==='app'||x==='agent'
const caseKey=(r)=>r.id+'@'+r.version
const supported=Object.freeze({'units.convert':'app','text.preview':'agent'})
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex')
export function baseURL(value){
 if(typeof value!=='string'||value.length>300||/[\\\s%]/.test(value))throw Error('Invalid PAC source URL')
 const u=new URL(value)
 if(u.username||u.password||u.hash||u.search)throw Error('Credentials and query strings are prohibited in PAC origins')
 if(u.protocol!=='https:'&&!(u.protocol==='http:'&&u.hostname==='127.0.0.1'))throw Error('HTTPS required outside numeric loopback')
 if(!u.pathname.endsWith('/'))u.pathname+='/'
 return u
}
function safePath(path,base){
 if(typeof path!=='string'||!/^pac\/v1\/packages\/[a-z0-9][a-z0-9./-]*\.json$/.test(path)||path.split('/').some(x=>!x||x==='..'||x==='.')||path.length>200)throw Error('Unsafe artifact path')
 const u=new URL(path,base)
 if(u.origin!==base.origin||!u.pathname.startsWith(base.pathname))throw Error('Artifact escaped base')
 return u
}
async function bytes(u,max){
 const response=await fetch(u,{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(5000)})
 if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json'))throw Error('PAC source did not return JSON')
 if(Number(response.headers.get('content-length'))>max)throw Error('PAC response exceeds size limit')
 if(!response.body)throw Error('PAC response is missing a body')
 const reader=response.body.getReader(), out=[];let total=0
 try{for(;;){const x=await reader.read();if(x.done)break;total+=x.value.length;if(total>max){await reader.cancel();throw Error('PAC response exceeds size limit')}out.push(x.value)}}
 finally{reader.releaseLock()}
 return Buffer.concat(out)
}
function parse(raw){return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}
function meta(e){
 return e && typeof e==='object' && !Array.isArray(e) && typeof e.id==='string'&&e.id.length<=80&&idRE.test(e.id)&&typeof e.version==='string'&&e.version.length<=32&&versionRE.test(e.version)&&kind(e.kind)&&name(e.title,100)&&name(e.summary,300)
}
export async function discover(address){
 const base=baseURL(address)
 const value=parse(await bytes(new URL(routes.index,base),262144))
 if(value?.protocol!=='pac.catalog/v1'||!name(value.name,100)||!Array.isArray(value.packages)||value.packages.length>100)throw Error('Unsupported PAC catalog')
 const seen=new Set(),packages=[]
 for(const e of value.packages){
  if(!meta(e)||typeof e.sha256!=='string'||!hex.test(e.sha256)||seen.has(caseKey(e)))throw Error('Invalid or duplicate PAC catalog entry')
  safePath(e.path,base);seen.add(caseKey(e))
  const {id,kind,version,title,summary,path,sha256}=e;packages.push({id,kind,version,title,summary,path,sha256})
 }
 return {source:base.href,name:value.name,packages}
}
export function packet(raw,e){
 const p=parse(raw)
 if(!meta(p)||p.schema!=='pac.package/v1'||p.id!==e.id||p.kind!==e.kind||p.version!==e.version||p.title!==e.title||p.summary!==e.summary)throw Error('PAC package identity does not match catalog')
 if(typeof p.entry!=='string'||!Object.hasOwn(supported,p.entry)||supported[p.entry]!==p.kind||!Array.isArray(p.permissions)||p.permissions.length!==0)throw Error('Unsupported package capabilities; no executable install or permission grant')
 const {schema,id,kind,version,title,summary,entry,permissions}=p
 return {schema,id,kind,version,title,summary,entry,permissions}
}
export class Launcher{
 constructor(home){
  mkdirSync(home,{recursive:true,mode:0o700});this.db=new DatabaseSync(join(home,'inventory.sqlite'))
  this.db.exec('PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS packages(source TEXT NOT NULL,id TEXT NOT NULL,version TEXT NOT NULL,kind TEXT NOT NULL,digest TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(source,id,version));')
 }
 connection(){return this.db.prepare("SELECT value FROM settings WHERE key='source'").get()?.value??null}
 async connect(source){
  const cat=await discover(source)
  this.db.prepare("INSERT INTO settings VALUES('source',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(cat.source)
  return cat
 }
 async catalog(){const s=this.connection();if(!s)throw Error('Connect to a PAC source first');return discover(s)}
 installed(){
  return this.db.prepare('SELECT source,id,version,kind,digest,body FROM packages ORDER BY id,version,source').all().map(row=>({source:row.source,id:row.id,version:row.version,kind:row.kind,sha256:row.digest,title:JSON.parse(row.body).title}))
 }
 async install(selection,digest,source){
  if(typeof selection!=='string'||selection.length>115)throw Error('Specify the exact package as id@version')
  if(typeof source!=='string')throw Error('Specify the reviewed PAC catalog URL')
  const reviewed=baseURL(source).href
  const assertSource=()=>{if(this.connection()!==reviewed)throw Error('PAC catalog changed; review installation again')}
  assertSource()
  const cat=await discover(reviewed), e=cat.packages.find(p=>caseKey(p)===selection)
  if(!e)throw Error('Package is not in the current catalog')
  if(typeof digest!=='string'||e.sha256!==digest)throw Error('Catalog digest differs from the reviewed digest')
  const raw=await bytes(safePath(e.path,baseURL(cat.source)),131072)
  if(sha256(raw)!==e.sha256)throw Error('SHA-256 does not match the catalog')
  const p=packet(raw,e)
  const args=[cat.source,p.id,p.version]
  this.db.exec('BEGIN IMMEDIATE')
  try{
   assertSource()
   const prior=this.db.prepare('SELECT digest FROM packages WHERE source=? AND id=? AND version=?').get(...args)
   if(prior&&prior.digest!==digest)throw Error('Version already installed with different bytes')
   if(!prior)this.db.prepare('INSERT INTO packages(source,id,version,kind,digest,body) VALUES(?,?,?,?,?,?)').run(...args,p.kind,digest,JSON.stringify(p))
   this.db.exec('COMMIT')
   return {status:prior?'already-installed':'installed',source:cat.source,id:p.id,version:p.version,kind:p.kind,sha256:digest,permissions:p.permissions}
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 run(selection,input,source=this.connection()){
  const row=this.db.prepare("SELECT body FROM packages WHERE source=? AND id||'@'||version=?").get(source,selection)
  if(!row)throw Error('Package is not installed for this source')
  const p=JSON.parse(row.body)
  if(typeof input!=='string'||input.length>120||!input.trim())throw Error('Input must be 1–120 nonblank characters')
  if(p.entry==='units.convert'){
   if(!/^\d{1,8}(\.\d{1,3})?$/.test(input))throw Error('Enter a nonnegative number with up to three decimal places')
   const [whole,fraction='']=input.split('.')
   return {status:'completed',id:p.id,result:{meters:Number(whole)*1000+Number(fraction.padEnd(3,'0'))},mode:'local-deterministic'}
  }
  if(p.entry==='text.preview')return {status:'completed',id:p.id,result:{preview:input.trim().replace(/\s+/g,' ')},mode:'local-deterministic'}
  throw Error('Package handler is not available')
 }
 close(){this.db.close()}
}
