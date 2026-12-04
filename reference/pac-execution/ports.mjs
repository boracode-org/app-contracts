// A configured adapter owns the address and credential. Neither is accepted from a manifest client.
export function httpPort({authorityId, endpoint, token, fetcher=fetch}) {
 return {authorityId,async invoke(r){
   const response=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(2500),headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify(r)})
   if(!response.ok)throw Error('No authenticated PAC receipt')
   return response.json()
 }}
}

// Server / native broker only. Expose a capability, not a route, by closing over a fixed loopback port.
export function nativeDaprHealth(port,fetcher=fetch){
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid configured local port')
 return async()=>{
   const r=await fetcher('http://127.0.0.1:'+port+'/v1.0/healthz',{redirect:'error',signal:AbortSignal.timeout(1000)})
   if(r.status!==204)throw Error('Dapr not ready')
   return true
 }
}
