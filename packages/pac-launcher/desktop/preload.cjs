const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('pacDesktop',{
 snapshot:()=>ipcRenderer.invoke('pac:snapshot'),
 connect:url=>ipcRenderer.invoke('pac:connect',url),
 catalog:()=>ipcRenderer.invoke('pac:catalog'),
 install:(reference,digest,source)=>ipcRenderer.invoke('pac:install',reference,digest,source),
 run:(reference,input,source)=>ipcRenderer.invoke('pac:run',reference,input,source)
})
