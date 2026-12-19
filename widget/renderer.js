const $=id=>document.getElementById(id);
const bridge=window.deskworkWidget;
const decisions=new Set();
let refreshId=0;
async function api(route,data){
  const response=await fetch('/api/'+route,data?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  }:{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Deskwork is unavailable.');
  return result;
}
function approval(record){
  const card=document.createElement('article');
  const id=record.id??record.run_id;
  const label=document.createElement('b');
  label.textContent=record.workflow||'Pending action';
  const target=document.createElement('p');
  target.textContent=record.destination;
  const details=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='Preview';
  const preview=document.createElement('pre');
  preview.textContent=record.preview;
  details.append(summary,preview);
  const worker=record.type==='create_worker'||record.type==='run_worker';
  card.append(label,target,worker?preview:details);
  for(const action of ['approve','reject']){
    const button=document.createElement('button');
    button.textContent=action==='approve'?(record.type==='agent_plan'?'Approve hire':worker?(record.type==='create_worker'?'Approve creation':'Approve run'):'Approve'):'Reject';
    button.disabled=decisions.has(id);
    button.onclick=async()=>{
      if(decisions.has(id))return;
      decisions.add(id);
      card.querySelectorAll('button').forEach(item=>item.disabled=true);
      try{
        const result=await api(action,{id,type:record.type});
        await refresh();
        if(result.status==='failed')$('status').textContent=result.error+' See AI Team trace.';
      }
      catch(error){$('status').textContent=error.message}
      finally{
        decisions.delete(id);
        card.querySelectorAll('button').forEach(item=>item.disabled=false);
      }
    };
    card.append(button);
  }
  return card;
}
async function refresh(){
  const request=++refreshId;
  try{
    const [home,overnight]=await Promise.all([api('home'),api('digest/latest')]);
    if(request!==refreshId)return;
    $('dot').classList.add('online');
    $('dot').setAttribute('aria-label','Connected');
    $('status').textContent='';
    $('digest').replaceChildren();
    for(const bullet of (overnight.digest?.bullets||['No digest yet.']).slice(0,3)){
      const item=document.createElement('li');
      item.textContent=bullet;
      $('digest').append(item);
    }
    $('active').textContent=home.active;
    $('runs').textContent=home.runs_today;
    $('schedule').textContent=home.next?home.next.day+' '+home.next.time+' · '+home.next.name:'Nothing scheduled';
    $('count').textContent='('+home.approvals.length+')';
    const open=new Set([...$('approvals').children].filter(card=>card.querySelector('details')?.open).map(card=>card.dataset.id));
    $('approvals').replaceChildren(...home.approvals.map(item=>{
      const card=approval(item);
      card.dataset.id=item.id??item.run_id;
      if(card.querySelector('details'))card.querySelector('details').open=open.has(card.dataset.id);
      return card;
    }));
    if(!home.approvals.length)$('approvals').textContent='Nothing pending.';
  }catch(error){
    if(request!==refreshId)return;
    $('dot').classList.remove('online');
    $('dot').setAttribute('aria-label','Offline');
    $('status').textContent='Offline · '+error.message;
  }
}
$('refresh').onclick=refresh;
$('open').onclick=()=>bridge?bridge.openDashboard():window.open('/','_blank','noopener');
$('pin').disabled=!bridge;
if(bridge){
  const showPin=pinned=>$('pin').setAttribute('aria-pressed',String(pinned));
  bridge.pinState().then(showPin);
  $('pin').onclick=async()=>showPin(await bridge.togglePin());
  bridge.onPin(showPin);
  bridge.onRefresh(refresh);
}
$('command').onsubmit=async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  const message=$('prompt').value.trim();
  if(button.disabled||!message)return;
  button.disabled=true;
  $('reply').textContent='Jerry is working…';
  try{
    const response=await api('jerry/command',{message});
    $('reply').textContent=response.text;
    $('prompt').value='';
    await refresh();
  }catch(error){$('reply').textContent=error.message}
  finally{button.disabled=false}
};
refresh();
setInterval(refresh,60000);
