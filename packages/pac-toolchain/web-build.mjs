import {readFile,writeFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {boundedFile,digest,exact,fail,has,json,loadBoundedJSON,parseJSON} from './common.mjs';
const here=fileURLToPath(new URL('./',import.meta.url));
const copyKeys=['brand','title','intro','project','source','busy','idle','diagnostics','receipt','artifacts','draftOnly'];
const text=x=>typeof x==='string'&&x.isWellFormed()&&x.trim()&&x.length<=240;
export async function emitWeb(repo,output,operations,manifest){
 const prefix='references/pac-studio/';
 const book=await loadBoundedJSON(repo,prefix+'workbench.pac.json',65536);
 if(!exact(book,['schema','imports'])||book.schema!=='pac.workbench-compose/v1'||!Array.isArray(book.imports)||
   book.imports.map(x=>x.path).join('/')!=='app.pac.json/workbench-view.json/DESIGN.md')
   throw fail('WORKBENCH_CONTRACT','Expected the authored workbench composition.');
 const files=Object.fromEntries(await Promise.all(book.imports.map(async item=>{
  if(!exact(item,['path','sha256']))throw fail('WORKBENCH_CONTRACT','Invalid workbench import.');
  const file=await boundedFile(repo,prefix+item.path,131072);
  if(digest(file.data)!==item.sha256)throw fail('WORKBENCH_CONTRACT','A workbench import does not match its authored pin.');
  return [item.path,file.data];
 })));
 const p=parseJSON(files['workbench-view.json']);
 if(!exact(p,['schema','input','layout','actions','focus','labels'])||p.schema!=='pac.workbench-view/v1'||
   !exact(p.input,['maxBytes','format','editing'])||p.input.format!=='json'||!Number.isInteger(p.input.maxBytes)||
   p.input.maxBytes<128||p.input.maxBytes>131072||!Array.isArray(p.input.editing)||p.input.editing.length>8||
   p.input.editing.some(x=>typeof x!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(x))||
   !exact(p.layout,['breakpoint'])||!Number.isInteger(p.layout.breakpoint)||p.layout.breakpoint<600||p.layout.breakpoint>1050||
   !exact(p.labels,copyKeys)||!Object.values(p.labels).every(text)||
   !exact(p.focus,['initial','onError','onSuccess'])||p.focus.initial!=='source'||p.focus.onError!=='diagnostics'||p.focus.onSuccess!=='receipt'||
   !exact(p.actions,['validate','run'])||!Object.values(p.actions).every(x=>has(operations.operations,x))||
   operations.operations[p.actions.validate].adapter!=='validate_pac'||operations.operations[p.actions.run].adapter!=='inspect_pac')
   throw fail('WORKBENCH_CONTRACT','Workbench input, layout, focus or action binding is invalid.');
 const plan={...p,workflow:manifest.composition.rootSha256,design:digest(files['DESIGN.md']),catalogRoot:digest(files['app.pac.json']),
   actions:Object.fromEntries(Object.entries(p.actions).map(([key,id])=>[key,{id,label:operations.operations[id].label}]))};
 const {compileDesign}=await import(pathToFileURL(join(repo,'packages/pac-compiler/design-contract.mjs')));
 const theme=compileDesign(new TextDecoder('utf-8',{fatal:true}).decode(files['DESIGN.md']));
 const vars=theme.roles.panel,b=theme.roles['button-primary'];
 const css=':root{--surface:'+vars.background+';--ink:'+vars.color+';--accent:'+b.background+
   ';--on-accent:'+b.color+';--radius:'+theme.radiusPx+'px;--space:'+theme.spacingPx+'px}'+
   '@media(max-width:'+p.layout.breakpoint+'px){.workbench{grid-template-columns:minmax(0,1fr)!important}}\n';
 const esbuild=await import(pathToFileURL(await realpath(join(repo,'node_modules/esbuild/lib/main.js'))));
 const built=await esbuild.build({stdin:{contents:await readFile(join(here,'studio-web.jsx'),'utf8'),sourcefile:'studio-web.mjs',resolveDir:repo,loader:'jsx'},nodePaths:[join(repo,'node_modules')],
   bundle:true,minify:true,legalComments:'none',format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"production"'},
   write:false,logLevel:'silent'});
 await Promise.all([
   writeFile(join(output,'workbench-plan.json'),json(plan),{flag:'wx'}),
   writeFile(join(output,'workbench.css'),css+await readFile(join(here,'studio-web.css'),'utf8'),{flag:'wx'}),
   writeFile(join(output,'workbench.js'),built.outputFiles[0].contents,{flag:'wx'}),
   writeFile(join(output,'workbench.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PAC Studio</title><link rel="stylesheet" href="/workbench.css"><div id="workbench-root"></div><script defer src="/workbench.js"></script></html>\n',{flag:'wx'})
 ]);
}
