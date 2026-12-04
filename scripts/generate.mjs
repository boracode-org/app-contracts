import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {bundles} from '../src/system.mjs';
import {generate} from '../src/api.mjs';
for(const [id,{contract}] of Object.entries(bundles)){
 const root='public/generated'+(id==='ridealong-lab'?'':'/'+id);
 await mkdir(root,{recursive:true});
 const {openapi,graphql,mcp}=generate(contract);
 for(const [f,v] of Object.entries({'openapi.json':openapi,'schema.graphql':graphql,'mcp-tools.json':mcp,[id==='ridealong-lab'?'ridealong.json':'contract.json']:contract}))
  await writeFile(root+'/'+f,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');
}

await copyFile('contracts/evidence-levels.json','public/generated/evidence-levels.json');
