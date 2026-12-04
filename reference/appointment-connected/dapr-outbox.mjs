// Transport boundary only. The browser Dapr runtime is supplied by the host.
// No private WASM or fallback is loaded if it is configured but fails.
export function createDaprOutbox(WorkerClass=Worker) {
 const worker=new WorkerClass('/dapr-browser/worker.mjs',{type:'module'})
 let request, broken
 function fail(error) {
  broken=error
  if(request){clearTimeout(request.timer);request.reject(error);request=null}
  worker.terminate()
 }
 worker.onerror=()=>fail(Error('Dapr Embedded browser worker failed'))
 worker.onmessage=({data})=>{
  if(!request)return
  const {resolve,reject,timer}=request
  clearTimeout(timer);request=null
  if(data?.error)reject(Error('Dapr Embedded: '+data.error))
  else if(!Number.isInteger(data?.status)||typeof data.body!=='string')fail(Error('Invalid Dapr worker response')),reject(broken)
  else resolve(data)
 }
 function call(...message){
  if(broken)return Promise.reject(broken)
  if(request)return Promise.reject(Error('Dapr outbox operation already in progress'))
  return new Promise((resolve,reject)=>{
   request={resolve,reject,timer:setTimeout(()=>fail(Error('Dapr Embedded outbox timed out')),15000)}
   try{worker.postMessage(message)}catch(error){fail(error)}
  })
 }
 const route='/v1.0/state/statestore'
 const key='pac.connected.appointment.v1'
 const ready=call('ready').then(x=>{if(x.status!==204)throw Error('Dapr Embedded browser runtime not ready')})
 return {
  async getItem(k){
   if(k!==key)throw Error('Dapr outbox key denied')
   await ready;const r=await call('GET',route+'/'+k)
   if(r.status===204)return null
   if(r.status!==200)throw Error('Dapr outbox could not read queued actions')
   return r.body
  },
  async setItem(k,v){
   if(k!==key)throw Error('Dapr outbox key denied')
   await ready;const r=await call('POST',route,[{key:k,value:JSON.parse(v)}])
   if(r.status!==204)throw Error('Dapr outbox did not commit the queue')
  },
 }
}
