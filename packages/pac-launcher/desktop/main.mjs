import {app,BrowserWindow,ipcMain} from 'electron'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {Launcher} from '../catalog.mjs'

const renderer=fileURLToPath(new URL('../desktop-dist/index.html',import.meta.url))
const preload=fileURLToPath(new URL('./preload.cjs',import.meta.url))
const here=pathToFileURL(renderer).href
let launcher
function handle(name,fn){
 ipcMain.handle('pac:'+name,async(event,...args)=>{
   if(event.senderFrame?.url!==here||event.senderFrame?.parent)throw Error('Untrusted desktop caller')
   try{return {ok:true,value:await fn(...args)}}catch(e){return {ok:false,error:e.message}}
 })
}
function window(){
 const w=new BrowserWindow({title:'PAC Launcher',width:1040,height:740,minWidth:680,minHeight:570,show:false,backgroundColor:'#f4f6f9',webPreferences:{preload,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:false}})
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 w.webContents.on('will-navigate',event=>event.preventDefault())
 w.webContents.session.setPermissionRequestHandler((_wc,_permission,answer)=>answer(false))
 w.webContents.session.setPermissionCheckHandler(()=>false)
 w.once('ready-to-show',()=>w.show())
 void w.loadFile(renderer)
}
app.whenReady().then(()=>{
 app.setName('PAC Launcher')
 launcher=new Launcher(process.env.PAC_HOME??join(app.getPath('userData'),'pac'))
 handle('snapshot',()=>({source:launcher.connection(),installed:launcher.installed()}))
 handle('connect',url=>launcher.connect(url))
 handle('catalog',()=>launcher.catalog())
 handle('install',(selection,digest,source)=>launcher.install(selection,digest,source))
 handle('run',(selection,input,source)=>launcher.run(selection,input,source))
 window()
 app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)window()})
})
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()})
app.on('will-quit',()=>launcher?.close())
