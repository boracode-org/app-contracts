const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('pacDesktop',{
 snapshot:()=>ipcRenderer.invoke('pac:snapshot'),
 connect:url=>ipcRenderer.invoke('pac:connect',url),
 catalog:()=>ipcRenderer.invoke('pac:catalog'),
 install:(reference,digest)=>ipcRenderer.invoke('pac:install',reference,digest),
 run:(reference,input,source)=>ipcRenderer.invoke('pac:run',reference,input,source)
})
