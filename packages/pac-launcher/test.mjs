import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {Launcher,baseURL,discover,sha256} from './catalog.mjs'
import {serve,publishedFiles,seed} from './server.mjs'
const exec=promisify(execFile)
const home=()=>mkdtempSync(join(tmpdir(),'pac-install-test-'))
const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url))
test('real CLI connects, installs app and agent, then uses them after server shuts down',async t=>{
 const s=await serve({port:0})
 const env={...process.env,PAC_HOME:home()}
 const run=async(...args)=>JSON.parse((await exec(process.execPath,[cli,...args],{env,timeout:5000})).stdout)
 const cat=await run('connect',s.url)
 assert.deepEqual(cat.packages.map(p=>p.kind).sort(),['agent','app'])
 const [app,agent]=cat.packages
 assert.equal((await run('install',app.id+'@'+app.version,app.sha256,cat.source)).status,'installed')
 assert.equal((await run('install',app.id+'@'+app.version,app.sha256,cat.source)).status,'already-installed')
 assert.equal((await run('install',agent.id+'@'+agent.version,agent.sha256,cat.source)).status,'installed')
 await s.close()
 assert.equal((await run('installed')).length,2)
 assert.equal((await run('run','unit-converter@0.1.0','1.125')).result.meters,1125)
 assert.equal((await run('run','text-preview-agent@0.1.0','hi  agent')).result.preview,'hi agent')
})
test('reject mismatched bytes and leave no installed receipt',async t=>{
 const files=publishedFiles()
 files.set('pac/v1/packages/unit-converter/0.1.0.json',Buffer.from('{}'))
 const s=await serve({port:0,files}), l=new Launcher(home())
 t.after(async()=>{l.close();await s.close()})
 const cat=await l.connect(s.url)
 await assert.rejects(l.install('unit-converter@0.1.0',cat.packages[0].sha256,cat.source),/SHA-256/)
 assert.deepEqual(l.installed(),[])
})
test('reject unsupported handler even if catalog digest matches',async t=>{
 const s=await serve({port:0,files:publishedFiles([{...seed[0],entry:'arbitrary.shell'}])}), l=new Launcher(home())
 t.after(async()=>{l.close();await s.close()})
 const cat=await l.connect(s.url)
 await assert.rejects(l.install('unit-converter@0.1.0',cat.packages[0].sha256,cat.source),/capabilities/)
 assert.deepEqual(l.installed(),[])
})
test('reject path traversal, insecure remote URLs and credential-bearing origins',async t=>{
 const files=publishedFiles()
 const index=JSON.parse(files.get('pac/v1/index.json'))
 index.packages[0].path='pac/v1/packages/../../other.json'
 files.set('pac/v1/index.json',Buffer.from(JSON.stringify(index)))
 const s=await serve({port:0,files})
 t.after(()=>s.close())
 await assert.rejects(discover(s.url),/Unsafe artifact/)
 for(const url of ['http://example.com/','http://localhost/','https://u:p@example.com/','https://example.com/?token=x','https://example.com/a%2Fb'])assert.throws(()=>baseURL(url))
})
test('prefix distribution returns matching digest; no silent version rebind after refresh',async t=>{
 const files=publishedFiles(), prefixed=new Map([...files].map(([k,v])=>['app-contracts/'+k,v]))
 const s=await serve({port:0,files:prefixed}), l=new Launcher(home())
 t.after(async()=>{l.close();await s.close()})
 const cat=await l.connect(s.url+'app-contracts')
 const orig=cat.packages[0]
 assert.equal(cat.source,s.url+'app-contracts/')
 await assert.rejects(l.install(orig.id+'@'+orig.version,orig.sha256),/reviewed PAC catalog URL/)
 await assert.rejects(l.install(orig.id+'@'+orig.version,orig.sha256,'https://catalog.example/'),/review installation again/)
 assert.deepEqual(l.installed(),[])
 const receipt=await l.install(orig.id+'@'+orig.version,orig.sha256,cat.source)
 assert.equal(receipt.status,'installed')
 const a='app-contracts/'+orig.path, k='app-contracts/pac/v1/index.json', next=Buffer.from(prefixed.get(a).toString()+' ')
 prefixed.set(a,next)
 const index=JSON.parse(prefixed.get(k));index.packages[0].sha256=sha256(next);prefixed.set(k,Buffer.from(JSON.stringify(index)))
 await assert.rejects(l.install(orig.id+'@'+orig.version,orig.sha256,cat.source),/reviewed digest/)
 await assert.rejects(l.install(orig.id+'@'+orig.version,sha256(next),cat.source),/different bytes/)
 assert.equal(l.installed()[0].sha256,orig.sha256)
})
