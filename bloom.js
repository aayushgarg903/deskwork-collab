(()=>{
const bloom=document.createElement('div');
bloom.id='bloom';
document.body.prepend(bloom);
const paths={
 menu:'M4 6h16M4 12h16M4 18h16',
 home:'M4 10L12 3L20 10V20H4ZM10 20V14H14V20',
 history:'M3 12a9 9 0 1 0 3-7L3 8M3 3v5h5M12 7v5l4 2',
 star:'M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z',
 bell:'M5 16h14l-1.5-3V9a5.5 5.5 0 0 0-11 0v4ZM10 19a2 2 0 0 0 4 0',
 gear:'M12 3a9 9 0 1 0 .01 0 M12 9a3 3 0 1 0 .01 0 M12 1v3M12 20v3M1 12h3M20 12h3',
 plus:'M12 4v16M4 12h16'
};
function icon(action,label,path,cls=''){
 return '<button class="round '+cls+'" title="'+label+'" aria-label="'+label+'" data-do="'+action+'"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[path]+'"/></svg></button>';
}
bloom.innerHTML=`
<div class="rail">${icon('workspace','Open workspace','menu')}
<div class="cluster">${icon('home','Overview','home','active')}${icon('history','Run history','history')}${icon('sprints','Sprints','star')}${icon('new','New workflow','plus')}</div>
${icon('settings','Settings','gear')}</div>
<div class="bar"><div class="hello">Deskwork</div><div class="links"><button data-do="home">Overview</button><button data-do="workspace">Workflows</button><button data-do="sprints">Sprints</button><button data-do="team">AI Team</button></div>
<div class="account">${icon('review','Approvals','bell')}<button class="avatar" data-do="settings" aria-label="Settings"></button></div></div>
<div class="board">
<div class="hero"><div class="orbit">
<svg viewBox="0 0 400 400" fill="none"><circle cx="200" cy="200" r="198" stroke="#ffffff66" stroke-width="1" stroke-dasharray="246 65" transform="rotate(10 200 200)"/>
<g fill="white" font-size="9" text-anchor="middle" letter-spacing="1"><text x="200" y="5">RUNS</text><text x="200" y="5" transform="rotate(90 200 200)">ACTIVITY</text><text x="200" y="5" transform="rotate(180 200 200)">STATUS</text><text x="200" y="5" transform="rotate(270 200 200)">WORK</text></g></svg>
<img class="garden" src="/wreath.png" alt="">
<button class="score" data-do="history"><strong>—</strong><span>Run success</span></button>
</div></div>
<div class="tiles">
<button class="tile" data-do="history">Workflow runs<span class="value" id="bRuns">—</span><svg class="chart" id="bPlot" viewBox="0 0 240 85"></svg><span class="axis" id="bAxis"></span></button>
<button class="tile" data-do="workspace">Automations<span class="value" id="bOn">—</span><svg class="chart" id="bBars" viewBox="0 0 240 85"></svg><span class="axis"><span>Enabled</span><span id="bOff"></span></span></button>
<button class="tile" data-do="history">Completed runs<span class="value" id="bDone">—</span><svg class="chart" id="bCurve" viewBox="0 0 240 85"></svg><span class="axis" id="bWeek"></span></button>
<button class="tile" data-do="settings"><span class="spread">Backup<span id="bSafe">Checking</span></span><span class="ring"></span><span class="spread"><span>Last verified</span><span id="bDate">—</span></span></button>
</div>
<div class="foot">Daily Brief<div class="suggest" id="bPriority">Checking today's priorities…</div></div>
<div class="foot spread"><span id="bNext"></span><button class="cta" data-do="ask">Ask Jerry</button></div>
<img class="sprig" src="/wreath.png" alt="">
</div>`;
const card=document.createElement('article');
card.innerHTML='<h3>Encrypted backups</h3><p></p><a href="https://github.com/aayushgarg903/deskwork-backups/releases" target="_blank" rel="noopener noreferrer">Private releases ↗</a>';
settingsView.querySelector('article').after(card);
function setText(id,str){el(id).textContent=str}
function chart(id,values,color){
 const max=Math.max(1,...values);
 const pts=values.map((v,i)=>[5+i*230/6,76-v/max*60]);
 const line=pts.slice(1).reduce((s,[x,y],i)=>s+' C'+(x-19)+' '+pts[i][1]+' '+(x-19)+' '+y+' '+x+' '+y,'M'+pts[0].join(' '));
 el(id).innerHTML='<path d="'+line+'" pathLength="1" fill="none" stroke="'+color+'" stroke-width="2" class="draw"/>'+pts.map(([x,y],i)=>'<circle class="'+(values[i]?'lit':'')+'" cx="'+x+'" cy="'+y+'" r="'+(values[i]?5:2.2)+'" fill="white"><title>'+values[i]+' runs</title></circle>').join('');
}
let sequence=0;
async function update(){
 const ticket=++sequence;
 try{
 const [home,brief,status]=await Promise.all([api('home'),api('daily-brief'),api('backup-status')]);
 if(ticket!==sequence)return;
 const last=status.lastSuccess?new Date(status.lastSuccess):null;
 const health=status.ok===false?'Failed':!last?'Pending':Date.now()-last>36*3600000?'Overdue':'✓ Verified';
 setText('bSafe',health);
 setText('bDate',last?last.toLocaleDateString(undefined,{day:'numeric',month:'short'}):'—');
 card.querySelector('p').textContent=health+(last?' · Last verified '+last.toLocaleString():' · No verified release yet')+' · '+(status.retained||0)+' retained';
 const runs=flows.flatMap(w=>w.history||[]);
 const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);return d});
 const groups=days.map(d=>runs.filter(r=>new Date(r.time).toDateString()===d.toDateString()));
 const total=groups.flat(),done=total.filter(r=>r.status==='Completed').length;
 const score=bloom.querySelector('.score strong');
 const rate=total.length?Math.round(100*done/total.length):null;
 const start=performance.now();
 function count(t){
   if(!score.isConnected)return;
   const f=matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.min(1,Math.max(0,(t-start)/960));
   score.textContent=rate===null?'—':Math.round(rate*(1-(1-f)**3))+'%';
   if(f<1)requestAnimationFrame(count);
 }
 if(score.dataset.rate!==String(rate)){score.dataset.rate=String(rate);requestAnimationFrame(count)}
 score.parentElement.title=done+' of '+total.length+' runs completed in the past 7 days';
 setText('bRuns',total.length+' in 7 days');setText('bDone',String(done));
 setText('bOn',home.active+' of '+flows.length+' on');setText('bOff',(flows.length-home.active)+' off');
 chart('bPlot',groups.map(g=>g.length),'#fff');chart('bCurve',groups.map(g=>g.filter(r=>r.status==='Completed').length),'#ffe0cf');
 const labels=days.map(d=>'<span>'+d.toLocaleDateString('en',{weekday:'short'})+'</span>').join('');
 el('bAxis').innerHTML=el('bWeek').innerHTML=labels;
 el('bBars').innerHTML=Array.from({length:32},(_,i)=>{const on=flows.length&&i<Math.round(32*home.active/flows.length);return '<rect style="animation-delay:'+(i*.027)+'s" x="'+(i*7.5)+'" y="'+(on?28:48)+'" width="5" height="'+(on?29:9)+'" rx="2.5" fill="'+(on?'#ffdecf':'#ffffff99')+'"/>'}).join('');
 setText('bPriority',brief.streakAlert||brief.topPriorities[0]||'You’re all caught up for today.');
 setText('bNext',home.next?'Next run · '+home.next.name+' · '+home.next.day+' '+home.next.time:'No upcoming runs scheduled.');
 bloom.querySelector('.hello').textContent=brief.greeting;
 }catch{setText('bPriority','Can’t reach Deskwork. Check the local service.')}
}
const renderBeforeBloom=render;
let overview=true;
function show(){bloom.classList.add('open');window.scrollTo(0,0);update()}
render=function(){
 renderBeforeBloom();
 if(selected)overview=false;
 bloom.classList.toggle('open',overview&&!selected);
 if(overview||selected===settingsSelection)update();
};
const oldGo=go;
go=function(id){overview=false;oldGo(id);window.scrollTo(0,0)};
const back=document.createElement('button');
back.textContent='Overview';back.onclick=()=>{overview=true;oldGo(null);window.scrollTo(0,0)};
(document.querySelector('main header .tools')||document.querySelector('main header')).prepend(back);
bloom.onclick=e=>{
 const action=e.target.closest('[data-do]')?.dataset.do;
 if(!action)return;
 if(action==='home')return show();
 if(action==='ask')return ask();
 if(action==='history')return openOps();
 if(action==='new')return builder();
 if(action==='team')return go(teamSelection);
 if(action==='settings')return go(settingsSelection);
 overview=false;oldGo(null);
 const target=action==='sprints'?el('sprints'):action==='review'?el('review'):el('cards');
 (target||el('dailyBrief'))?.scrollIntoView({block:'center'});
};
setInterval(()=>{if(bloom.classList.contains('open')||!settingsView.hidden)update()},60000);
show();
})();
