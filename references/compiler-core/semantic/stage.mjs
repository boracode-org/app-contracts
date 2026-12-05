import {readSync} from 'node:fs';
import compiler from './compiler.mjs';
const limit=65536, buffer=Buffer.alloc(limit+1);
let size=0;
while(size<=limit){
 const n=readSync(0,buffer,size,buffer.length-size,null);
 if(!n)break;
 size+=n;
}
if(size>limit)throw Error('SEMANTIC_REQUEST_TOO_LARGE');
const request=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,size)));
const table={lower:x=>compiler.lower(x),machine:x=>compiler.compileMachine(x),emit:x=>compiler.emitMachine(x),write:x=>compiler.lintWrite(x)};
if(!Object.hasOwn(table,request.op))throw Error('UNKNOWN_QUALIFICATION_OPERATION');
console.log(JSON.stringify(table[request.op](request.input)));
