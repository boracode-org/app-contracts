import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {compile,example} from './spec.mjs'
import {compileQueryArtifacts} from './query-artifacts.mjs'
import {QUERY_PROFILE} from './query-profile.mjs'
import {guardCompilation} from './intent-check.mjs'
const [input,output,...extras]=process.argv.slice(2)
try {
 const usage='Usage: node cli.mjs input.json|--example NEW_OUTPUT_DIR [--design DESIGN.md] [--check intent.json]'
 if(!input||!output||extras.length%2)throw Error(usage)
 const options=new Map()
 for(let i=0;i<extras.length;i+=2){
  const [k,v]=extras.slice(i,i+2)
  if(!['--design','--check'].includes(k)||!v||v.startsWith('--')||options.has(k))throw Error(usage)
  options.set(k,v)
 }
 const designPath=options.get('--design'),checkPath=options.get('--check')
 const raw=input==='--example'?null:readFileSync(input)
 if(raw&&raw.length>32768)throw Error('Spec size limit exceeded')
 const source=raw?JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)):example
 let artifacts,summary
 if(source?.schema===QUERY_PROFILE){
  if(designPath||checkPath)throw Error('Machine-only flags are not supported by the query profile')
  const query=compileQueryArtifacts(source)
  artifacts=query.artifacts
  for(const name of ['query-runtime.mjs','query-http.mjs'])
   artifacts[name]=readFileSync(new URL('./'+name,import.meta.url))
  summary={entities:query.plan.entities.length,queries:query.plan.queries.length}
 }else{
  const compiled=compile(source)
  const check=checkPath?readFileSync(checkPath):null
  if(check&&(check.length>16384||!check.toString('utf8').trim()))throw Error('Intent file must be nonempty JSON and at most 16 KiB')
  const result=await guardCompilation(compiled,check?new TextDecoder('utf-8',{fatal:true}).decode(check):'')
  if(!result.ok)throw Error(JSON.stringify(result.diagnostics))
  artifacts=result.artifacts
  if(designPath){
   const {compileDesign}=await import('./design-contract.mjs')
   const source=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(designPath))
   const {dtcg,...theme}=compileDesign(source)
   artifacts['pac.theme.json']=JSON.stringify(theme,null,2)+'\n'
   artifacts['design.tokens.json']=JSON.stringify(dtcg,null,2)+'\n'
  }
  summary={generatedVectors:result.generatedVectors}
 }
 const to=resolve(output)
 mkdirSync(to,{mode:0o700})
 for(const [k,v] of Object.entries(artifacts))writeFileSync(resolve(to,k),v,{flag:'wx'})
 console.log(JSON.stringify({ok:true,artifacts:Object.keys(artifacts),...summary}))
}catch(e){process.exitCode=1;console.error(JSON.stringify({ok:false,error:e.message}))}
