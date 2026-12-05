import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {JSDOM} from 'jsdom'
import {fileURLToPath} from 'node:url'
import {Launcher} from '../catalog.mjs'
import {serve} from '../server.mjs'
import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const sourceFile=fileURLToPath(new URL('./view.jsx',import.meta.url))
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const waitFor=async predicate=>{for(let n=0;n<125;n++){const val=predicate();if(val)return val;await delay(16)}throw Error('Expected desktop render never arrived')}
test('desktop React UI connects, displays digest, installs and renders an offline result',async t=>{
 const {outputFiles}=await build({entryPoints:[sourceFile],bundle:true,write:false,format:'iife',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}})
 const s=await serve({port:0}), l=new Launcher(mkdtempSync(join(tmpdir(),'pac-desktop-test-')))
 const dom=new JSDOM('<html><body><div id="root"></div></body></html>',{url:'https://desktop.test/',runScripts:'outside-only',pretendToBeVisual:true})
 let serverRunning=true
 t.after(async()=>{dom.window.close();l.close();if(serverRunning)await s.close()})
 const w=dom.window
 const call=fn=>async(...params)=>{try{return {ok:true,value:await fn(...params)}}catch(e){return {ok:false,error:e.message}}}
 w.pacDesktop={snapshot:call(()=>({source:l.connection(),installed:l.installed()})),connect:call(url=>l.connect(url)),catalog:call(()=>l.catalog()),install:call((ref,sha,source)=>l.install(ref,sha,source)),run:call((ref,input,src)=>l.run(ref,input,src))}
 w.eval(outputFiles[0].text)
 const find=txt=>[...w.document.querySelectorAll('button')].find(b=>b.textContent===txt&&!b.disabled)
 const value=(field,txt)=>{Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(field,txt);field.dispatchEvent(new w.Event('input',{bubbles:true}))}
 const address=await waitFor(()=>w.document.getElementById('address'))
 value(address,s.url)
 ;(await waitFor(()=>find('Connect'))).click()
 ;(await waitFor(()=>find('Review install'))).click()
 assert.equal((await waitFor(()=>w.document.querySelector('.digest'))).textContent.length,72)
 const confirm=await waitFor(()=>find('Confirm install'))
 assert.ok(confirm.closest('section').textContent.includes(s.url))
 confirm.click()
 await waitFor(()=>find('Installed · 1'))
 assert.equal(l.installed().length,1)
 await s.close();serverRunning=false
 find('Installed · 1').click()
 ;(await waitFor(()=>find('Open'))).click()
 value(await waitFor(()=>w.document.getElementById('sample')),'1.125')
 ;(await waitFor(()=>find('Run locally'))).click()
 assert.equal(JSON.parse((await waitFor(()=>w.document.querySelector('pre'))).textContent).meters,1125)
})
