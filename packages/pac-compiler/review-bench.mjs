import {openModel} from './model.mjs'
import {prepareTransition,readTransition,acceptTransition} from './transition-review.mjs'
import {compile,simulate} from './spec.mjs'
import {hardCases} from './hard-review-cases.mjs'
const regressionCases=[
 {id:'cold_chain',initial:'packed',states:['isolated','delivered','moving','packed'],terminal:['delivered','isolated'],events:['quarantine','dispatch','deliver','flag'],
  transitions:[
   ['The shipment is still packed until dispatch sends it into moving.',['packed','dispatch','moving']],
   ['The destination is delivered, reached from moving when deliver fires.',['moving','deliver','delivered']],
   ['Do not mark a moving shipment delivered on flag; flag moves it to isolated instead.',['moving','flag','isolated']],
   ['While still packed, quarantine takes the shipment straight to isolated.',['packed','quarantine','isolated']],
  ]},
 {id:'equipment_loan',initial:'available',states:['retired','held','out','available'],terminal:['retired'],events:['reserve','checkout','checkin','decommission'],
  transitions:[
   ['Reserve changes available to held, not out.',['available','reserve','held']],
   ['Checkout moves the equipment into out when it was held.',['held','checkout','out']],
   ['When checkin is received, it returns to available from out.',['out','checkin','available']],
   ['A decommission event reaches retired; it must start from available.',['available','decommission','retired']],
  ]}
]
// Frozen before inference: >=7/8 exact proposals, both compiled graphs independently correct.
const hard=new URL(location.href).searchParams.get('suite')==='hard'
const cases=hard?hardCases:regressionCases
const at=document.querySelector('#result')
const report={threshold:{exact:hard?11:7,total:hard?12:8,allGraphs:true},suite:hard?'hard-v1':'review-v1',profile:'Qwen3.5-0.8B Q4_K_M, Chromium CPU WASM, no tuning',cases:[],graphs:[]}
let model
try{
 const t=performance.now()
 model=await openModel({fixture:true,modelKey:'qwen',backend:'cpu',progress:x=>at.textContent=x})
 report.readyMs=Math.round(performance.now()-t)
 for(const f of cases){
  const {events,transitions,...meta}=f
  let source=JSON.stringify({schema:'pac.machine/v1',...meta,edges:[]})
  for(const [brief,want] of transitions){
   const planned=prepareTransition(source,events,brief)
   const now=performance.now();let edge,error
   try{
    edge=readTransition(await model.draftTransition(planned.prompt,planned.schema),planned)
    const untouched=source===planned.source
    // Benchmark only: simulate a reviewer pressing Accept to challenge whole-graph checks.
    source=acceptTransition(source,planned,edge)
    if(!untouched)throw Error('Proposal mutated source before confirmation')
   }catch(e){error=e.message}
   report.cases.push({app:f.id,brief,expected:want,actual:edge??null,exact:JSON.stringify(edge)===JSON.stringify(want),ms:Math.round(performance.now()-now),error})
  }
  const graph=compile(JSON.parse(source)),oracle=f.transitions.map(x=>x[1])
  const vectors=f.states.flatMap(s=>[...f.events,'unknown_event'].map(e=>[s,e,oracle.find(x=>x[0]===s&&x[1]===e)?.[2]??null]))
  report.graphs.push({id:f.id,compiled:graph.ok,vectors:vectors.length,exact:graph.ok&&vectors.every(([s,e,n])=>simulate(graph.spec,s,e)===n)})
 }
 report.exact=report.cases.filter(x=>x.exact).length
 report.passedReviewGate=report.exact>=report.threshold.exact&&report.graphs.every(x=>x.exact)
 report.complete=true
}catch(e){report.error=e.message;report.complete=false}
finally{at.textContent=JSON.stringify(report);document.body.dataset.done='yes';if(model)await model.close()}
