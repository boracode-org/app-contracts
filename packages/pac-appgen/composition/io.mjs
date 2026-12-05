import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,relative,dirname,sep} from 'node:path';
import {createHash} from 'node:crypto';
const max=131072;
const validPath=/^(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_.-]+\.json|DESIGN\.md)$/;
const validDigest=/^[a-f0-9]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function enforce(ok,msg){if(!ok)throw Error(msg);}
export async function rootInput(path){
 const file=resolve(path),base=await realpath(dirname(file));
 const bytes=await bounded(file,{fail:'oversize root contract',root:true});
 return {base,canonical:await realpath(file),bytes,sha256:sha(bytes)};
}
export async function locate(entry,base,root){
 enforce(entry!==null&&typeof entry==='object'&&!Array.isArray(entry)&&Object.keys(entry).sort().join()==='path,sha256'&&
  typeof entry.path==='string'&&validPath.test(entry.path)&&validDigest.test(entry.sha256),'invalid import pin');
 const requested=resolve(base,entry.path),actual=await realpath(requested);
 const name=relative(root,actual).split(sep).join('/');
 enforce(name&&!name.startsWith('../')&&name!=='..'&&!name.startsWith('/')&&requested===actual,'import leaves root or points through a symlink');
 return {actual,name,base:dirname(actual),sha256:entry.sha256};
}
async function bounded(path,{fail,root=false}){
 const meta=await lstat(path);
 if(!root)enforce(meta.isFile()&&meta.size<=max,fail);
 const flags=constants.O_RDONLY|constants.O_NONBLOCK|(root?0:constants.O_NOFOLLOW);
 const h=await open(path,flags);
 try{
  const stat=await h.stat();
  enforce(stat.isFile()&&stat.size<=max&&(root||(stat.dev===meta.dev&&stat.ino===meta.ino)),fail);
  const data=Buffer.alloc(stat.size+1);
  let bytes=0,n;
  while(bytes<data.length&&(n=(await h.read(data,bytes,data.length-bytes,bytes)).bytesRead))bytes+=n;
  enforce(bytes<=max&&bytes===stat.size,fail);
  return data.subarray(0,bytes);
 }finally{await h.close();}
}
export async function readPinned(entry){
 const data=await bounded(entry.actual,{fail:'invalid import file: '+entry.name});
 enforce(sha(data)===entry.sha256,'import hash mismatch: '+entry.name);
 return data;
}
