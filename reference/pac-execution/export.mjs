import {board,discover} from './contract.mjs'
const scopes=new Set(Object.values(board.operations).map(o=>o.permission))
const manifest=discover(scopes)
const tools=manifest.operations.map(o=>({name:o.name,description:o.description+' Execution: '+o.execution+'.',inputSchema:{type:'object',additionalProperties:false,required:o.requestIdRequired?['input','requestId']:['input'],properties:{input:o.input,requestId:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,80}$'}}},annotations:{readOnlyHint:o.kind==='query'}}))
console.log(JSON.stringify({manifest,mcpToolDefinitions:tools},null,2))
