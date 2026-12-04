import {Wllama} from '@wllama/wllama'
import wasm from '@wllama/wllama/esm/wasm/wllama.wasm?url'
const display=document.getElementById('result')
async function main(){
 const qwen=import.meta.env.VITE_PAC_GEPA_MODEL==='qwen'
 const byteLimit=qwen?532517120:229312224
 const sha=qwen?'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517':'7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4'
 const res=await fetch('./model.gguf',{signal:AbortSignal.timeout(45000)})
 if(!res.ok||Number(res.headers.get('Content-Length'))!==byteLimit)throw Error('Invalid fixture length')
 const bytes=await res.arrayBuffer()
 const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('')
 if(bytes.byteLength!==byteLimit||digest!==sha)throw Error('Fixture pin mismatch')
 const w=new Wllama({default:wasm},{suppressNativeLog:true})
 await w.loadModel([new File([bytes],qwen?'Qwen3.5-0.8B-Q4_K_M.gguf':'LFM2.5-350M-Q4_K_M.gguf')],{n_ctx:1536,n_threads:1,n_gpu_layers:0,rpc_workers:0})
 window.pacLocalEval=async({prompt,options})=>{
  if(typeof prompt!=='string'||!prompt.length||prompt.length>3800)throw Error('Invalid prompt')
  let format
  if(options!==null){
   if(!options||Object.keys(options).length<1||Object.keys(options).length>4)throw Error('Invalid option count')
   const properties=Object.fromEntries(Object.entries(options).map(([key,values])=>{
    if(!/^(from|event|to|action|panel|button)$/.test(key)||!Array.isArray(values)||values.length<2||values.length>10||!values.every(v=>typeof v==='string'&&/^[a-z0-9_-]{1,48}$/.test(v)))throw Error('Invalid option')
    return [key,{type:'string',enum:values}]
   }))
   const schema={type:'object',required:Object.keys(properties),additionalProperties:false,properties}
   format={type:'json_schema',json_schema:{name:'pac_decision',schema,strict:true}}
  }
  const t=performance.now()
  const r=await w.createChatCompletion({messages:[{role:'user',content:prompt}],temperature:0,seed:42,...(qwen?{chat_template_kwargs:{enable_thinking:false}}:{}),max_tokens:format?84:100,abortSignal:AbortSignal.timeout(20000),...(format?{response_format:format}:{})})
  return {output:r.choices[0]?.message?.content??'', ms:Math.round(performance.now()-t)}
 }
 display.textContent='READY'
}
main().catch(e=>display.textContent='ERROR: '+e.message)
