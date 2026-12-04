import {openModel,checkpoint} from './model.mjs'
import {probeWebGPU} from './browser-backend.mjs'
const at=document.querySelector('#result')
const backend=new URL(location.href).searchParams.get('backend')
let model
const result={requested:backend,adapter:await probeWebGPU(globalThis.navigator?.gpu),checkpoint:checkpoint.sha256}
try{
 const start=performance.now()
 model=await openModel({fixture:true,backend,progress:x=>{at.textContent=x}})
 result.readyMs=Math.round(performance.now()-start)
 result.runtime=model.runtime
 result.samples=[]
 for(const prompt of ['Write precisely five short numbered facts about calendars; no markdown.','Write precisely five short numbered facts about clocks; no markdown.']){
  result.samples.push(await model.measure(prompt,32))
 }
 result.complete=true
}catch(e){result.error=e.message;result.complete=false}
finally{
 at.textContent=JSON.stringify(result)
 document.body.dataset.done='yes'
 if(model)await model.close()
}
