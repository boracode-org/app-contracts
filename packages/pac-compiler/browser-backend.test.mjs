import test from 'node:test'
import assert from 'node:assert/strict'
import {probeWebGPU,offloadedLayers} from './browser-backend.mjs'
test('WebGPU probe separates missing and software from available adapters',async()=>{
 assert.equal((await probeWebGPU(undefined)).kind,'unavailable')
 assert.equal((await probeWebGPU({requestAdapter:async()=>null})).kind,'unavailable')
 assert.equal((await probeWebGPU({requestAdapter:async()=>({info:{description:'SwiftShader Device'}})})).kind,'software')
 assert.equal((await probeWebGPU({requestAdapter:async()=>({info:{isFallbackAdapter:true}})})).kind,'software')
 assert.equal((await probeWebGPU({requestAdapter:async()=>({info:{vendor:'apple'}})})).kind,'adapter')
})
test('requires native offload receipt with positive layer count',()=>{
 assert.equal(offloadedLayers(['WebGPU available','offloaded 0/17 layers to GPU']),null)
 assert.deepEqual(offloadedLayers(['load_tensors: offloaded 17/17 layers to GPU']),{offloaded:17,total:17})
})
