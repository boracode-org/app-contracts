const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const has=(x,k)=>x!=null&&Object.hasOwn(x,k);
const shape=(x,fields)=>record(x)&&Object.keys(x).sort().join()===fields.split(',').sort().join();
const identifier=x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(x);
const list=(x,lo,hi)=>Array.isArray(x)&&x.length>=lo&&x.length<=hi;
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const ops=Object.freeze({
 and:(...args)=>args.every(Boolean),not:x=>!x,eq:(x,y)=>x===y,gte:(x,y)=>x>=y,
 shape,identifier,
 identList:(x,lo,hi,unique)=>list(x,lo,hi)&&x.every(identifier)&&(!unique||new Set(x).size===x.length),
 tuples:(x,lo,hi,n)=>list(x,lo,hi)&&x.every(row=>Array.isArray(row)&&row.length===n&&row.every(identifier)),
 contains:(xs,x)=>xs.includes(x),join:(prefix,value)=>prefix+value,singleton:x=>[x],
 integerRecord:(x,fields,lo,hi)=>shape(x,fields)&&Object.values(x).every(v=>Number.isSafeInteger(v)&&v>=lo&&v<=hi),
 priorTuple:(rows,i,a,b)=>rows.slice(0,i).some(row=>row[0]===a&&row[1]===b),
 concat:(...xs)=>xs.join(''),compact:x=>JSON.stringify(x),pretty:x=>JSON.stringify(x,null,2),
 array:(...xs)=>xs,object:(...pairs)=>Object.fromEntries(pairs),
 entries:x=>Object.entries(x),keysOf:x=>Object.keys(x),fromEntries:xs=>Object.fromEntries(xs),
 appendAll:(a,b)=>a.concat(b),mergeObjects:(a,b)=>({...a,...b}),
 uniqueSort:xs=>[...new Set(xs)].sort(cmp),append:(xs,x)=>[...xs,x],
 flatten:xs=>xs.flat(),joinList:(xs,separator)=>xs.join(separator),size:xs=>xs.length,
 lookupPair:(rows,a,b)=>rows.find(r=>r[0]===a&&r[1]===b)?.[2]??null,
 closure:(edges,seeds,reverse)=>{
  const graph=new Map();
  for(const [s,,n] of edges){
   const [a,b]=reverse?[n,s]:[s,n];if(!graph.has(a))graph.set(a,[]);graph.get(a).push(b);
  }
  const seen=new Set(seeds), queue=[...seen];
  for(let i=0;i<queue.length;i++)for(const n of graph.get(queue[i])??[])if(!seen.has(n)){seen.add(n);queue.push(n);}
  return queue;
 }
});
const arities={and:[1,8],not:[1,1],eq:[2,2],gte:[2,2],shape:[2,2],identifier:[1,1],identList:[4,4],tuples:[4,4],contains:[2,2],join:[2,2],singleton:[1,1],integerRecord:[4,4],priorTuple:[4,4],closure:[3,3],
 concat:[1,32],compact:[1,1],pretty:[1,1],array:[0,32],object:[0,32],
 uniqueSort:[1,1],append:[2,2],flatten:[1,1],joinList:[2,2],size:[1,1],
 lookupPair:[3,3],collect:[2,2],entries:[1,1],keysOf:[1,1],fromEntries:[1,1],appendAll:[2,2],mergeObjects:[2,2],if:[3,3]};
const sorts=Object.freeze({keep:x=>x,sort:x=>[...x].sort(cmp),'sort-tuples':x=>x.map(e=>[...e]).sort((a,b)=>cmp(a.join('\0'),b.join('\0')))});
const order=['schema','id','initial','states','terminal','edges'];
const invalid=()=>{throw Error('INVALID_SEMANTIC_IR');};
const value=x=>typeof x==='boolean'||Number.isSafeInteger(x)||(typeof x==='string'&&x.length<=2048);

function inspect(node,depth=0){
 if(depth>32)return invalid();
 if(value(node))return;
 if(!Array.isArray(node))return invalid();
 const [op,...args]=node;
 if(op==='get'){
  if(args.length<1||args.length>6||!['input','item','index','spec','row','outer','bindings'].includes(args[0])||
    args.slice(1).some(x=>!((typeof x==="string"&&/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(x))||(Number.isInteger(x)&&0<=x&&x<=48))))invalid();
  return;
 }
 if(!has(arities,op)||!list(args,...arities[op]))return invalid();
 for(const arg of args)inspect(arg,depth+1);
}

function inspectChecks(checks,depth=0){
 if(depth>1||!list(checks,1,32))invalid();
 for(const x of checks){
  if(!record(x))invalid();
  if(has(x,'checks')){
   if(!shape(x,'each,checks'))invalid();
   inspect(x.each);inspectChecks(x.checks,depth+1);continue;
  }
  if(Object.keys(x).some(k=>!['code','path','unless','each','halt','barrier'].includes(k))||
   !/^[A-Z][A-Z0-9_]{0,60}$/.test(x.code)||typeof x.code!=='string'||!has(x,'path')||!has(x,'unless')||
   ['halt','barrier'].some(k=>has(x,k)&&x[k]!==true))invalid();
  inspect(x.path);inspect(x.unless);
  if(has(x,'each'))inspect(x.each);
 }
}
function inspectIR(ir){
 if(!shape(ir,'schema,hostAbi,programs,normalization'+(has(ir,'emission')?',emission':''))||
   !shape(ir.programs,'compiler,machine,write')||!shape(ir.normalization,'machine')||
   !shape(ir.normalization.machine,order.join(',')))invalid();
 if(!value(ir.schema)||!value(ir.hostAbi))invalid();
 for(const p of Object.values(ir.programs))inspectChecks(p);
 for(const kind of Object.values(ir.normalization.machine))if(!has(sorts,kind))invalid();
 if(has(ir,'emission')){
  const e=ir.emission;
  const target=['pac.json','machine.mjs','machine.test.mjs','PacModel.tla','PacModel.cfg','openapi.json'];
  if(!shape(e,'bindings,artifacts,count')||!shape(e.artifacts,target.join(','))||!list(e.bindings,0,12))invalid();
  const known=new Set();
  for(const row of e.bindings){
   if(!list(row,2,2)||!identifier(row[0])||known.has(row[0]))invalid();
   known.add(row[0]);inspect(row[1]);
  }
  for(const name of target)inspect(e.artifacts[name]);
  inspect(e.count);
 }
 return ir;
}

function evaluate(node,scope){
 if(scope.budget&&--scope.budget.left<0)throw Error('SEMANTIC_EVAL_BUDGET');
 if(!Array.isArray(node))return node;
 const [op,...args]=node;
 if(op==='get')return args.reduce((x,k)=>has(x,k)?x[k]:undefined,scope);
 if(op==='if')return evaluate(evaluate(args[0],scope)?args[1]:args[2],scope);
 if(op==='collect'){
  const rows=evaluate(args[0],scope);
  if(!list(rows,0,64))return invalid();
  return rows.map(row=>evaluate(args[1],{...scope,outer:scope.row,row}));
 }
 if(op==='and')return args.every(x=>evaluate(x,scope));
 return ops[op](...args.map(x=>evaluate(x,scope)));
}
function decisions(rules,input){
 const diagnostics=[];
 function run(checks,scope){
  for(const x of checks){
   const guard=s=>{
    if(!evaluate(x.unless,s)){
     const path=evaluate(x.path,s);
     if(typeof path!=='string')return invalid();
     diagnostics.push({code:x.code,path});
     if(x.halt)return false;
    }
    return !x.barrier||diagnostics.length===0;
   };
   if(has(x,'each')){
    const rows=evaluate(x.each,scope);
    if(!list(rows,0,48))return invalid();
    for(const [index,item] of rows.entries()){
     const s={...scope,index,item};
     if(!(x.checks?run(x.checks,s):guard(s)))return false;
    }
   } else if(!guard(scope))return false;
  }
  return true;
 }
 run(rules,{input,budget:{left:50000}});
 return diagnostics;
}
function canonical(x){
 if(Array.isArray(x))return x.map(canonical);
 if(record(x))return Object.fromEntries(Object.keys(x).sort(cmp).map(k=>[k,canonical(x[k])]));
 return x;
}
const output=ir=>'import {instantiate} from "./host.mjs";\nexport default instantiate('+JSON.stringify(canonical(ir))+');\n';

export function seed(ir){
 inspectIR(ir);
 return instantiate(ir).lower(ir).artifact;
}
export function instantiate(ir){
 inspectIR(ir);
 function normalize(input){
  const diagnostics=decisions(ir.programs.machine,input);
  if(diagnostics.length)return {ok:false,diagnostics};
  return {ok:true,spec:Object.fromEntries(order.map(k=>[k,sorts[ir.normalization.machine[k]](input[k])]))};
 }
 return Object.freeze({
  lower(candidate){
   const diagnostics=decisions(ir.programs.compiler,candidate);
   if(diagnostics.length)return {ok:false,diagnostics};
   inspectIR(candidate);
   return {ok:true,artifact:output(candidate)};
  },
  lintMachine(input){return decisions(ir.programs.machine,input);},
  compileMachine:normalize,
  emitMachine(input){
   const result=normalize(input);
   if(!result.ok)return result;
   if(!ir.emission)throw Error('SEMANTIC_EMISSION_NOT_DECLARED');
   const {emission}=ir,scope={spec:result.spec,bindings:Object.create(null),budget:{left:50000}};
   for(const [name,expr] of emission.bindings)scope.bindings[name]=evaluate(expr,scope);
   const artifacts={};
   for(const path of ['pac.json','machine.mjs','machine.test.mjs','PacModel.tla','PacModel.cfg','openapi.json']){
    const output=evaluate(emission.artifacts[path],scope);
    if(typeof output!=='string'||output.length>65536)throw Error('SEMANTIC_ARTIFACT_BUDGET');
    artifacts[path]=output;
   }
   return {...result,artifacts,generatedVectors:evaluate(emission.count,scope)};
  },
  lintWrite(input){return decisions(ir.programs.write,input);}
 });
}

// Standalone target sets share the machine stage's bounded expression interpreter.
export function createTargetRenderer(policy,schema,names){
 if(!shape(policy,'schema,bindings,artifacts')||policy.schema!==schema||
   !shape(policy.artifacts,names.join(','))||!list(policy.bindings,0,12))invalid();
 const declared=new Set();
 for(const row of policy.bindings){
  if(!list(row,2,2)||!identifier(row[0])||declared.has(row[0]))invalid();
  declared.add(row[0]);inspect(row[1]);
 }
 for(const name of names)inspect(policy.artifacts[name]);
 return input=>{
  const scope={input,bindings:Object.create(null),budget:{left:300000}};
  for(const [key,expr] of policy.bindings)scope.bindings[key]=evaluate(expr,scope);
  return Object.fromEntries(names.map(name=>{
   const artifact=evaluate(policy.artifacts[name],scope);
   if(typeof artifact!=='string'||artifact.length>2*1024*1024)throw Error('SEMANTIC_ARTIFACT_BUDGET');
   return [name,artifact];
  }));
 };
}
