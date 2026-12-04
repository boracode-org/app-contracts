export const example={schema:'pac.machine/v1',id:'review',initial:'draft',states:['draft','review','approved','declined'],terminal:['approved','declined'],edges:[['draft','submit','review'],['review','approve','approved'],['review','decline','declined']]}
const identifier=/^[a-z][a-z0-9_]{0,31}$/
const key=(s,e)=>s+'\u0000'+e
const cmp=(a,b)=>a<b?-1:a>b?1:0
const fields=['schema','id','initial','states','terminal','edges']
export function lint(x){
 const errors=[], fail=(code,path)=>errors.push({code,path})
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join()!==fields.slice().sort().join()||x.schema!=='pac.machine/v1'){fail('SHAPE','$');return errors}
 const ident=x=>typeof x==='string'&&identifier.test(x)
 if(!ident(x.id))fail('BAD_ID','id')
 if(!ident(x.initial))fail('BAD_ID','initial')
 for(const field of ['states','terminal']){
  if(!Array.isArray(x[field])||x[field].length<1||x[field].length>16||x[field].some(y=>!ident(y))||new Set(x[field]).size!==x[field].length)fail('BAD_STATE_LIST',field)
 }
 if(!Array.isArray(x.edges)||x.edges.length<1||x.edges.length>48||x.edges.some(e=>!Array.isArray(e)||e.length!==3||e.some(z=>!ident(z))))fail('BAD_EDGES','edges')
 if(errors.length)return errors
 const states=new Set(x.states), terminals=new Set(x.terminal), seen=new Set(), reaches=new Set([x.initial])
 if(!states.has(x.initial)||terminals.has(x.initial))fail('BAD_INITIAL','initial')
 for(const t of terminals)if(!states.has(t))fail('UNKNOWN_TERMINAL','terminal.'+t)
 for(let i=0;i<x.edges.length;i++){
  const [s,e,n]=x.edges[i]
  if(!states.has(s)||!states.has(n))fail('UNKNOWN_STATE','edges.'+i)
  if(terminals.has(s))fail('TERMINAL_WRITE','edges.'+i)
  if(seen.has(key(s,e)))fail('NONDETERMINISTIC','edges.'+i)
  seen.add(key(s,e))
 }
 for(let i=0;i<x.states.length;i++)for(const [s,,n] of x.edges)if(reaches.has(s))reaches.add(n)
 for(const s of states)if(!reaches.has(s))fail('UNREACHABLE','states.'+s)
 const live=new Set(terminals)
 for(let i=0;i<x.states.length;i++)for(const [s,,n] of x.edges)if(live.has(n))live.add(s)
 for(const s of states)if(!live.has(s))fail('NO_TERMINAL_PATH','states.'+s)
 return errors
}
function normal(x){
 return {schema:x.schema,id:x.id,initial:x.initial,states:[...x.states].sort(cmp),terminal:[...x.terminal].sort(cmp),edges:x.edges.map(e=>[...e]).sort((a,b)=>cmp(a.join('\u0000'),b.join('\u0000')))}
}
export function simulate(s,state,event){
 return s.edges.find(x=>x[0]===state&&x[1]===event)?.[2]??null
}
function formal(s){
 const q=JSON.stringify
 const set=xs=>'{'+xs.map(x=>q(x)).join(', ')+'}'
 const moves=s.edges.map(([from,event,to])=>'  \\/ /\\ state = '+q(from)+' \\* '+event+'\n     /\\ state\' = '+q(to)+"\n     /\\ sealedAt' = IF sealedAt # \"__none__\" THEN sealedAt ELSE IF state' \\in Terminals THEN state' ELSE \"__none__\"").join('\n')
 return "---- MODULE PacModel ----\nVARIABLES state, sealedAt\nStates == "+set(s.states)+"\nTerminals == "+set(s.terminal)+"\nInit == /\\ state = "+q(s.initial)+"\n        /\\ sealedAt = \"__none__\"\nNext ==\n"+moves+"\n  \\/ UNCHANGED <<state, sealedAt>>\nTypeOK == /\\ state \\in States\n          /\\ sealedAt \\in (Terminals \\cup {\"__none__\"})\nTerminalStable == sealedAt = \"__none__\" \\/ state = sealedAt\n====\n"
}
const json=x=>JSON.stringify(x,null,2)+'\n'
export function compile(x){
 const diagnostics=lint(x)
 if(diagnostics.length)return {ok:false,diagnostics}
 const spec=normal(x), allEvents=[...new Set(spec.edges.map(x=>x[1]))].sort(cmp)
 const bound=spec.states.length*(allEvents.length+1)
 const table=spec.states.flatMap(s=>[...allEvents,'?'].map(e=>[s,e,simulate(spec,s,e)]))
 const artifacts={
 'pac.json':json(spec),
 'machine.mjs':'export const contract = '+JSON.stringify(spec)+';\nexport function step(state,event) { return contract.edges.find(e=>e[0]===state&&e[1]===event)?.[2]??null; }\n',
 'machine.test.mjs':"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {step} from './machine.mjs';\nconst vectors="+JSON.stringify(table)+";\nfor(const [s,e,o] of vectors)test(s+' / '+e,()=>assert.equal(step(s,e),o));\n",
 'PacModel.tla':formal(spec),
 'PacModel.cfg':'INIT Init\nNEXT Next\nINVARIANT TypeOK\nINVARIANT TerminalStable\nCHECK_DEADLOCK FALSE\n',
 'openapi.json':json({openapi:'3.1.0',info:{title:spec.id+' reference machine',version:'0.1.0'},paths:{'/step':{post:{description:'Pure transition; not an authoritative mutation or deployment.',requestBody:{required:true,content:{'application/json':{schema:{type:'object',additionalProperties:false,required:['state','event'],properties:{state:{enum:spec.states},event:{enum:allEvents}}}}}},responses:{200:{description:'Resulting state or null when no transition exists',content:{'application/json':{schema:{anyOf:[{enum:spec.states},{type:'null'}]}}}}}}}}})
 }
 return {ok:true,spec,artifacts,generatedVectors:bound}
}
