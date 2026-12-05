import {readFileSync} from 'node:fs';
import {seed} from './host.mjs';
const authored=JSON.parse(readFileSync(new URL('semantic.pac.json',import.meta.url),'utf8'));
const artifact=seed(authored);
if(typeof artifact!=='string'||artifact.length>65536)throw Error('Invalid generated compiler artifact');
process.stdout.write(artifact);
