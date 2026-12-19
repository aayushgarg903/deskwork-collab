const {app,BrowserWindow,Menu,Tray,screen,powerMonitor,ipcMain,shell}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const root=path.resolve(__dirname,'..');
const installedNode=path.join(process.env.ProgramFiles||'C:/Program Files','nodejs','node.exe');
const base='http://127.0.0.1:'+Number(process.env.DESKWORK_PORT||4381);
const widgetUrl=base+'/widget';
const signature={path:process.execPath,args:[__dirname]};
let win,tray,backend,starting,lastError;
let quitting=false;
const verifying=process.argv.includes('--verify-widget');
if(verifying)app.setPath('userData',path.join(process.env.DESKWORK_DATA,'electron'));
function login(enabled){
  if(!verifying)app.setLoginItemSettings({...signature,openAtLogin:enabled});
}
function pinned(){
  return win?.isAlwaysOnTop()||false;
}
function togglePin(){
  win?.setAlwaysOnTop(!pinned());
  win?.webContents.send('widget:pin-state',pinned());
  updateMenu();
  return pinned();
}
function dashboard(){return shell.openExternal(base+'/')}
async function health(){
  try{
    const response=await fetch(base+'/api/home',{redirect:'error',signal:AbortSignal.timeout(800)});
    if(!response.ok)return null;
    const data=await response.json();
    return data.service==='Deskwork'?data:null;
  }catch{return null}
}
async function ensureBackend(){
  if(starting)return starting;
  starting=(async()=>{
    const existing=await health();
    if(existing)return existing;
    lastError=null;
    backend=spawn(process.env.DESKWORK_NODE||(fs.existsSync(installedNode)?installedNode:'node.exe'),[path.join(root,'server.mjs')],{
      cwd:root,windowsHide:true,stdio:'ignore',env:process.env
    });
    backend.once('error',error=>{lastError=error.message});
    for(let attempt=0;attempt<50;attempt++){
      const data=await health();
      if(data)return data;
      if(lastError||backend.exitCode!==null)break;
      await wait(250);
    }
    throw Error(lastError||'Deskwork backend did not start. Check Node.js and the configured port.');
  })().finally(()=>{starting=null});
  return starting;
}
function showError(error){
  void require('electron').dialog.showMessageBox({type:'error',title:'Deskwork',message:error.message});
}
async function restartBackend(){
  const current=await health();
  if(current){
    // Only the process identified by Deskwork's own loopback health response.
    if(!Number.isSafeInteger(current.pid)||current.pid<=0||current.pid===process.pid)throw Error('Invalid backend process.');
    process.kill(current.pid);
    for(let attempt=0;attempt<40 && await health();attempt++)await wait(100);
    if(await health())throw Error('The backend is still shutting down.');
  }
  await ensureBackend();
  win.webContents.send('widget:refresh');
}
function updateMenu(){
  if(!tray)return;
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:'Show / Hide Widget',click:()=>win?.isVisible()?win.hide():win?.show()},
    {label:'Toggle Always on Top',type:'checkbox',checked:pinned(),click:togglePin},
    {label:'Open Full Dashboard',click:()=>dashboard().catch(showError)},
    {label:'Restart Backend',click:()=>restartBackend().catch(showError)},
    {label:'Start at Windows Login',type:'checkbox',checked:!verifying&&app.getLoginItemSettings(signature).openAtLogin,click:item=>{login(item.checked);updateMenu()}},
    {type:'separator'},
    {label:'Quit',click:()=>app.quit()}
  ]));
}
function refreshOnWake(){
  if(!win||win.isDestroyed())return;
  ensureBackend().then(()=>win.webContents.send('widget:refresh')).catch(()=>{
    if(!win.isDestroyed())win.webContents.send('widget:refresh');
  });
}
function createWindow(){
  const {x,y,width,height}=screen.getPrimaryDisplay().workArea;
  const minWidth=Math.min(360,width-32), minHeight=Math.min(520,height-32);
  const w=Math.min(width-32,Math.max(minWidth,Math.round(width*.3)));
  const h=Math.min(height-32,Math.max(minHeight,Math.round(height*.6)));
  win=new BrowserWindow({x:x+width-w-16,y:y+16,width:w,height:h,minWidth,minHeight,
    frame:false,transparent:true,skipTaskbar:true,resizable:true,hasShadow:true,show:false,
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  win.setSize(w,h);
  win.setPosition(x+width-win.getBounds().width-16,y+16);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event,url)=>{if(url!==widgetUrl)event.preventDefault()});
  win.webContents.session.setPermissionRequestHandler((_sender,_permission,callback)=>callback(false));
  win.on('close',event=>{if(!quitting){event.preventDefault();win.hide()}});
  return win;
}
function bind(channel,action){
  ipcMain.handle(channel,event=>{
    if(event.sender!==win?.webContents||event.senderFrame?.url!==widgetUrl)throw Error('Invalid widget frame');
    return action();
  });
}
app.on('before-quit',()=>{quitting=true;if(verifying&&backend?.exitCode===null)backend.kill()});
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',()=>{win?.show();win?.focus()});
  app.whenReady().then(async()=>{
    createWindow();
    tray=new Tray(path.join(__dirname,'deskwork.png'));
    tray.setToolTip('Deskwork');
    tray.on('double-click',()=>win.isVisible()?win.hide():win.show());
    bind('widget:pin',togglePin);
    bind('widget:pin-state',pinned);
    bind('widget:open',dashboard);
    updateMenu();
    powerMonitor.on('resume',refreshOnWake);
    powerMonitor.on('unlock-screen',refreshOnWake);
    await ensureBackend();
    const verification=verifying?require('./verify.cjs')({win,base,backend,powerMonitor,health}):null;
    await win.loadURL(widgetUrl);
    if(!verifying)win.show();
    if(process.argv.includes('--enable-autostart')){login(true);updateMenu()}
    if(verification){await verification;app.quit()}
  }).catch(error=>{
    if(verifying){console.error(error);if(backend?.exitCode===null)backend.kill();app.exit(1)}
    else showError(error);
  });
}



