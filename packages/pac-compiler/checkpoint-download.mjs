// Bound the bytes and time while allowing slow connections that keep making progress.
export async function checkpointParts(url,expected,{request=fetch,signal,progress=()=>{},idleMs=30000,maxMs=900000}={}){
 if(!Number.isSafeInteger(expected)||expected<1||expected>600_000_000)throw Error('Invalid checkpoint size limit')
 const local=new AbortController(),active=signal?AbortSignal.any([signal,local.signal]):local.signal
 const fail=message=>local.abort(new Error(message))
 const hard=setTimeout(()=>fail('Model download exceeded its maximum time'),maxMs)
 let idle,reader,total=0,last=0
 const arm=()=>{clearTimeout(idle);idle=setTimeout(()=>fail('Model download stalled without progress'),idleMs)}
 arm()
 try{
  const response=await request(url,{signal:active})
  if(!response.ok||!response.body)throw Error('Model download failed')
  reader=response.body.getReader()
  const parts=[]
  for(;;){
   active.throwIfAborted()
   const {done,value}=await reader.read()
   active.throwIfAborted()
   if(done)break
   if(!value.length)continue
   total+=value.length
   if(total>expected)throw Error('Model size mismatch')
   parts.push(value);arm()
   const now=Date.now()
   if(now-last>=200||total===expected){progress(total,expected);last=now}
  }
  if(total!==expected)throw Error('Model size mismatch')
  return parts
 }catch(e){if(reader)void reader.cancel().catch(()=>{});throw active.aborted?active.reason:e}
 finally{clearTimeout(idle);clearTimeout(hard);reader?.releaseLock()}
}
