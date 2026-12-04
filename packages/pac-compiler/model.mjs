import {Wllama} from '@wllama/wllama'
import {checkpointParts} from './checkpoint-download.mjs'
import {offloadedLayers,probeWebGPU} from './browser-backend.mjs'
import wasm from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import compatWasm from '@wllama/wllama-compat/wasm/wllama.wasm?url'
const lfm={id:'LiquidAI/LFM2.5-350M-GGUF',revision:'657e078c94084481950a2d555a941481f715536b',sha256:'7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4',bytes:229312224,name:'LFM2.5-350M-Q4_K_M.gguf'}
const qwen={id:'unsloth/Qwen3.5-0.8B-GGUF',revision:'6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',sha256:'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517',bytes:532517120,name:'Qwen3.5-0.8B-Q4_K_M.gguf'}
export const checkpoint=import.meta.env.VITE_PAC_MODEL==='qwen'?qwen:lfm
let sessionDownload
const schema={type:'object',additionalProperties:false,required:['schema','id','initial','states','terminal','edges'],properties:{schema:{const:'pac.machine/v1'},id:{type:'string'},initial:{type:'string'},states:{type:'array',items:{type:'string'},minItems:2,maxItems:10},terminal:{type:'array',items:{type:'string'},minItems:1,maxItems:5},edges:{type:'array',items:{type:'array',items:{type:'string'},minItems:3,maxItems:3},minItems:1,maxItems:16}}}
export async function openModel({file,progress=()=>{},fixture=false,backend='cpu',modelKey,downloadSignal}={}){
 if(modelKey!==undefined&&!['lfm','qwen'].includes(modelKey))throw Error('Unknown checkpoint')
 const pin=modelKey==='qwen'?qwen:modelKey==='lfm'?lfm:checkpoint
 const uri='https://huggingface.co/'+pin.id+'/resolve/'+pin.revision+'/'+pin.name
 if(!['cpu','auto','webgpu'].includes(backend))throw Error('Unknown model backend')
 const adapter=backend==='cpu'?null:await probeWebGPU(globalThis.navigator?.gpu)
 const gpu=adapter?.kind==='adapter'||(fixture&&backend==='webgpu'&&adapter?.kind==='software')
 if(backend==='webgpu'&&!gpu)throw Error(adapter?.reason??'No WebGPU adapter')
 const allowTabReuse=!file&&!fixture
 if(allowTabReuse&&sessionDownload?.id===pin.id){file=sessionDownload.file;progress('Reusing the verified model in this tab…')}
 if(!file){
  progress('Fetching the pinned '+Math.round(pin.bytes/1e6)+' MB model…')
  const parts=await checkpointParts(fixture?new URL('./model.gguf',document.baseURI):uri,pin.bytes,{
   signal:downloadSignal,
   progress:(n,total)=>progress('Received '+Math.round(n/1e6)+' MB of '+Math.round(total/1e6)+' MB…')
  })
  file=new File(parts,pin.name)
 }
 if(file.size!==pin.bytes)throw Error('Model size does not match the pinned checkpoint')
 downloadSignal?.throwIfAborted()
 progress('Verifying model SHA-256…')
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')
 downloadSignal?.throwIfAborted()
 if(hash!==pin.sha256)throw Error('Model digest mismatch')
 if(allowTabReuse)sessionDownload={id:pin.id,file}
 const started=performance.now()
 const setup=async useGpu=>{
  const logs=[]
  const logger=Object.fromEntries(['log','debug','warn','error'].map(k=>[k,(...args)=>{if(logs.length<1024)logs.push(args.join(' ').slice(0,400))}]))
  const w=new Wllama({default:wasm},{suppressNativeLog:!useGpu,logger})
  w.setCompat({wasm:compatWasm})
  try{
   await w.loadModel([new File([file],pin.name)],{n_ctx:1536,n_threads:1,n_gpu_layers:useGpu?99999:0,rpc_workers:0})
   const layers=useGpu?offloadedLayers(logs):null
   if(useGpu&&!layers)throw Error('llama.cpp did not confirm GPU layer offload')
   return {w,layers}
  }catch(e){await w.exit().catch(()=>{});throw e}
 }
 let worker
 let reason=adapter?.reason??null
 if(gpu){
  progress('Starting llama.cpp WebGPU…')
  try{worker=await setup(true)}catch(e){
   if(backend==='webgpu')throw e
   reason='WebGPU initialization or layer offload failed'
  }
 }
 if(!worker){
  progress(reason?'CPU WASM fallback: '+reason:'Starting single-thread CPU WASM…')
  worker=await setup(false)
 }
 const {w,layers}=worker
 const runtime={backend:layers?(adapter.kind==='software'?'webgpu-software':'webgpu'):'cpu-wasm',layers,reason,engineInitMs:Math.round(performance.now()-started)}
 const chat=async(prompt,format,max=180)=>{
   const r=await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,chat_template_kwargs:{enable_thinking:false},max_tokens:max,abortSignal:AbortSignal.timeout(25000),...(format?{response_format:{type:'json_schema',json_schema:{name:'pac_output',schema:format,strict:true}}}:{})})
   return r.choices[0]?.message?.content??''
 }
 return {
  runtime,
  async measure(prompt,max=32){
   const start=performance.now()
   let first=null,text='',tokens=0
   await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,chat_template_kwargs:{enable_thinking:false},max_tokens:max,abortSignal:AbortSignal.timeout(35000),stream:true,onData(chunk){
    const part=chunk.choices?.[0]?.delta?.content
    if(part){first??=performance.now();text+=part}
    tokens=chunk.usage?.completion_tokens??chunk.timings?.predicted_n??tokens
   }})
   const end=performance.now()
   if(first===null||!text.trim())throw Error('No generated content')
   return {ttftMs:Math.round(first-start),totalMs:Math.round(end-start),tokens,text}
  },
  draftTransition:(prompt,format)=>chat(prompt,format,84),
  draftViewCopy:prompt=>chat(prompt,{type:'object',required:['title','label'],additionalProperties:false,properties:{title:{type:'string'},label:{type:'string'}}},72),
  testGenerate:(prompt,kind)=>chat(prompt,kind==='reflection'?null:kind==='view'?{type:'object',required:['title','label','action'],additionalProperties:false,properties:{title:{type:'string'},label:{type:'string'},action:{type:'string'}}}:schema,kind==='reflection'?100:kind==='view'?72:150),
  async generate(prompt){
   const r=await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,chat_template_kwargs:{enable_thinking:false},max_tokens:220,abortSignal:AbortSignal.timeout(35000),response_format:{type:'json_schema',json_schema:{name:'pac_machine',schema,strict:true}}})
   return r.choices[0]?.message?.content??''
  },
  close:()=>w.exit()
 }
}
