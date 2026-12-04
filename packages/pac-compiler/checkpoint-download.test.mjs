import test from 'node:test'
import assert from 'node:assert/strict'
import {checkpointParts} from './checkpoint-download.mjs'

const paced=(gaps,values)=>(_url,{signal})=>Promise.resolve(new Response(new ReadableStream({
 async start(controller){
  let closed=false
  const cancel=()=>{if(!closed){closed=true;controller.error(signal.reason)}}
  signal.addEventListener('abort',cancel,{once:true})
  for(let i=0;i<gaps.length;i++){
   await new Promise(r=>setTimeout(r,gaps[i]))
   if(closed)return
   if(controller.desiredSize===null)return
   controller.enqueue(Uint8Array.of(...values[i]))
  }
  closed=true;controller.close()
 }
})))
test('slow but advancing transfer may exceed its stall budget in total',async()=>{
 const parts=await checkpointParts('/fixture',4,{request:paced([25,25,25,25],[[1],[2],[3],[4]]),idleMs:80,maxMs:1000})
 assert.equal(parts.length,4)
})
test('stalled, byte mismatch, absolute deadline, and canceled downloads fail closed',async()=>{
 await assert.rejects(checkpointParts('/fixture',2,{request:paced([10,80],[[1],[2]]),idleMs:40,maxMs:1000}),/stalled/)
 await assert.rejects(checkpointParts('/fixture',1,{request:paced([1],[[1,2]])}),/size mismatch/)
 await assert.rejects(checkpointParts('/fixture',2,{request:paced([5,90],[[1],[2]]),idleMs:500,maxMs:40}),/maximum/)
 const c=new AbortController();const p=checkpointParts('/fixture',1,{request:paced([100],[[1]]),signal:c.signal})
 c.abort(new Error('Canceled by reviewer'));await assert.rejects(p,/Canceled by reviewer/)
})
