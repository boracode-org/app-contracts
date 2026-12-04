// Runtime labels refer to verified execution, not merely API availability.
export async function probeWebGPU(gpu){
 if(!gpu?.requestAdapter)return {kind:'unavailable',reason:'WebGPU API unavailable'}
 try{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'})
  if(!adapter)return {kind:'unavailable',reason:'No WebGPU adapter'}
  const info=adapter.info??{}
  const label=[info.vendor,info.architecture,info.device,info.description].filter(Boolean).join(' ')
  const software=adapter.isFallbackAdapter===true||info.isFallbackAdapter===true||/swiftshader|llvmpipe|lavapipe|software|warp|microsoft basic/i.test(label)
  return {kind:software?'software':'adapter',reason:software?'Software WebGPU adapter':null}
 }catch{return {kind:'unavailable',reason:'WebGPU adapter request failed'}}
}
export function offloadedLayers(lines){
 for(const line of lines){
  const match=/offloaded\s+(\d+)\s*\/\s*(\d+)\s+layers?\s+to\s+GPU/i.exec(line)
  if(match&&Number(match[1])>0&&Number(match[2])>=Number(match[1]))return {offloaded:Number(match[1]),total:Number(match[2])}
 }
 return null
}
