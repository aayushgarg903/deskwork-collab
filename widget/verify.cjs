const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {screen}=require('electron');
const {setTimeout:wait}=require('node:timers/promises');
module.exports=async({win,base,backend,powerMonitor,health})=>{
  const errors=[];
  win.webContents.on('console-message',details=>{
    if(details.level==='error'||details.level===3)errors.push(details.message);
  });
  await once(win.webContents,'did-finish-load');
  assert.equal((await health()).pid,backend.pid,'Widget must start its own isolated backend');
  const area=screen.getPrimaryDisplay().workArea;
  const bounds=win.getBounds();
  console.log(JSON.stringify({area,bounds}));
  assert.equal(bounds.y,area.y+16);
  assert(Math.abs(bounds.x+bounds.width-(area.x+area.width-16))<=2,"Right margin outside Windows DPI rounding tolerance");
  assert(Math.abs(bounds.width-Math.min(area.width-32,Math.max(Math.min(360,area.width-32),Math.round(area.width*.3))))<=2,"Width outside Windows DPI rounding tolerance");
  assert.equal(bounds.height,Math.min(area.height-32,Math.max(Math.min(520,area.height-32),Math.round(area.height*.6))));
  const js=code=>win.webContents.executeJavaScript(code);
  async function until(code){
    for(let i=0;i<100;i++){
      if(await js(code))return;
      await wait(100);
    }
    throw Error('Widget did not render expected state: '+code);
  }
  const post=async(route,payload)=>{
    const reply=await fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await reply.json();
    assert(reply.ok,result.error);
    return result;
  };
  const folder=path.join(process.env.DESKWORK_DATA,'fixture');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder,'notes.txt'),'widget test');
  const {id}=await post('save',{name:'Widget test',root:folder,action:'words',freq:'manual',at:'09:00',report:true});
  await post('run',{id});
  await until("document.querySelector('#dot.online')!==null");
  await js("document.querySelector('#refresh').click()");
  await until("document.querySelectorAll('#approvals article').length===1");
  assert.deepEqual(fs.readdirSync(folder),['notes.txt']);
  await js("[...document.querySelectorAll('#approvals button')].find(b=>b.textContent==='Approve').click()");
  await until("document.querySelectorAll('#approvals article').length===0");
  assert.equal(fs.readdirSync(folder).length,2);
  await post('run',{id});
  powerMonitor.emit('resume');
  await until("document.querySelectorAll('#approvals article').length===1");
  await js("[...document.querySelectorAll('#approvals button')].find(b=>b.textContent==='Reject').click()");
  await until("document.querySelectorAll('#approvals article').length===0");
  assert.equal(fs.readdirSync(folder).length,2);
  await js("document.querySelector('#pin').click()");
  await until("document.querySelector('#pin').getAttribute('aria-pressed')==='true'");
  assert(win.isAlwaysOnTop());
  assert.deepEqual(errors,[]);
  console.log('PASS Electron startup, top-right geometry, refresh, resume, pin, inline approve/reject and console');
};


