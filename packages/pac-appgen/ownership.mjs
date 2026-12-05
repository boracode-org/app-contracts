import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const compiledDigest='257c7e58c497f1b4bdaad903b29ebf4295a27c4278faaa55b9073112c4554a73';
const fail=()=>{throw Error('PAC ownership pass integrity check failed');};
const names=['writer_service','field_id','owner_service'];
const codes=['UNKNOWN_ACTION_SERVICE','UNKNOWN_STATE_FIELD','UNKNOWN_STATE_OWNER','FIELD_WRITE_OWNER_MISMATCH'];

// Consume the compiled plan, not the authored contract. This bounded, side-effect-free
// projection is host plumbing; guard order, operands, and outcomes come from PAC.
export function loadOwnershipCheck(bytes) {
 if(!Buffer.isBuffer(bytes)||bytes.length>4096||createHash('sha256').update(bytes).digest('hex')!==compiledDigest)fail();
 const action=JSON.parse(bytes).actions?.check_write;
 if(!names.every(k=>action?.input?.[k]?.type==='integer'&&action.input[k].min===-1&&action.input[k].max===39))fail();
 if(action.checks?.length!==codes.length)fail();
 const operand=node=>{
  if(Number.isSafeInteger(node))return ()=>node;
  if(Array.isArray(node)&&node.length===2&&node[0]==='arg'){
   const index=names.indexOf(node[1]);if(index>=0)return values=>values[index];
  }
  return fail();
 };
 const rules=action.checks.map(({rule,code},index)=>{
  if(code!==codes[index]||!Array.isArray(rule)||rule.length!==3||!['gte','eq'].includes(rule[0]))fail();
  const left=operand(rule[1]),right=operand(rule[2]);
  return {code,pass:rule[0]==='gte'?v=>left(v)>=right(v):v=>left(v)===right(v)};
 });
 return (writer,field,owner)=>{
  const values=[writer,field,owner];
  if(!values.every(x=>Number.isInteger(x)&&x>=-1&&x<=39))fail();
  for(const rule of rules)if(!rule.pass(values))return rule.code;
  return null;
 };
}

function readPinnedOwnership() {
 try {return readFileSync(new URL('ownership.generated.json',import.meta.url));}
 catch {return fail();}
}
export const checkFieldWrite=loadOwnershipCheck(readPinnedOwnership());
