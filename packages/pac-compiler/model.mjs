import {Wllama} from '@wllama/wllama'
import wasm from '@wllama/wllama/esm/wasm/wllama.wasm?url'
const lfm={id:'LiquidAI/LFM2.5-350M-GGUF',revision:'657e078c94084481950a2d555a941481f715536b',sha256:'7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4',bytes:229312224,name:'LFM2.5-350M-Q4_K_M.gguf'}
const qwen={id:'unsloth/Qwen3.5-0.8B-GGUF',revision:'6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',sha256:'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517',bytes:532517120,name:'Qwen3.5-0.8B-Q4_K_M.gguf'}
export const checkpoint=import.meta.env.VITE_PAC_MODEL==='qwen'?qwen:lfm
const uri='https://huggingface.co/'+checkpoint.id+'/resolve/'+checkpoint.revision+'/'+checkpoint.name
const schema={type:'object',additionalProperties:false,required:['schema','id','initial','states','terminal','edges'],properties:{schema:{const:'pac.machine/v1'},id:{type:'string'},initial:{type:'string'},states:{type:'array',items:{type:'string'},minItems:2,maxItems:10},terminal:{type:'array',items:{type:'string'},minItems:1,maxItems:5},edges:{type:'array',items:{type:'array',items:{type:'string'},minItems:3,maxItems:3},minItems:1,maxItems:16}}}
export async function openModel({file,progress=()=>{},fixture=false}={}){
 if(!file){
  progress('Fetching the pinned '+Math.round(checkpoint.bytes/1e6)+' MB model…')
  const r=await fetch(fixture?new URL('./model.gguf',document.baseURI):uri,{signal:AbortSignal.timeout(90000)})
  if(!r.ok||!r.body)throw Error('Model download failed')
  const reader=r.body.getReader(),parts=[];let n=0
  try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>checkpoint.bytes){await reader.cancel();throw Error('Model size mismatch')}parts.push(x.value);if(parts.length%24===0)progress('Received '+Math.round(n/1e6)+' MB of '+Math.round(checkpoint.bytes/1e6)+' MB…')}}
  finally{reader.releaseLock()}
  file=new File(parts,checkpoint.name)
 }
 if(file.size!==checkpoint.bytes)throw Error('Model size does not match the pinned checkpoint')
 progress('Verifying model SHA-256…')
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')
 if(hash!==checkpoint.sha256)throw Error('Model digest mismatch')
 progress('Starting single-thread CPU WASM…')
 const w=new Wllama({default:wasm},{suppressNativeLog:true})
 try{await w.loadModel([new File([file],checkpoint.name)],{n_ctx:1536,n_threads:1,n_gpu_layers:0,rpc_workers:0})}catch(e){await w.exit().catch(()=>{});throw e}
 const chat=async(prompt,format,max=180)=>{
   const r=await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,chat_template_kwargs:{enable_thinking:false},max_tokens:max,abortSignal:AbortSignal.timeout(25000),...(format?{response_format:{type:'json_schema',json_schema:{name:'pac_output',schema:format,strict:true}}}:{})})
   return r.choices[0]?.message?.content??''
 }
 return {
  testGenerate:(prompt,kind)=>chat(prompt,kind==='reflection'?null:kind==='view'?{type:'object',required:['title','label','action'],additionalProperties:false,properties:{title:{type:'string'},label:{type:'string'},action:{type:'string'}}}:schema,kind==='reflection'?100:kind==='view'?72:150),
  async generate(prompt){
   const r=await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,chat_template_kwargs:{enable_thinking:false},max_tokens:220,abortSignal:AbortSignal.timeout(35000),response_format:{type:'json_schema',json_schema:{name:'pac_machine',schema,strict:true}}})
   return r.choices[0]?.message?.content??''
  },
  close:()=>w.exit()
 }
}
