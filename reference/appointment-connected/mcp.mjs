import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js'
const base=process.env.PAC_CONNECTED_URL
const key=process.env.PAC_FIXTURE_TOKEN
if(!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(base??'')||!/^[a-f0-9]{48}$/.test(key??''))throw Error('Only the explicit loopback fixture is supported')
const service=new Server({name:'pac-connected-appointment-read-only',version:'0.1.0'},{capabilities:{tools:{}}})
service.setRequestHandler(ListToolsRequestSchema,()=>({tools:[{name:'read_appointment',description:'Read a synthetic appointment case and current version. No writes are available.',inputSchema:{type:'object',properties:{caseId:{type:'string',enum:['case_a','case_b']}},required:['caseId'],additionalProperties:false}}]}))
service.setRequestHandler(CallToolRequestSchema,async r=>{
 const arg=r.params.arguments
 if(r.params.name!=='read_appointment'||!arg||Object.keys(arg).join(',')!=='caseId'||!['case_a','case_b'].includes(arg.caseId)){
  return {isError:true,content:[{type:'text',text:'Unsupported operation or case'}]}
 }
 const result=await fetch(base+'/api/state?case='+arg.caseId,{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(3500)})
 const state=await result.json()
 return {isError:!result.ok,content:[{type:'text',text:JSON.stringify(state)}]}
})
await service.connect(new StdioServerTransport())
