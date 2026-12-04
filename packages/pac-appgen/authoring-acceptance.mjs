import {readFile,writeFile,cp,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {interview,propose} from './author-storefront.mjs'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const origin=fileURLToPath(new URL('../../examples/commerce-checkout/',import.meta.url))
const out=await mkdtemp(join(tmpdir(),'pac-focus-variant-')), source=join(out,'source'), dist=join(out,'dist')
await cp(origin,source,{recursive:true})
const rootFile=join(source,'product.pac.json')
const {baseSha256}=await interview(rootFile)
const answers={schema:'pac.storefront.answers/v1',baseSha256,
 identity:{brand:'Ridge Outfitters',hero:'Go a little further.',tagline:'Equipment built for everyday adventures.'},
 design:{background:'#e8eef4',paper:'#ffffff',ink:'#152c40',accent:'#153858'},
 presentation:{typography:'system',cardRadius:26,collectionGap:30,heroArt:'text_only',collectionHeading:'Built for the next mile'},
 interaction:{motionMs:260,navigationFocus:'content'}}
const draft=await propose(rootFile,answers)
assert.deepEqual(await propose(rootFile,answers),draft,'authoring must be deterministic')
assert.equal((await interview(rootFile)).baseSha256,baseSha256,'drafting must not modify the source')
for(const [change,message] of [
 [a=>a.baseSha256='0'.repeat(64),/stale authoring/],
 [a=>a.design.accent='#ffffff',/contrast/],
 [a=>a.presentation.cardRadius='calc(6px)',/layout values/],
 [a=>a.interaction.navigationFocus='credential',/invalid interaction/],
 [a=>a.network=true,/unsupported answers/]
]){
 const bad=structuredClone(answers);change(bad);await assert.rejects(propose(rootFile,bad),message)
}
for(const f of draft.files)await writeFile(join(source,f.path),f.content)
await new Promise((yes,no)=>{
 const child=spawn(process.execPath,[fileURLToPath(new URL('./build.mjs',import.meta.url)),rootFile,join(source,'scenarios.json'),dist],{stdio:['ignore','ignore','inherit']})
 child.once('error',no);child.once('exit',code=>code===0?yes():no(Error('Variant build failed')))
})
const {PAC_PLAYWRIGHT_MODULE,PAC_CHROMIUM}=process.env
if(!PAC_PLAYWRIGHT_MODULE||!PAC_CHROMIUM)throw Error('Browser runner required')
const {chromium}=await import(pathToFileURL(resolve(PAC_PLAYWRIGHT_MODULE)))
const s=createServer(async(req,res)=>{
 const f=({'/':['index.html','text/html'],'/storefront.js':['storefront.js','text/javascript'],'/storefront.css':['storefront.css','text/css']})[req.url]
 if(!f)return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':f[1]}).end(await readFile(join(dist,f[0])))
})
let b
try{
 await new Promise(yes=>s.listen(0,'127.0.0.1',yes))
 b=await chromium.launch({executablePath:PAC_CHROMIUM,args:['--disable-gpu']})
 const page=await b.newPage({viewport:{width:390,height:844}})
 await page.goto('http://127.0.0.1:'+s.address().port)
 await page.getByRole('heading',{name:'Go a little further.'}).waitFor()
 await page.getByRole('heading',{name:'Built for the next mile'}).waitFor()
 assert.equal(await page.locator('.hero svg').count(),0)
 assert.equal(await page.locator('.products').evaluate(e=>getComputedStyle(e).gap),'30px')
 assert.equal(await page.locator('.products article').first().evaluate(e=>getComputedStyle(e).borderRadius),'26px')
 assert.match(await page.locator('h1').evaluate(e=>getComputedStyle(e).fontFamily),/system-ui/)
 assert.equal(await page.locator('.shop').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(232, 238, 244)')
 await page.getByRole('button',{name:'The Wayfarer 28',exact:true}).click()
 await page.waitForFunction(()=>document.activeElement?.id==='content')
 assert.equal(await page.locator('.route').evaluate(e=>getComputedStyle(e).animationDuration),'0.26s')
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.getByRole('button',{name:'Shop',exact:true}).click()
 assert.equal(await page.locator('.route').evaluate(e=>getComputedStyle(e).animationName),'none')
 const desktop=await b.newPage({viewport:{width:1280,height:900}})
 await desktop.goto('http://127.0.0.1:'+s.address().port)
 await desktop.getByRole('heading',{name:'Go a little further.'}).waitFor()
 assert.equal(await desktop.locator('.products').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').filter(x=>parseFloat(x)>0).length),3)
 assert.equal(await page.locator('.products').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').filter(x=>parseFloat(x)>0).length),1)
 if(process.env.PAC_AUTHORING_SCREENSHOT)await page.screenshot({path:process.env.PAC_AUTHORING_SCREENSHOT,fullPage:true})
 console.log(JSON.stringify({changedOnlyContractAndPin:true,identicalInputsIdenticalDraft:true,negativeCases:5,focusMovedToContent:true,transitionDurationMs:260,reducedMotionStillStopsAnimation:true,desktopColumns:3,mobileColumns:1,productProof:'contract-authored storefront presentation; not full retail functionality'}))
}finally{await b?.close();s.close()}
