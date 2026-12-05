import {readFileSync} from 'node:fs';
import {createTargetRenderer} from '../../../packages/pac-compiler/machine/host.mjs';
const policy=JSON.parse(readFileSync(new URL('emission.pac.json',import.meta.url),'utf8'));
const names=['openapi.json','mcp-tools.json','events.json'];
createTargetRenderer(policy,'pac.app-emission-compiler/v1',names);
process.stdout.write('import {createTargetRenderer} from "../../pac-compiler/machine/host.mjs";\nexport const renderApp=createTargetRenderer('+JSON.stringify(policy)+',"pac.app-emission-compiler/v1",'+JSON.stringify(names)+');\n');
