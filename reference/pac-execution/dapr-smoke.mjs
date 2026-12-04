import assert from 'node:assert/strict'
import {frontend,host,memory} from './runtime.mjs'
import {nativeDaprHealth} from './ports.mjs'
const health=nativeDaprHealth(Number(process.argv[2]))
const has=(s,p)=>s.permissionSet.includes(p)
const h=host({authorityId:'one',store:memory(),allowed:has,health})
const base={authorityId:'one',mode:'connected',device:memory(),hostPort:h,allowed:has}
const ok=frontend({...base,session:{subject:'reader',scope:'fixture',permissionSet:['inspect']}})
const no=frontend({...base,session:{subject:'reader',scope:'fixture',permissionSet:[]}})
const requested={operation:'runtime.health',input:{}}
assert.deepEqual(await ok.invoke(requested),{state:'completed',operation:'runtime.health',requestId:null,result:{ready:true}})
assert.equal((await no.invoke(requested)).state,'denied')
assert.equal((await ok.invoke({operation:'runtime.health',input:{path:'/v1.0/secrets/store/token'}})).state,'invalid')
assert.equal((await ok.invoke({operation:'secrets.get',input:{}})).state,'invalid')
console.log(JSON.stringify({realDaprEmbeddedHealth204:true,pacAllowed:true,missingCapabilityDenied:true,routeInjectionRejected:true,rawSecretsUnavailable:true}))
