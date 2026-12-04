import {runDraft} from './agent.mjs'
import {openModel,checkpoint} from './model.mjs'
import {simulate} from './spec.mjs'
const fixture=[
 {name:'review',brief:'ID review. Initial draft. draft / submit -> review; review / approve -> approved; review / decline -> declined. approved and declined are terminal.',initial:'draft',edges:[['draft','submit','review'],['review','approve','approved'],['review','decline','declined']],terminal:['approved','declined']},
 {name:'loaner',brief:'ID loaner. Initial ready. ready / borrow -> borrowed; borrowed / return -> returned. returned is terminal.',initial:'ready',edges:[['ready','borrow','borrowed'],['borrowed','return','returned']],terminal:['returned']},
 {name:'shipment',brief:'ID shipment. Initial packed. packed / ship -> moving; moving / deliver -> delivered; packed / cancel -> canceled. delivered and canceled are terminal.',initial:'packed',edges:[['packed','ship','moving'],['moving','deliver','delivered'],['packed','cancel','canceled']],terminal:['delivered','canceled']}
]
const at=document.querySelector('#result'), t=performance.now(), results=[]
let model
try{
 model=await openModel({fixture:true,progress:s=>at.textContent=s});const loadMs=Math.round(performance.now()-t)
 for(const f of fixture){
  const start=performance.now();const r=await runDraft(f.brief,p=>model.generate(p))
  const exact=!!r.ok&&r.spec.id===f.name&&r.spec.initial===f.initial&&r.spec.edges.length===f.edges.length&&r.spec.terminal.length===f.terminal.length&&f.terminal.every(x=>r.spec.terminal.includes(x))&&f.edges.every(([s,e,n])=>simulate(r.spec,s,e)===n)
  results.push({name:f.name,lintAndCompile:r.ok,intentOracle:exact,ms:Math.round(performance.now()-start),trace:r.trace,spec:r.ok?r.spec:null})
 }
 at.textContent=JSON.stringify({complete:true,profile:'Chromium CPU WASM single-thread',checkpoint,loadMs,results});document.body.dataset.done='yes'
}catch(e){at.textContent=JSON.stringify({complete:false,error:e?.message??String(e),results});document.body.dataset.done='yes'}finally{if(model)await model.close()}
