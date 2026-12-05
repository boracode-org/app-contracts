import {readFileSync} from 'node:fs';
import {createTargetRenderer} from '../../../packages/pac-compiler/machine/host.mjs';
const policy=JSON.parse(readFileSync(new URL('query-emission.pac.json',import.meta.url),'utf8'));
if(Object.keys(policy).sort().join()!=='envelope,operation')throw Error('Invalid query emission policy');
const specs=[
 ['renderQueryEnvelope',policy.envelope,'pac.query-envelope-compiler/v1',['query-envelope.json']],
 ['renderQueryOperation',policy.operation,'pac.query-operation-compiler/v1',['query-operation.json']]
];
process.stdout.write('import {createTargetRenderer} from "../machine/host.mjs";\n');
for(const [name,contract,schema,names] of specs){
 createTargetRenderer(contract,schema,names);
 process.stdout.write('export const '+name+'=createTargetRenderer('+JSON.stringify(contract)+','+JSON.stringify(schema)+','+JSON.stringify(names)+');\n');
}
