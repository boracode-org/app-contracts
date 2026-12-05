import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,realpath} from 'node:fs/promises';
import {isAbsolute,relative,resolve,sep} from 'node:path';

export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const json=value=>JSON.stringify(value,null,2)+'\n';
export const id=value=>typeof value==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(value)&&!['constructor','prototype'].includes(value);
export const safePath=value=>typeof value==='string'&&value.length<=240&&value.split('/').every(x=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,100}$/.test(x));
export const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).sort().join(',')===[...keys].sort().join(',');
export const has=(o,k)=>Object.hasOwn(o,k);
export const inside=(root,path)=>{const r=relative(root,path);return !!r&&!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);};
export const fail=(code,message,stage)=>Object.assign(Error(message),{code,stage});

export async function boundedFile(root,key,cap=4*1024*1024){
  if(!safePath(key))throw fail('UNSAFE_PATH','Invalid workspace-relative path.');
  const requested=resolve(root,key),actual=await realpath(requested);
  if(!inside(root,actual)||actual!==requested)throw fail('UNSAFE_PATH','Workspace files cannot escape the root or use a symlink.');
  const st=await lstat(actual);
  if(!st.isFile()||st.size>cap)throw fail('UNSAFE_FILE','Workspace file type or size not admitted.');
  return {path:actual,data:await readFile(actual),mode:st.mode&0o777};
}
export function parseJSON(bytes){
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export async function loadBoundedJSON(root,key,cap) {
  return parseJSON((await boundedFile(root,key,cap)).data);
}
export async function verifiedCompiler(repo,lock){
  const expected=['package-lock.json','packages/pac-appgen/build.mjs','packages/pac-appgen/compile.mjs','packages/pac-appgen/emission/app-targets.generated.mjs','packages/pac-appgen/app-semantics/host.mjs','packages/pac-appgen/app-semantics/validator.generated.mjs',
    'packages/pac-appgen/compose.mjs','packages/pac-appgen/composition/host.mjs','packages/pac-appgen/composition/io.mjs',
    'packages/pac-appgen/composition/compose.generated.mjs','packages/pac-appgen/ownership.mjs','packages/pac-appgen/ownership.generated.json','packages/pac-appgen/policy.mjs','packages/pac-appgen/runtime.mjs',
    'packages/pac-compiler/package-lock.json','packages/pac-compiler/spec.mjs',
    'packages/pac-compiler/machine/host.mjs','packages/pac-compiler/machine/compiler.generated.mjs',
    'references/compiler-core/semantic/semantic.pac.json','references/compiler-core/composition/compose.pac.json','references/compiler-core/app-semantics/semantics.pac.json','references/compiler-core/app-emission/emission.pac.json', 'packages/pac-compiler/query-artifacts.mjs', 'packages/pac-compiler/query-emission/targets.generated.mjs', 'references/compiler-core/query-emission/query-emission.pac.json'];
  if(!exact(lock,['schema','sourceCommit','entries'])||lock.schema!=='pac.studio-stage-zero-lock/v7'||
      !/^[a-f0-9]{40}$/.test(lock.sourceCommit)||!exact(lock.entries,expected))
    throw fail('COMPILER_LOCK_INVALID','The compiler lock is not admitted.');
  for(const key of expected){
    const expectedDigest=lock.entries[key];
    if(!/^[a-f0-9]{64}$/.test(expectedDigest)||digest((await boundedFile(repo,key)).data)!==expectedDigest)
      throw fail('COMPILER_PIN_MISMATCH','Compiler pin mismatch: '+key);
  }
}
export function diagnostic(error,fallback='STUDIO_FAILED',stage){
  const code=typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{2,50}$/.test(error.code)?error.code:fallback;
  return {code,stage:error?.stage??stage??'root',message:String(error?.message??'Studio operation failed.').slice(0,400)};
}

// Select the shipped PAC application-generator and compiler source trees as a
// conservative fingerprint. This is stronger than the historical source lock,
// but is not a hermetic proof of the Node executable or installed dependencies.
export async function compilerFingerprint(repo) {
  const files=['package.json','package-lock.json','references/compiler-core/semantic/semantic.pac.json','references/compiler-core/composition/compose.pac.json','references/compiler-core/app-semantics/semantics.pac.json','references/compiler-core/app-emission/emission.pac.json','references/compiler-core/query-emission/query-emission.pac.json'];
  async function collect(dir){
    for(const row of (await readdir(resolve(repo,dir),{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
      if(row.name==='node_modules'||row.name.startsWith('.'))continue;
      const path=dir+'/'+row.name;
      if(!safePath(path)||path.split('/').length>8||files.length>=400)
        throw fail('COMPILER_SOURCE_BUDGET','Compiler source tree exceeds the local fingerprint budget.');
      if(row.isDirectory()){await collect(path);continue;}
      if(/\.(?:json|mjs|js|jsx|ts|tsx|css|html)$/.test(path))files.push(path);
    }
  }
  for(const dir of ['packages/pac-appgen','packages/pac-compiler'])await collect(dir);
  files.sort();
  const entries={};
  let bytes=0;
  for(const path of files){
    const {data}=await boundedFile(repo,path,4*1024*1024);
    bytes+=data.length;
    if(bytes>12*1024*1024)throw fail('COMPILER_SOURCE_BUDGET','Compiler source fingerprint exceeds 12 MiB.');
    entries[path]=digest(data);
  }
  return {schema:'pac.studio-compiler-sources/v1',entries};
}
