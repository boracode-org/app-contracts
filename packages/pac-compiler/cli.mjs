import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {compile,example} from './spec.mjs'
const [input,output,option,designPath,...extra]=process.argv.slice(2)
try {
 if(!input||!output||extra.length||(option!==undefined&&(option!=='--design'||!designPath)))throw Error('Usage: node cli.mjs input.json|--example NEW_OUTPUT_DIR [--design DESIGN.md]')
 const raw=input==='--example'?null:readFileSync(input)
 if(raw&&raw.length>32768)throw Error('Spec size limit exceeded')
 const result=compile(raw?JSON.parse(raw.toString('utf8')):example)
 if(!result.ok)throw Error(JSON.stringify(result.diagnostics))
 if(designPath){
  const {compileDesign}=await import('./design-contract.mjs')
  const source=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(designPath))
  const {dtcg,...theme}=compileDesign(source)
  result.artifacts['pac.theme.json']=JSON.stringify(theme,null,2)+'\n'
  result.artifacts['design.tokens.json']=JSON.stringify(dtcg,null,2)+'\n'
 }
 const to=resolve(output)
 mkdirSync(to,{mode:0o700})
 for(const [k,v] of Object.entries(result.artifacts))writeFileSync(resolve(to,k),v,{flag:'wx'})
 console.log(JSON.stringify({ok:true,artifacts:Object.keys(result.artifacts),generatedVectors:result.generatedVectors}))
}catch(e){process.exitCode=1;console.error(JSON.stringify({ok:false,error:e.message}))}
