import {compile,lint,example} from './spec.mjs'
export const instructions=brief=>`You are a PAC spec author. Output one JSON object only, no markdown. Use lowercase identifiers. Each edge is [from,event,to]. Terminal states have no outgoing edges and all states are reachable. Format sample: ${JSON.stringify(example)}. The sample is only formatting. Build the user machine, not necessarily the sample. User requirements: ${brief}\nJSON:`
function proposal(text){
 if(typeof text!=='string'||text.length>4096)throw Error('MODEL_OUTPUT_LIMIT')
 const clean=text.trim()
 if(clean.startsWith('{')&&clean.endsWith('}'))return JSON.parse(clean)
 const m=clean.match(/^\x60\x60\x60(?:json)?\s*([\s\S]+?)\s*\x60\x60\x60$/)
 if(!m)throw Error('MODEL_OUTPUT_FORMAT')
 return JSON.parse(m[1])
}
// The model proposes data. The host owns dispatch and never evaluates model code.
export async function runDraft(brief, generate) {
 if(typeof brief!=='string'||!brief.trim()||brief.length>1000)throw Error('BRIEF_LIMIT')
 const trace=[]
 let errors=[]
 for(let attempt=0;attempt<2;attempt++){
   const prompt=instructions(brief)+(attempt?' Repair these prior diagnostics: '+JSON.stringify(errors).slice(0,300):'')
   let raw
   try{raw=await generate(prompt)}catch(e){return {ok:false,diagnostics:[{code:'MODEL_RUNTIME',path:'$'}],trace}}
   try{
    const s=proposal(raw);trace.push({tool:'proposeSpec',received:true,attempt:attempt+1})
    errors=lint(s);trace.push({tool:'lintSpec',ok:!errors.length,diagnostics:errors})
    if(!errors.length){const out=compile(s);trace.push({tool:'compileSpec',ok:out.ok});return {...out,trace}}
   }catch{errors=[{code:'MODEL_OUTPUT_FORMAT',path:'$'}];trace.push({tool:'lintSpec',ok:false,diagnostics:errors})}
 }
 return {ok:false,diagnostics:errors,trace}
}
