import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {bindSystem,bundles,client} from '../src/system.mjs';
import {verifyScenarios,graphqlInvoker} from '../src/conformance.mjs';
import {compatibility,stable} from '../src/contract.mjs';
import {createServer} from '../src/node-http.mjs';
if(process.argv[2]==='--compare'){
 const [a,b]=await Promise.all(process.argv.slice(3,5).map(p=>readFile(p,'utf8').then(JSON.parse)));
 const issues=compatibility(a,b);
 console.log(JSON.stringify({compatible:issues.length===0,issues},null,2));if(issues.length)process.exitCode=1;
}else{
 const receipts=[];
 for(const bundle of Object.values(bundles)){
  const {contract}=bundle;
  const digest=createHash('sha256').update(stable(contract)).digest('hex');
  const rest=bindSystem(bundle),gql=bindSystem(bundle),node=bindSystem(bundle),server=createServer(node);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  try{
   for(const [runner,invoke] of [['script-fetch',client(rest.fetch,undefined,bundle)],['node-http',client(fetch,base,bundle)],['node-graphql',graphqlInvoker(contract,gql.fetch)]]){
    const steps=await verifyScenarios(contract,invoke);
    receipts.push({app:contract.id,contractVersion:contract.contractVersion,contractSha256:digest,runner,passed:steps.filter(s=>s.passed).length,total:steps.length,steps});
   }
  }finally{await new Promise(done=>server.close(done))}
 }
 const pass=receipts.length>0&&receipts.every(r=>r.total>0&&r.total===r.passed);
 console.log(JSON.stringify({kind:'synthetic-contract-conformance',node:process.version,pass,receipts},null,2));
 if(!pass)process.exitCode=1;
}
