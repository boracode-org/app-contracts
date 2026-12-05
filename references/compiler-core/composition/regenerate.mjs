import {readFileSync} from 'node:fs';
import {createComposer} from '../../../packages/pac-appgen/composition/host.mjs';
const bytes=readFileSync(new URL('compose.pac.json',import.meta.url),'utf8');
const policy=JSON.parse(bytes);
createComposer(policy); // reject unsupported or over-budget contracts before emission
process.stdout.write('import {createComposer} from "./host.mjs";\nexport const compose=createComposer('+JSON.stringify(policy)+');\n');
