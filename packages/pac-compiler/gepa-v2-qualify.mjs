import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {compile,simulate} from './spec.mjs'
const [receipt,casePath,output,oracleDir]=process.argv.slice(2)
const r=JSON.parse(readFileSync(receipt,'utf8'))
const metadata={return:{initial:'empty',terminal:['returned','refused']},device:{initial:'asleep',terminal:['disposed']}}
const selection=(items,id,oracleBuild=false)=>{
 if(items.length!==3)return {compiled:false,exactTrace:false,diagnostics:['INCOMPLETE_EDGE_SET']}
 const edges=items.map(x=>oracleBuild?x.fixture.expected:x.result.actual)
 const typed=edges.every(x=>x&&['from','event','to'].every(k=>typeof x[k]==='string'))
 if(!typed)return {compiled:false,exactTrace:false,diagnostics:['UNTYPED_EDGE']}
 const spec={schema:'pac.machine/v1',id,...metadata[id],
  states:[...new Set([metadata[id].initial,...metadata[id].terminal,...edges.flatMap(x=>[x.from,x.to])])],
  edges:edges.map(x=>[x.from,x.event,x.to])}
 const built=compile(spec)
 if(!built.ok)return {compiled:false,exactTrace:false,diagnostics:built.diagnostics}
 if(oracleDir&&oracleBuild){
  mkdirSync(join(oracleDir,id))
  for(const [name,content] of Object.entries(built.artifacts))writeFileSync(join(oracleDir,id,name),content,{flag:'wx'})
 }
 const oracle=items.map(x=>[x.fixture.expected.from,x.fixture.expected.event,x.fixture.expected.to])
 // Check positive and negative observations independently, not self-generated expectations.
 const fixtures=[...new Set(oracle.flatMap(([from,,to])=>[from,to]))].flatMap(
  state=>[...new Set(oracle.map(e=>e[1]))].map(event=>[state,event,oracle.find(([s,e])=>s===state&&e===event)?.[2]??null]))
 return {compiled:true,exactTrace:fixtures.every(([s,e,t])=>simulate(built.spec,s,e)===t),oracleVectors:fixtures.length}
}
if(oracleDir)mkdirSync(oracleDir)
const forApp=(items,id)=>items.filter(x=>x.fixture.kind==='edge'&&x.fixture.app===id).sort((a,b)=>a.fixture.index-b.fixture.index)
const forecasts={oracle:Object.fromEntries(Object.keys(metadata).map(id=>[id,selection(forApp(r.baseline,id),id,true)]))}
for(const mode of ['baseline','optimized']){
 const items=r[mode]
 if(!items)continue
 forecasts[mode]=Object.fromEntries(Object.keys(metadata).map(id=>[id,selection(forApp(items,id),id)]))
}
const designCases=(r.optimized??r.baseline).filter(x=>x.fixture.kind==='design')
const cases=[
 ...designCases.map(x=>({fixture:x.fixture,actual:x.fixture.expected,kind:'oracle'})),
 ...designCases.filter(x=>x.result.exact).map(x=>({fixture:x.fixture,actual:x.result.actual,kind:'exact-model'})),
]
writeFileSync(casePath,JSON.stringify(cases,null,2)+'\n',{flag:'wx'})
writeFileSync(output,JSON.stringify(forecasts,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify(forecasts))
