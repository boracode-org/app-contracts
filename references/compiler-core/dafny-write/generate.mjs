import {fileURLToPath} from 'node:url';
import {compose} from '../../../packages/pac-appgen/compose.mjs';
import {compileApp} from '../../../packages/pac-appgen/compile.mjs';

const {app}=await compose(fileURLToPath(new URL('../../../examples/commerce-checkout/product.pac.json',import.meta.url)));
const {plan}=compileApp(app);
const action=plan.actions.reserve;
if(Object.keys(action.input).length || plan.fields.paid.type!=='boolean')throw Error('Unsupported proof scope');
const fields=Object.entries(plan.fields), roles=Object.keys(plan.roles);
const id=k=>'f_'+k, get=k=>'before.'+id(k);
const types={boolean:'bool',integer:'int'};
const operators={eq:'==',or:'||',gt:'>',gte:'>=',add:'+',sub:'-'};
function expr(x){
 if(typeof x==='boolean'||Number.isSafeInteger(x))return String(x);
 const [op,l,r]=x;
 if(op==='field')return get(l);
 if(!Object.hasOwn(operators,op))throw Error('Unsupported proof expression');
 return '('+expr(l)+' '+operators[op]+' '+expr(r)+')';
}
const has=k=>Object.hasOwn(action.set,k);
const params=fields.map(([k,f])=>id(k)+': '+types[f.type]).join(', ');
const condition=[ '('+action.roles.map(k=>'role == R_'+k).join(' || ')+')',
 ...action.checks.map(g=>expr(g.rule)),
 ...fields.filter(([k,f])=>has(k)&&f.type==='integer').map(([k,f])=>f.min+' <= '+expr(action.set[k])+' && '+expr(action.set[k])+' <= '+f.max)
 ].join(' &&\n    ');
const mutant=process.argv[2]??'clean';
if(!['clean','allowed','denied','rounded'].includes(mutant))throw Error('unknown control');
function snapshot(corrupt){
 return 'Snapshot('+fields.map(([k])=>k==='paid'&&corrupt?'!'+get(k):corrupt==='denied'?get(k):has(k)?expr(action.set[k]):get(k)).join(', ')+')';
}
console.log(`// Generated from the composed commerce-checkout reserve action.
datatype Snapshot = Snapshot(${params})
datatype Role = ${roles.map(k=>'R_'+k).join(' | ')}
predicate Allowed(before: Snapshot, role: Role)
{
    ${condition}
}
method Apply(before: Snapshot, role: Role) returns (after: Snapshot, accepted: bool)
  ensures accepted == Allowed(before, role)
  ensures !accepted ==> after == before
${fields.map(([k])=>'  ensures accepted ==> after.'+id(k)+' == '+(has(k)?expr(action.set[k]):get(k))).join('\n')}
{
  if Allowed(before, role) {
    after := ${snapshot(mutant==='allowed')};
    accepted := true;
  } else {
    after := ${mutant==='denied'?snapshot('denied'):'before'};
    accepted := false;
  }
}
lemma ExactArithmetic()
  ensures (${mutant==='rounded'?'9007199254740992':'9007199254740993'} - 9007199254740991) == 2
{}
`);
