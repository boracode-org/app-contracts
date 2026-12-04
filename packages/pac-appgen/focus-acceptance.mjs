import {readFile,writeFile,cp,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const origin=fileURLToPath(new URL('../../examples/commerce-checkout/',import.meta.url))
const out=await mkdtemp(join(tmpdir(),'pac-focus-variant-')), source=join(out,'source'), dist=join(out,'dist')
await cp(origin,source,{recursive:true})
const viewFile=join(source,'contracts','storefront.json'),rootFile=join(source,'product.pac.json')
const view=JSON.parse(await readFile(viewFile,'utf8')), root=JSON.parse(await readFile(rootFile,'utf8'))
view.product.interaction.focus.navigation='content'
view.product.interaction.motionMs=260
const bytes=JSON.stringify(view,null,2)+'\n'
await writeFile(viewFile,bytes)
root.imports.find(x=>x.path==='contracts/storefront.json').sha256=createHash('sha256').update(bytes).digest('hex')
await writeFile(rootFile,JSON.stringify(root,null,2)+'\n')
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
 await page.getByRole('button',{name:'The Wayfarer 28',exact:true}).click()
 await page.waitForFunction(()=>document.activeElement?.id==='content')
 assert.equal(await page.locator('.route').evaluate(e=>getComputedStyle(e).animationDuration),'0.26s')
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.getByRole('button',{name:'Shop',exact:true}).click()
 assert.equal(await page.locator('.route').evaluate(e=>getComputedStyle(e).animationName),'none')
 console.log(JSON.stringify({changedOnlyContractAndPin:true,focusMovedToContent:true,transitionDurationMs:260,reducedMotionStillStopsAnimation:true}))
}finally{await b?.close();s.close()}
