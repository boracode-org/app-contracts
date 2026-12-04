const object=(properties)=>({type:'object',required:Object.keys(properties),additionalProperties:false,properties})
const string=(maxLength)=>({type:'string',minLength:1,maxLength,pattern:'\\S'})
const op=(kind,permission,execution,input,result,description)=>({kind,permission,execution,input,result,description})
export const id='pac.reference-board/v0.1'
export const operations=Object.freeze({
 'board.preview':op('query','read','portable',object({text:string(120)}),object({preview:string(120)}),'Normalize text without a network or side effect.'),
 'board.saveDraft':op('command','write','device',object({text:string(120)}),object({saved:{type:'boolean'}}),'Save a durable device-local draft. Not published or synchronized.'),
 'board.publish':op('command','publish','authority',object({text:string(120)}),object({published:{type:'boolean'}}),'Commit a board item at the selected authority and enqueue a synthetic effect receipt.'),
 'runtime.health':op('query','inspect','host-only',object({}),object({ready:{type:'boolean'}}),'Read a minimal readiness signal through the trusted Dapr host adapter.')
})
export const discover=(permissions,catalog=operations,contractId=id)=>({id:contractId,operations:Object.entries(catalog).filter(([,v])=>permissions.has(v.permission)).map(([name,v])=>({name,...v,requestIdRequired:v.kind==='command',mayQueue:v.execution==='authority',unavailableIsNotSuccess:true})),receiptStates:['completed','local-saved','confirmed','queued','uncertain','unresolved','denied','unavailable','conflict','invalid']})
export function valid(schema, value) {
 if(schema.type==='object')return !!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===schema.required.length && schema.required.every(k=>Object.hasOwn(value,k)&&valid(schema.properties[k],value[k]))
 if(schema.type==='boolean')return typeof value==='boolean'
 if(schema.type!=='string'||typeof value!=='string'||!value.isWellFormed())return false
 const len=[...value].length
 return len>=(schema.minLength??0)&&len<=(schema.maxLength??Infinity)&&(!schema.pattern||new RegExp(schema.pattern,'u').test(value))
}

export const board={
 id,operations,
 portable:{'board.preview':(r)=>({preview:r.input.text.trim().replace(/\s+/g,' ')})},
 device:{'board.saveDraft':(r,s,k)=>{s.drafts[k]=r.input.text;return {saved:true}}},
 authority:{'board.publish':(r,s,k)=>{s.items[k]=r.input.text;s.outbox[k]={kind:'fixture.published'};return {published:true}}}
}
