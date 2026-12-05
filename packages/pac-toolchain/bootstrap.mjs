import {realpath} from 'node:fs/promises';
import {resolve} from 'node:path';
import {boundedFile,diagnostic,loadBoundedJSON} from './common.mjs';
import {emitBundle} from './bundle.mjs';

try {
  const [checkout,out]=process.argv.slice(2);
  if(!checkout||!out||process.argv.length!==4)
    throw Error('Use: node packages/pac-toolchain/bootstrap.mjs <pinned-checkout> <new-output>');
  const repo=await realpath(checkout), key='references/pac-studio/';
  const source=await boundedFile(repo,key+'app.pac.json',131072);
  const scenarios=await boundedFile(repo,key+'scenarios.json',131072);
  const lock=await loadBoundedJSON(repo,key+'compiler-lock.json',65536);
  console.log(JSON.stringify({ok:true,...await emitBundle({repo,source:source.path,scenario:scenarios.path,output:resolve(out),lock})}));
} catch(error) {
  console.log(JSON.stringify({ok:false,diagnostics:[diagnostic(error,'STUDIO_BOOTSTRAP_FAILED')]}));
  process.exitCode=1;
}
