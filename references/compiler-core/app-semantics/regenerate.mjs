import {readFileSync} from 'node:fs';
import {createValidator} from '../../../packages/pac-appgen/app-semantics/host.mjs';
const policy=JSON.parse(readFileSync(new URL('semantics.pac.json',import.meta.url),'utf8'));
createValidator(policy);
process.stdout.write('import {createValidator} from "./host.mjs";\nexport const engine=createValidator('+JSON.stringify(policy)+');\n');
