(() => {
  'use strict';
  const horizons = {this_week:'This week',days_30:'30 days',days_90:'90 days',months_6:'6 months',year_1:'1 year',long_term:'2027+'};
  const groups = Object.keys(horizons);
  const title = (s) => s.replaceAll('_',' ').replace(/^./,(x)=>x.toUpperCase());
  let toast = () => {};
  const node = (tag,cls,...children) => {
    const el=document.createElement(tag);
    if (cls) el.className=cls;
    el.append(...children);
    return el;
  };
  const row=(...els)=>node('div','line',...els);
  const pill=(text)=>node('span','ad-pill',text);
  const heading=(text)=>node('h3','',text);
  const note=(text)=>node('small','',text);
  const details=(label,...els)=>node('details','',node('summary','',label),...els);
  function error(el,err) {
    const root=el.closest('.advisor')||el;
    let out=root.querySelector('[role=alert]');
    if (!out) {out=node('p','');out.role='alert';root.prepend(out);}
    out.textContent=err.message;
    out.scrollIntoView({block:'nearest'});
  }
  function button(label,fn,cls='') {
    const b=node('button',cls,label);
    b.type='button';
    b.onclick=async (event)=>{
      event.stopPropagation();
      b.disabled=true;
      try { await fn(b); } catch (e) {error(b,e);}
      finally {b.disabled=false;}
    };
    return b;
  }
  async function api(path,body,method=body?'POST':'GET') {
    const res=await fetch('/api/advisor/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();
    if (!res.ok) throw Error(data.error||'Advisor unavailable');
    return data;
  }
  function field(name,value='',options=null,type='text') {
    const input=node(options?'select':'input');
    input.name=name;
    if (options) for(const [id,label] of Object.entries(options)) input.add(new Option(label,id));
    else input.type=type;
    input.value=value;
    return node('label','',title(name),input);
  }
  const choices=(keys)=>Object.fromEntries(keys.map((x)=>[x,title(x)]));
  const go=(route)=>{
    document.querySelectorAll('dialog[open]').forEach((x)=>x.close());
    location.hash='#/'+route;
  };
  function repoInfo(repo) {
    return details(repo.name+' · '+(repo.branch||'No branch')+' · '+(repo.weekCommits??'Unknown')+' commits in 7 days',
      node('p','',repo.path),note(repo.error||((repo.dirty??'Unknown')+' changes · '+repo.todo+
        ' TODO/FIXME markers in '+repo.files+' files'+(repo.capped?' (scan capped)':'')+
        ' · Tests: '+(repo.testStatus||'not recorded'))),
      ...repo.docs.map((x)=>node('p','',x.file+' · '+x.snippet)),
      ...repo.commits.map((x)=>node('p','',x.sha+' · '+x.at.slice(0,10)+' · '+x.subject)));
  }
  function evidencePanel(e) {
    const x=e.execution;
    const avg=(a,unit)=>a.days?a.average+' '+unit+' ('+a.days+' logged days)':'Not logged yet';
    return details('Evidence · '+e.repos.length+' projects · '+e.clients.total+' clients',
      ...e.repos.map(repoInfo),
      heading('Client pipeline'),
      node('p','','Missing pitch · '+(e.clients.needPitch.join(', ')||'None')+
        ' / Pitch ready · '+(e.clients.pitches.join(', ')||'None')+' / Delivery unverified'),
      node('p','','Inactive for 14 days · '+(e.clients.stale.join(', ')||'None')),
      note(e.failedWorkers+' failed workers this week · '+e.approvals+' pending approvals'),
      heading('Execution'),
      node('p','',x.tasks.done+'/'+x.tasks.total+' tasks · '+x.top.done+'/'+x.top.total+' priorities · '+x.overdue+' overdue'),
      note(x.load.map((v)=>v.day.slice(5)+' · '+v.minutes+'m').join(' / ')),
      ...x.sprints.map((v)=>node('p','',v.title+' · '+v.jokers_remaining+' Jokers'+(x.atRisk.includes(v.title)?' · at risk':''))),
      heading('Last seven days'),
      node('p','','Sleep · '+avg(x.sleep,'h')+' / Water · '+avg(x.water,'ml')),
      node('p','','Logged vegetarian meals · '+avg(x.calories,'kcal')+' / '+avg(x.protein,'g protein')),
      note('Logged amounts only. No protein powder. General feedback, not medical advice.'),
      node('p','',(x.workouts||'No')+' workouts logged · target '+x.workoutTarget),
      note(x.wheel?'Life Wheel · '+x.wheel.low.pillar+' '+x.wheel.low.score+' to '+x.wheel.high.pillar+' '+x.wheel.high.score:'Life Wheel · Not logged yet'));
  }
  async function copy(text,b) {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent='Copied';
      setTimeout(()=>{b.textContent='Copy prompt';},2500);
    } catch {
      const area=node('textarea');
      area.readOnly=true;
      area.value=text;
      b.after(area);
      area.select();
      if (document.execCommand('copy')) {
        area.remove();
        b.textContent='Copied';
      } else b.textContent='Select and copy';
    }
  }
  function recommendation(plan,r,compact=false) {
    const card=node('section','ad-rec');
    card.dataset.key=r.key;
    const perform=async(action,b)=>{
      const data=await api('action',{snapshot_id:plan.id,rec_key:r.key,action});
      if (action==='open_client') {
        go('clients');
        setTimeout(()=>[...document.querySelectorAll('#os h3,#os h2,#os b')].find((x)=>x.textContent.includes(r.client))?.scrollIntoView(),350);
        return;
      }
      if (action==='open_code') {
        const e=await api('evidence');
        const info=repoInfo(e.repos.find((x)=>x.id===data.repo.id)||e.repos[0]);
        info.open=true;
        const panel=node('div','advisor ad-rec',heading('Code · read-only'),info,
          node('p','',data.prompt),button('Copy prompt',(btn)=>copy(data.prompt,btn)),button('Close',()=>panel.remove()));
        card.querySelector('.ad-rec')?.remove();
        card.append(panel);
        return;
      }
      if (data.feedback!=='accepted') {
        document.querySelectorAll('.ad-rec[data-key]').forEach((el)=>{
          if(el.dataset.key===r.key) el.remove();
        });
        const next=document.getElementById('advisorNext');
        if(next) await nextMove(next);
        toast(title(data.feedback));
        return;
      }
      const msg=action==='schedule_calendar'?data.result.date_key+' · '+data.result.start_time:
        action==='add_top3'?'Priority '+data.result.slot:action==='create_sprint'?'7-day sprint added':'Goal saved';
      b.replaceWith(pill(msg));
      if(action==='save_goal') await reloadGoals();
      if(action==='add_top3') {
        const input=document.querySelector('[data-slot="'+data.result.slot+'"]');
        if(input && !input.value && input.dataset.day===data.result.date_key) input.value=data.result.text;
      }
    };
    const act=(label,key)=>button(label,(b)=>perform(key,b));
    card.append(row(pill(title(r.horizon)),pill(r.effort),note(title(r.priority))),heading(r.title),node('p','',r.why));
    const copyBtn=button('Copy prompt',(btn)=>copy(r.ready_prompt,btn));
    if(compact) {
      card.append(row(act('Do it','add_top3'),copyBtn,button('See all '+plan.recommendations.length+' →',()=>go('goals'))));
      card.querySelector('button').title='Add to today’s Top 3';
    } else {
      card.append(note(r.expected_impact),row(act('+ Top 3','add_top3'),act('+ Calendar','schedule_calendar'),
        act('+ Sprint','create_sprint'),copyBtn,act('Dismiss','dismiss')),
        details('More actions',row(act('Open in Code','open_code'),...(r.client?[act('Open client','open_client')]:[]),
          act('Save goal','save_goal'),act('Snooze until tomorrow','snooze'),act('Completed','complete')),
          node('p','',r.ready_prompt)));
    }
    return card;
  }
  function showPlan(root,plan) {
    root.replaceChildren(row(heading(plan.headline),pill(plan.backend_used)),
      ...plan.reality_check.map(note),node('p','',plan.short_vs_long_split),
      ...plan.recommendations.map((r)=>recommendation(plan,r)),
      heading('Stop or defer'),...plan.stop_or_defer.map(note));
  }
  async function nextMove(el) {
    const plan=await api('next')||await api('next',{});
    el.replaceChildren(note('NEXT BEST MOVE'),plan.recommendations.length?
      recommendation(plan,plan.recommendations[0],true):button('Review work',()=>go('goals')));
  }
  async function registry(root) {
    const repos=await api('repos');
    const form=node('form','line',field('name'),field('path'));
    form.querySelector('[name=path]').placeholder='Absolute local project folder';
    form.append(button('Register folder',async()=>{
      await api('repos',Object.fromEntries(new FormData(form)));
      await registry(root);
    },'primary'));
    form.onsubmit=(e)=>e.preventDefault();
    root.replaceChildren(heading('Read-only project folders'),note('Local inspection only. Removing a registration keeps the project files.'),form,
      ...repos.map((r)=>row(node('b','',r.name),note(r.path),...(r.id==='deskwork'?[]:[
        button('Remove',async()=>{await api('repos',{id:r.id},'DELETE');await registry(root);})]))));
  }
  function editor(root,repos,goal={}) {
    const form=node('form','ad-editor',
      field('title',goal.title),field('horizon',goal.horizon||'this_week',horizons),
      field('pillar',goal.pillar||'business',choices(['business','career','coding','health','finance','personal'])),
      field('success_metric',goal.success_metric),field('target_date',goal.target_date,null,'date'),
      field('priority',goal.priority||3,choices(['1','2','3','4','5'])),
      field('status',goal.status||'active',choices(['active','paused','achieved'])),
      field('linked_repo',goal.linked_repo,{'':'No project',...Object.fromEntries(repos.map((r)=>[r.id,r.name]))}),
      field('linked_route',goal.linked_route,{'':'No route',...choices(['clients','calendar','life','sprints','goals','overview','workflows','code'])}),
      field('notes',goal.notes));
    form.onsubmit=(e)=>e.preventDefault();
    form.append(row(button('Save goal',async()=>{
      const body=Object.fromEntries(new FormData(form));
      await api('goals',{...body,id:goal.id},goal.id?'PUT':'POST');
      await reloadGoals();
    },'primary'),button('Cancel',()=>form.remove())));
    root.querySelector('.ad-editor')?.remove();
    root.prepend(form);
    form.querySelector('input').focus();
  }
  async function reloadGoals() {
    const root=document.getElementById('horizons');
    if (!root) return;
    const [goals,repos,e]=await Promise.all([api('goals'),api('repos'),api('evidence')]);
    const panels=[0,3].map((offset)=>{
      const panel=node('section','ad-rec',heading(offset?'Long Run':'Short Run'));
      for (const key of groups.slice(offset,offset+3)) {
        panel.append(row(button('+ '+horizons[key],()=>editor(root,repos,{horizon:key}))));
        for(const g of goals.filter((v)=>v.horizon===key)){
          const a=e.goals.find((x)=>x.id===g.id);
          const left=a?.days_left;
          const linked=repos.find((x)=>x.id===g.linked_repo);
          panel.append(node('div','ad-goal',row(node('b','',g.title),pill(title(a?.status_cue||g.status))),
            note([g.success_metric,linked?.name,g.linked_route,left==null?'':left<0?-left+' days overdue':left+' days left'].filter(Boolean).join(' · ')),
            note(a?.cue||''),row(button('Edit goal',()=>editor(root,repos,g)),
              button('Delete goal',async()=>{
                if(confirm('Delete this goal?')) {await api('goals',{id:g.id},'DELETE');await reloadGoals();}
              }))));
        }
      }
      return panel;
    });
    root.replaceChildren(node('div','ad-grid',...panels),note('Alignment reflects linked activity. It does not verify goal achievement.'),evidencePanel(e));
  }
  async function hub(root) {
    const result=node('div','ad-results'),strip=node('div',''),past=node('div','');
    strip.id='horizons';
    const input=node('input');
    input.placeholder='Look at my work and plan the next 7 days';
    input.setAttribute('aria-label','Advisor prompt');
    let focus='auto';
    const toggles=row();
    for (const [value,label] of Object.entries({auto:'Auto',short:'Short Run',long:'Long Run',balanced:'Balanced'}))
      toggles.append(button(label,(b)=>{
        focus=value;
        for(const other of toggles.children) other.classList.toggle('current',other===b);
      },value==='auto'?'current':''));
    let ticket=0;
    async function ask(prompt) {
      const seq=++ticket;
      input.value=prompt;
      result.replaceChildren(note('Checking local evidence…'));
      const plan=await api('ask',{prompt,horizon_focus:focus});
      if (seq===ticket) showPlan(result,plan);
    }
    const send=button('Review',()=>ask(input.value||input.placeholder),'primary');
    input.onkeydown=(e)=>{if(e.key==='Enter') send.click();};
    root.replaceChildren(heading('What should I do next?'),toggles,row(input,send),
      row(...['Next best move','Audit my repos & clients','Fix short vs long imbalance','What should I stop doing?']
        .map((text)=>button(text,()=>ask(text)))),
      heading('Horizons'),strip,result,
      button('Review history',async()=>{
        const history=await api('history');
        past.replaceChildren(...(history.length?history.map((r)=>details(r.date_key+' · '+r.prompt,
          note(r.short_vs_long_split),...r.recommendations.map((v)=>node('p','',v.title)))):[note('No reviews yet')]));
      }),past);
    await Promise.all([reloadGoals(),api('next').then(async(plan)=>{const initial=plan||await api('next',{});if(!ticket)showPlan(result,initial);})]);
  }
  function chat(root,result) {
    const panel=node('div','advisor');
    root.append(panel);
    if(result.advisor) return showPlan(panel,result.advisor);
    panel.append(...result.goalDrafts.map((g)=>row(pill(horizons[g.horizon]),g.title)),
      button('Save Goals',async()=>{
        await api('goals',{goals:result.goalDrafts});
        panel.replaceChildren(note('Goals saved'));
        await reloadGoals();
      },'primary'));
  }
  function mount(view,notify) {
    toast=notify;
    for (const [id,fn] of [['advisorHub',hub],['advisorNext',nextMove],['advisorRepos',registry]]) {
      const el=view.querySelector('#'+id);
      if (!el||el.dataset.mounted) continue;
      el.dataset.mounted='yes';
      el.className='advisor tile';
      fn(el).catch((err)=>error(el,err));
    }
  }
  window.DeskAdvisor={mount,chat};
})();
