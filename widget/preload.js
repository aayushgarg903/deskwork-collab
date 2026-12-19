const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('deskworkWidget',{
  pinState:()=>ipcRenderer.invoke('widget:pin-state'),
  togglePin:()=>ipcRenderer.invoke('widget:pin'),
  openDashboard:()=>ipcRenderer.invoke('widget:open'),
  onPin:callback=>ipcRenderer.on('widget:pin-state',(_event,state)=>callback(state)),
  onRefresh:callback=>ipcRenderer.on('widget:refresh',()=>callback())
});
