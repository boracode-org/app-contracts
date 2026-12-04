import {app,BrowserWindow} from 'electron'
import {writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {serve} from '../server.mjs'
if(!process.env.PAC_HOME)throw Error('Set PAC_HOME to a disposable fixture path')
async function smoke(){
const srv=await serve({port:4316})
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const until=async(fn)=>{for(let i=0;i<140;i++){const x=await fn();if(x)return x;await delay(45)}throw Error('Timed out waiting for desktop evidence')}
try{
 await import('./main.mjs')
 await app.whenReady()
 const win=await until(()=>BrowserWindow.getAllWindows()[0])
 await until(async()=>await win.webContents.executeJavaScript("Boolean(window.pacDesktop && document.querySelector('h1'))"))
 const prefs=win.webContents.getLastWebPreferences()
 assert.equal(prefs.sandbox,true);assert.equal(prefs.contextIsolation,true);assert.equal(prefs.nodeIntegration,false)
 const click=async text=>await win.webContents.executeJavaScript(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===${JSON.stringify(text)}&&!x.disabled);if(b)b.click();return !!b})()`)
 await until(()=>click('Connect'))
 await until(()=>click('Review install'))
 await until(()=>click('Confirm install'))
 await until(async()=>await win.webContents.executeJavaScript("document.body.innerText.includes('Installed · 1')"))
 const snap=await win.webContents.executeJavaScript('window.pacDesktop.snapshot()')
 assert.equal(snap.value.installed[0].id,'unit-converter')
 await until(async()=>await win.webContents.executeJavaScript("(()=>{const card=[...document.querySelectorAll('article')].find(x=>x.innerText.includes('Text Preview Agent'));const b=card?.querySelector('button');if(b&&!b.disabled){b.click();return true}return false})()"))
 await until(()=>click('Confirm install'))
 await until(()=>click('Installed · 2'))
 await srv.close()
 await until(async()=>await win.webContents.executeJavaScript("(()=>{const card=[...document.querySelectorAll('article')].find(x=>x.innerText.includes('Unit Converter'));const b=card?.querySelector('button');if(b&&!b.disabled){b.click();return true}return false})()"))
 await until(async()=>await win.webContents.executeJavaScript("(()=>{const input=document.querySelector('#sample');if(!input)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'1.125');input.dispatchEvent(new Event('input',{bubbles:true}));return true})()"))
 await until(()=>click('Run locally'))
 const answer=await until(async()=>await win.webContents.executeJavaScript("document.querySelector('pre')?.textContent"))
 assert.equal(JSON.parse(answer).meters,1125)
 if(process.env.PAC_SCREENSHOT)await writeFile(process.env.PAC_SCREENSHOT,(await win.capturePage()).toPNG())
 console.log(JSON.stringify({desktop:'Electron '+process.versions.electron,sandboxed:true,uiConnected:true,uiAppInstalled:true,uiAgentInstalled:true,offlineResult:1125}))
 app.exit(0)
}catch(e){console.error(e);app.exit(1)}

}
void smoke().catch(e=>{console.error(e);app.exit(1)})
