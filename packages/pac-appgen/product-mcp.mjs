import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {CallToolRequestSchema,ListToolsRequestSchema} from '@modelcontextprotocol/sdk/types.js'
const base=process.env.PAC_APP_URL,token=process.env.PAC_APP_TOKEN
if(!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(base??'')||!/^[a-f0-9]{48}$/.test(token??''))throw Error('Use one explicitly configured loopback PAC host and fixture principal')
async function request(path,body){
 const r=await fetch(base+path,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(3500)})
 return {ok:r.ok,body:await r.json()}
}
const desc=await request('/api/capabilities')
if(!desc.ok)throw Error('Host denied the app capability read')
const empty={type:'object',properties:{},additionalProperties:false}
const tools=[
 {name:'describe_app',description:'Read the generated capability graph filtered to this fixture principal.',inputSchema:empty},
 {name:'read_app_state',description:'Read the synthetic app state.',inputSchema:empty},
]
if(desc.body.mayPropose)tools.push({name:'draft_change',description:'Submit a copy-only draft for review. Cannot approve or apply it.',inputSchema:{type:'object',required:['base','field','value'],properties:{base:{type:'string'},field:{enum:desc.body.editable},value:{type:'string',maxLength:160}},additionalProperties:false}})
const server=new Server({name:'pac-product-agent-surface',version:'0.1.0'},{capabilities:{tools:{}}})
server.setRequestHandler(ListToolsRequestSchema,()=>({tools}))
server.setRequestHandler(CallToolRequestSchema,async r=>{
 const {name,arguments:a}=r.params
 let result={ok:false,body:{code:'TOOL_DENIED'}}
 if(name==='describe_app'&&Object.keys(a??{}).length===0)result=await request('/api/capabilities')
 if(name==='read_app_state'&&Object.keys(a??{}).length===0)result=await request('/api/state')
 if(name==='draft_change'&&desc.body.mayPropose&&a&&Object.keys(a).sort().join()==='base,field,value')result=await request('/api/proposals',a)
 return {isError:!result.ok,content:[{type:'text',text:JSON.stringify(result.body)}]}
})
await server.connect(new StdioServerTransport())
