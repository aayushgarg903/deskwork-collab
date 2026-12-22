const fileLabel=el('files').parentElement;
fileLabel.innerHTML='1 · Allowed folder (absolute Windows path)<input id="rootPath" required placeholder="C:\\Projects\\Notes">';
el('allowed').textContent='Only direct regular files in this folder are included.';
el('allowed').insertAdjacentHTML('afterend','<label><input style="width:auto" type="checkbox" id="report"> Offer to save a new text report after each run</label>');
el('timeLabel').nextElementSibling.textContent='Daily runs require the local service to be running. Missed times are skipped.';
const originalBuilder=builder;
builder=function(w){originalBuilder(w);el('rootPath').value=w?.root||'';el('report').checked=!!w?.report;el('allowed').textContent='Links and subfolders are excluded. Reports require approval.'};
el('create').onclick=()=>builder();
async function api(route,body){const res=await fetch('/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await res.json();if(!res.ok)throw Error(data.error);return data}
async function refresh(){flows=await api('state');render()}
el('form').onsubmit=async e=>{e.preventDefault();try{const saved=await api('save',{id:editing,name:el('titleInput').value,root:el('rootPath').value.trim(),action:el('action').value,lookup:el('lookupTopic').checked,report:el('report').checked,freq:el('freq').value,at:el('at').value});el('panel').close();selected=saved.id;await refresh()}catch(e){alert(e.message)}};
run=async w=>{try{await api('run',{id:w.id});await refresh()}catch(e){alert(e.message)}};
const basicRender=render;
render=function(){basicRender();
 const flow=flows.find(f=>f.id===selected);
 if(flow?.action==='reels'){
   const latest=flow.history[0];
   const button=el('run');
   const active=['Queued','Researching','Stopping'].includes(latest?.status);
   button.disabled=active;
   if(active){
     const end=document.createElement('button');
     end.textContent=latest.status==='Stopping'?'Ending after current video…':'End task';
     end.disabled=latest.status==='Stopping';
     end.onclick=async()=>{
       end.disabled=true;
       try{await api('end-task',{id:flow.id,runId:latest.id});await refresh()}
       catch(error){alert(error.message);end.disabled=false}
     };
     button.after(' ',end);
   }
   if(button.disabled)button.textContent=latest.status;
   const info=document.createElement('p');
   info.textContent='Local AI · '+(flow.lookup?'Wikipedia and GitHub lookup on':'Public lookups off')+' · '+(latest?.status||'Ready');
   el('view').querySelector('article').before(info);
 }const root=el('review')||el('view');const items=flows.flatMap(w=>w.history.filter(r=>r.status==='Awaiting approval'&&(!selected||selected===w.id)).map(r=>({...r,name:w.name})));
 if(items.length&&root.id==='review')root.replaceChildren();
 for(const r of items){let card=document.createElement('article');card.innerHTML='<h2>'+ (r.dest.startsWith('mcp:')?'Approve MCP action':'Approve new report')+'</h2><small>'+esc(r.name)+'</small><p>'+esc(r.dest)+'</p><details><summary>Preview exact contents</summary><pre>'+esc(r.result)+'</pre></details>';for(const route of ['approve','reject']){let btn=document.createElement('button');btn.textContent=route==='approve'?'Approve once':'Reject';btn.onclick=async()=>{try{await api(route,{id:r.id});await refresh()}catch(e){alert(e.message)}};card.append(btn)}root.append(card)}
};
openOps=function(){const root=el('historyRows');root.replaceChildren();for(const r of flows.flatMap(w=>w.history.map(r=>({...r,name:w.name}))).sort((a,b)=>b.time-a.time)){const d=document.createElement('details');d.innerHTML='<summary>'+esc(r.name)+' · '+esc(r.status)+'</summary><p>'+esc(r.trigger)+' · '+esc(new Date(r.time).toLocaleString())+'</p><pre>'+esc(r.result)+'</pre>'+(r.dest?'<p>Report destination: '+esc(r.dest)+'</p>':'');root.append(d)}if(!root.children.length)root.textContent='No runs yet.';el('historyPanel').showModal()};
refresh().catch(e=>alert(e.message));setInterval(async()=>{if(document.querySelector('dialog[open]'))return;try{const next=await api('state');if(JSON.stringify(next)!==JSON.stringify(flows)){flows=next;render()}}catch{}},4000);
const importButton=document.createElement('button');importButton.className='sidebtn';importButton.textContent='Import workflow settings';document.querySelector('aside').append(importButton);
importButton.onclick=()=>{const picker=document.createElement('input');picker.type='file';picker.accept='.json';picker.onchange=async()=>{try{const configs=JSON.parse(await picker.files[0].text());if(!Array.isArray(configs)||!configs.length)throw Error('No saved workflow settings found.');const d=document.createElement('dialog');d.innerHTML='<h2>Choose a workflow to import</h2><p>Review the settings and grant access to a live folder before saving.</p>';for(const c of configs){const b=document.createElement('button');b.textContent=String(c.name);b.onclick=()=>{d.close();builder();el('titleInput').value=c.name;el('action').value=c.action;el('freq').value=c.freq;el('at').value=c.at||'09:00';sync();showAction()};d.append(b)}const cancel=document.createElement('button');cancel.textContent='Close';cancel.onclick=()=>d.close();d.append(cancel);d.onclose=()=>d.remove();document.body.append(d);d.showModal()}catch(e){alert(e.message)}};picker.click()};
el('action').add(new Option('Research reels and file documents','reels'));
const reelHelp=document.createElement('article');
reelHelp.innerHTML='<b>Reel research</b><p>Place Instagram reel links in TXT, MD, CSV or URL files, or add local MP4 or MOV videos. Each run checks the folder for new items.</p><small>Speech is transcribed locally. Qwen analyzes the frames and transcript on your laptop. Instagram links need internet access.</small><p>Saving enables automatic Markdown reports in Repositories, UI-UX, Databases, Creative or Other inside this folder.</p>';
reelHelp.insertAdjacentHTML('beforeend','<label><input id="lookupTopic" type="checkbox" style="width:auto"> Find related public sources</label><small>Send a short topic from the reel to Wikipedia and GitHub. Free public APIs only. Leave off for private material.</small>');
el('action').parentElement.after(reelHelp);
function showAction(){
 const reels=el('action').value==='reels';
 reelHelp.hidden=!reels;
 el('report').parentElement.hidden=reels;
 if(reels)el('report').checked=false;
 el('allowed').textContent=reels?'Only files directly in this folder are scanned.':'Links and subfolders are excluded. Reports require approval.';
}
el('action').onchange=showAction;
const folderBuilder=builder;
builder=function(w){folderBuilder(w);el('lookupTopic').checked=w?.lookup===true;showAction()};
const chat = el('chat');
const promptBox = el('promptText');
const draftButton = el('draft');
const saveButton = el('form').querySelector('button.accent');
const feedback = el('feedback');
const contextPicker = document.createElement('select');
const contextLabel = document.createElement('label');
contextLabel.textContent = 'Use a previous workflow';
contextLabel.append(contextPicker);
chat.querySelector('label').before(contextLabel);
chat.querySelector('summary').textContent = 'Describe with local AI';
promptBox.placeholder = 'Do the same for all videos in this folder every day at 8 pm';
promptBox.rows = 4;
promptBox.maxLength = 1600;
draftButton.textContent = 'Generate draft';
const runAfter = document.createElement('button');
runAfter.type = 'submit';
runAfter.textContent = 'Save & run';
runAfter.style.marginLeft = '8px';
saveButton.after(runAfter);
const descriptions = {
  inventory: 'List the file names and sizes in the chosen folder.',
  words: 'Count words per text file in the chosen folder.',
  lines: 'Count lines per text file in the chosen folder.',
  reels: 'Read videos and reel links, transcribe speech, analyze frames locally and file categorized Markdown reports.'
};
let draftTurn = 0;
let priorDraft = null;
let generating = false;

function previousWorkflows(){
  return [...flows].reverse().sort((a,b)=>(b.lastMs||0)-(a.lastMs||0));
}
function currentDraft(){
  return {
    name:el('titleInput').value.trim(),root:el('rootPath').value.trim(),
    action:el('action').value,lookup:el('lookupTopic').checked,report:el('report').checked,
    freq:el('freq').value,at:el('at').value||'09:00'
  };
}
function lockDraft(pending){
  generating=pending;
  draftButton.disabled=pending;
  saveButton.disabled=pending;
  runAfter.disabled=pending;
  draftButton.textContent=pending?'Planning on this laptop…':priorDraft?'Update draft':'Generate draft';
}
function resetDraft(){
  draftTurn++;
  priorDraft=null;
  lockDraft(false);
  feedback.textContent='';
}
const guidedBuilder=builder;
builder=function(w){
  guidedBuilder(w);
  resetDraft();
  contextPicker.replaceChildren(new Option('Automatic · recent workflows',''),new Option('Start fresh','new'));
  for(const item of previousWorkflows()){
    contextPicker.add(new Option(item.name+' · '+item.root,item.id));
  }
  contextPicker.value=w?.id||(typeof selected==='string'?selected:'');
  el('heading').textContent=w?'Edit workflow':'New workflow';
  promptBox.placeholder='Do the same for all videos in this folder every day at 8 pm';
  chat.open=true;
  el('panel').scrollTop=0;
};
contextPicker.onchange=resetDraft;
el('panel').addEventListener('close',resetDraft);
el('create').onclick=()=>builder();
draftButton.onclick=async()=>{
  const message=promptBox.value.trim();
  if(!message){feedback.textContent='Describe what should happen.';return}
  const turn=++draftTurn;
  const form=currentDraft();
  const reference=contextPicker.value;
  lockDraft(true);
  feedback.textContent='Reading your request and workflow settings locally. A running video may take a few minutes.';
  try{
    const plan=await api('workflows/draft',{prompt:message,form,reference,refining:!!priorDraft});
    if(turn!==draftTurn)return;
    if(JSON.stringify(currentDraft())!==JSON.stringify(form)||message!==promptBox.value.trim())
      throw Error('The draft changed while planning. Generate again to keep your edits.');
    if(!plan.supported)throw Error(plan.reason);
    const {name,root,action}=plan.draft;
    const timing=plan.draft;
    el('titleInput').value=name;
    el('rootPath').value=root;
    el('action').value=action;
    el('freq').value=timing.freq;
    el('at').value=timing.at;
    el('lookupTopic').checked=action==='reels'&&form.lookup;
    el('report').checked=action!=='reels'&&form.report;
    sync();
    showAction();
    priorDraft=currentDraft();
    feedback.textContent=(plan.basedOn?'Based on '+plan.basedOn+'. ':'')+descriptions[action]+' '+
      (root?'Folder · '+root:'Enter the folder below.')+' · '+(timing.freq==='daily'?'Daily at '+timing.at:'On demand')+
      '. Review the steps, or type a follow-up to refine this draft.';
    promptBox.value='';
    promptBox.placeholder='For example, change the schedule to 7:30 am daily';
  }catch(error){if(turn===draftTurn)feedback.textContent=error.message}
  finally{if(turn===draftTurn)lockDraft(false)}
};

el('form').onsubmit=async event=>{
  event.preventDefault();
  if(generating||saveButton.disabled)return;
  if(chat.open&&promptBox.value.trim()){
    feedback.textContent='Generate the draft first, or clear the message to save your guided settings.';
    return;
  }
  const start=event.submitter===runAfter;
  saveButton.disabled=runAfter.disabled=true;
  try{
    const saved=await api('save',{...currentDraft(),id:editing});
    go(saved.id);
    el('panel').close();
    await refresh();
    if(start)await run(flows.find(f=>f.id===saved.id));
  }catch(error){alert(error.message)}
  finally{saveButton.disabled=runAfter.disabled=false}
};

const quickReels=document.createElement('button');
quickReels.className='sidebtn';
quickReels.textContent='＋  Reel research';
quickReels.onclick=()=>{builder();el('action').value='reels';el('titleInput').value='Reel research';showAction()};
document.querySelector('.sidefoot').before(quickReels);

const aiPanel=document.createElement('dialog');
aiPanel.innerHTML='<div class="row"><h2>Ask Jerry</h2><button id="closeAi" aria-label="Close">×</button></div>'+
  '<small class="modelBadge" role="status">Qwen3-VL · 2B · <span id="health">Checking…</span></small>'+
  '<form id="localChat"><textarea id="question" aria-label="Message Jerry" required maxlength="1600" rows="4"></textarea>'+
  '<button class="accent" id="sendQuestion">Send</button></form>';
document.body.append(aiPanel);

// Keep settings mounted so state refreshes cannot discard edits.
const settingsSelection=Symbol('settings');
const settingsView=document.createElement('section');
settingsView.id='settingsView';
settingsView.hidden=true;
settingsView.innerHTML='<h1>Settings</h1><article><h2>Local AI</h2>'+
  '<div class="row"><b>Qwen3-VL · 2B</b><span id="modelState">Checking…</span></div>'+
  '<small id="load"></small><p>Runs on this laptop. No paid AI fallback.</p>'+
  '<small>Whisper transcribes speech locally. Enable public source lookups separately in each reel workflow.</small>'+
  '<div id="pendingAI"></div></article>';
el('view').after(settingsView);
const boostCard=document.createElement('details');
boostCard.innerHTML='<summary>Cloud boost <small id="boostSummary">Optional · planning and code</small></summary>'+
  '<p>Off by default. If enabled, complex planning prompts and selected resource labels may be sent to the chosen provider. Keep confidential data out of cloud requests. No tools or scripts execute.</p>'+
  '<form id="boostForm"><label>Provider<select id="boostProvider"></select></label>'+
  '<label>Free model<input id="boostModel" maxlength="160" autocomplete="off"></label>'+
  '<small id="boostModelHint"></small>'+
  '<label>API key<input id="boostKey" type="password" maxlength="512" autocomplete="off" spellcheck="false" placeholder="Paste free-tier key"></label>'+
  '<small id="boostKeyStatus"></small>'+
  '<label><input id="boostClear" type="checkbox" style="width:auto"> Remove saved key</label>'+
  '<label><input id="boostConfirm" type="checkbox" style="width:auto"> I confirm this key is for free-tier use only, with no paid billing or paid provider keys configured. I consent to sending heavy planning prompts to this provider.</label>'+
  '<label><input id="boostEnabled" type="checkbox" style="width:auto"> Enable heavy planning boost</label>'+
  '<button id="boostSave" type="submit">Save AI settings</button></form>'+
  '<small id="boostFeedback" aria-live="polite">Checking settings…</small>'+
  '<p><small>Local Ollama is the fallback for quota, network or invalid output. Keys are stored in the local workspace database; protect it and its backups.</small></p>';
settingsView.append(boostCard);
let boostState=null,boostLoading=0;
function showBoostState(state){
  boostState=state;
  el('boostSummary').textContent=state.enabled?'Enabled · '+state.model:'Off · local AI only';
  const selector=el('boostProvider');
  selector.replaceChildren(...state.providers.map(item=>{
    const option=document.createElement('option');option.value=item.id;option.textContent=item.label;return option;
  }));
  selector.value=state.provider;
  el('boostModel').value=state.model;
  el('boostKey').value='';
  el('boostClear').checked=false;
  el('boostConfirm').checked=state.free_tier_confirmed;
  el('boostEnabled').checked=state.enabled;
  el('boostKeyStatus').textContent=state.key_status;
  updateBoostControls();
  el('boostFeedback').textContent=state.enabled?'Boost enabled · local fallback ready':'Local only · no cloud requests';
}
function updateBoostControls(){
  const provider=el('boostProvider').value,local=provider==='none';
  for(const id of ['boostModel','boostKey','boostClear','boostConfirm','boostEnabled'])
    el(id).disabled=local;
  el('boostModelHint').textContent=local?'No external provider':
    provider==='gemini_free'?'Allowed free-tier models: '+(boostState?.google_models||[]).join(', '):
    'Use the free router or an explicitly free model ID ending in :free.';
}
async function loadBoost(){
  const request=++boostLoading;
  const button=el('boostSave');button.disabled=true;
  try{const state=await api('settings/ai-boost');if(request===boostLoading&&!settingsView.hidden)showBoostState(state)}
  catch{if(request===boostLoading)el('boostFeedback').textContent='AI boost settings unavailable.'}
  finally{if(request===boostLoading)button.disabled=!boostState}
}
el('boostProvider').onchange=()=>{
  const provider=el('boostProvider').value;
  el('boostModel').value=boostState?.providers.find(p=>p.id===provider)?.default_model||'';
  el('boostKey').value='';
  el('boostClear').checked=false;
  el('boostEnabled').checked=false;
  el('boostConfirm').checked=false;
  el('boostKeyStatus').textContent=provider===boostState?.provider?boostState.key_status:'No key saved for this selection';
  updateBoostControls();
};
el('boostClear').onchange=()=>{if(el('boostClear').checked){el('boostKey').value='';el('boostEnabled').checked=false}};
el('boostForm').onsubmit=async event=>{
  event.preventDefault();
  const button=el('boostSave');if(button.disabled)return;
  button.disabled=true;
  try{
    const provider=el('boostProvider').value;
    const payload={provider,model:el('boostModel').value.trim(),enabled:provider!=='none'&&el('boostEnabled').checked,
      free_tier_confirmed:provider!=='none'&&el('boostConfirm').checked,clear_key:el('boostClear').checked};
    const key=el('boostKey').value.trim();
    if(key)payload.api_key=key;
    const state=await api('settings/ai-boost',payload);
    showBoostState(state);
  }catch(error){el('boostFeedback').textContent=error.message}
  finally{el('boostKey').value='';button.disabled=false}
};
const aiButton=document.createElement('button');
aiButton.className='sidebtn';
quickReels.before(aiButton);
async function updateAI(){
  try{
    const status=await api('ai');
    el('health').textContent=status.ready?'● Ready':'Starting…';
    el('modelState').textContent=el('health').textContent;
    if(settingsView.hidden)return;
    el('health').style.color=status.ready?'#a8d9b0':'#f4c98e';
    el('load').textContent=(status.busy?'In use':'Idle')+' · '+status.waiting+' requests waiting';
    const current=flows;
    el('pendingAI').replaceChildren();
    for(const item of current.filter(f=>f.action==='reels')){
      const line=document.createElement('p');
      line.textContent=item.name+' · '+(item.history[0]?.status||'Ready to run');
      el('pendingAI').append(line);
    }
  }catch{el('modelState').textContent=el('health').textContent='Service offline';el('load').textContent=''}
}
ask=function(){
  if(document.querySelector('dialog[open]'))return;
  aiPanel.showModal();
  updateAI();
  el('question').focus();
};
aiButton.textContent='◈　Settings';
aiButton.onclick=()=>go(settingsSelection);
const chips=document.createElement('div');
chips.className='promptChips';
for(const message of ["Should I eat more today?","Should I rest or train?","What work is left?","How's my water?","Check my sprints","Build a sample dental clinic website"]){
  const chip=document.createElement('button');
  chip.type='button';
  chip.textContent=message;
  chip.onclick=()=>{
    if(el('sendQuestion').disabled)return;
    el('question').value=message;
    el('localChat').requestSubmit();
  };
  chips.append(chip);
}
el('localChat').prepend(chips);
el('closeAi').onclick=()=>aiPanel.close();
setInterval(()=>{if(aiPanel.open||!settingsView.hidden)updateAI()},5000);
const discoHistory=document.createElement('section');
el('localChat').before(discoHistory);
el('question').placeholder='Ask about a run or say “Run [workflow name]”';
const inspector=document.createElement('dialog');
inspector.innerHTML='<div class="row"><h2>Everything It Does</h2><button aria-label="Close trace">×</button></div><section></section>';
inspector.querySelector('button').onclick=()=>inspector.close();
document.body.append(inspector);
const traceBlocks=[
  ['Trigger','trigger'],['Boss decision','boss_decision'],['Tool calls','tool_calls'],
  ['Permission check','permission_check'],['Result','result']
];
async function showTrace(root,id){
  try{
    const trace=await api('traces/'+encodeURIComponent(id));
    root.replaceChildren();
    const build=trace.tool_calls?.find(call=>call.tool==='run_worker'&&
      call.arguments?.script==='workers/custom/site_builder.py');
    const href=build?.output?.preview;
    if(trace.result.status==='completed' && /^\/preview\/[a-z0-9][a-z0-9_-]{0,62}\/$/.test(href)){
      const link=document.createElement('a');
      link.href=href;
      link.textContent='Open Preview';
      link.className='accent';
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.style.cssText='display:inline-block;padding:8px 14px;border-radius:8px;text-decoration:none';
      root.append(link);
    }
    for(const [label,key] of traceBlocks){
      const heading=document.createElement('h3');
      heading.textContent=label;
      const block=document.createElement('pre');
      block.textContent=typeof trace[key]==='string'?trace[key]:JSON.stringify(trace[key],null,2);
      root.append(heading,block);
    }
  }catch(error){root.textContent=error.message}
}
const showManagement=management;
management=function(){
  showManagement();
  const activity=el('ops').querySelector('.surface');
  const cutoff=Date.now()-86400000;
  const runs=flows.flatMap(flow=>flow.history.map(run=>({...run,name:flow.name})))
    .filter(run=>run.time>=cutoff).sort((a,b)=>b.time-a.time);
  for(const run of runs){
    const button=document.createElement('button');
    button.className='entry';
    button.textContent=run.name+' · '+run.status;
    button.onclick=()=>{
      const content=inspector.querySelector('section');
      content.textContent='Loading trace…';
      inspector.showModal();
      showTrace(content,run.id);
    };
    activity.append(button);
  }
};
el('localChat').onsubmit=async event=>{
  event.preventDefault();
  const message=el('question').value.trim();
  const send=el('sendQuestion');
  if(!message||send.disabled)return;
  send.disabled=true;
  const prompt=document.createElement('p');
  prompt.textContent=message;
  const response=document.createElement('article');
  const answer=document.createElement('p');
  answer.textContent='Jerry is planning…';
  response.append(answer);
  discoHistory.append(prompt,response);
  el('question').value='';
  try{
    const result=await api('jerry/command',{message});
    answer.textContent=result.text;
    if(result.advisor||result.goalDrafts?.length)window.DeskAdvisor.chat(response,result);
    if(result.confirm)window.confirmQuickLog(response,result.confirm);
    const details=document.createElement('details');
    details.innerHTML='<summary>How Jerry did this</summary><section></section>';
    details.ontoggle=()=>{if(details.open)showTrace(details.querySelector('section'),result.trace_id)};
    response.append(details);
    if(['agent_plan','run_worker'].includes(result.pending_approval?.type)){
      chatApprovals.add(result.pending_approval.id);
      await refreshHireInbox();
      hireInbox.scrollIntoView({block:'nearest'});
    }else if(result.pending_approval){
      const {run_id,destination,preview}=result.pending_approval;
      const card=document.createElement('section');
      card.innerHTML='<h3>Approval required</h3><p>'+esc(destination)+'</p><pre>'+esc(preview)+'</pre>';
      for(const action of ['approve','reject']){
        const button=document.createElement('button');
        button.textContent=action==='approve'?'Approve':'Reject';
        button.onclick=async()=>{
          const buttons=[...card.querySelectorAll('button')];
          buttons.forEach(item=>item.disabled=true);
          try{
            await api(action,{id:run_id});
            card.textContent=action==='approve'?'Approved · report created':'Rejected';
            await refresh();
            if(details.open)await showTrace(details.querySelector('section'),result.trace_id);
          }catch(error){alert(error.message);buttons.forEach(item=>item.disabled=false)}
        };
        card.append(button);
      }
      response.append(card);
    }
    if(result.draft?.supported){
      const review=document.createElement('button');
      review.textContent='Review draft';
      review.onclick=()=>{
        aiPanel.close();
        builder();
        const draft=result.draft.draft;
        for(const [element,key] of Object.entries({titleInput:'name',rootPath:'root',action:'action',freq:'freq',at:'at'}))
          el(element).value=draft[key];
        sync();showAction();
      };
      response.append(review);
    }
    await refresh();
  }catch(error){answer.textContent=error.message}
  finally{send.disabled=false}
};

const mcpFields=document.createElement('section');
mcpFields.hidden=true;
mcpFields.innerHTML='<label>MCP tool<select id="mcpTool"></select></label><small id="mcpPolicy"></small><label><input id="mcpAuto" type="checkbox" style="width:auto"> Auto-approve this read-only tool</label><label>Tool arguments (JSON)<textarea id="mcpArgs">{}</textarea></label><small id="mcpSchema"></small>';
el('action').parentElement.after(mcpFields);
el('action').add(new Option('Call an MCP tool','mcp'));
let discovered=[];
function syncMcp(){
  const enabled=el('action').value==='mcp';
  mcpFields.hidden=!enabled;
  el('rootPath').required=!enabled;
  el('rootPath').parentElement.hidden=enabled;
  if(enabled)el('report').parentElement.hidden=true;
  const tool=discovered.find(item=>item.id===el('mcpTool').value);
  el('mcpAuto').disabled=!tool?.readOnly;
  if(!tool?.readOnly)el('mcpAuto').checked=false;
  el('mcpPolicy').textContent=el('mcpAuto').checked?'Auto-Approve':'Require CEO Approval';
  el('mcpSchema').textContent=tool?JSON.stringify(tool.inputSchema):'Discover tools under MCP & Tools.';
}
async function loadMcp(selectedId,auto){
  const state=await api('mcp');
  discovered=state.servers.filter(item=>item.status==='Connected').flatMap(item=>item.tools);
  el('mcpTool').replaceChildren(new Option('Choose a tool',''));
  for(const item of discovered)el('mcpTool').add(new Option(item.id,item.id));
  el('mcpTool').value=selectedId||'';
  el('mcpAuto').checked=!!auto;
  syncMcp();
  return state;
}
const baseShowAction=showAction;
showAction=function(){baseShowAction();syncMcp()};
el('action').onchange=showAction;
el('mcpAuto').onchange=syncMcp;
el('mcpTool').onchange=()=>{el('mcpAuto').checked=false;syncMcp()};
const baseBuilder=builder;
builder=function(w){
  baseBuilder(w);
  el('mcpArgs').value=JSON.stringify(w?.toolArgs||{},null,2);
  loadMcp(w?.toolId,w?.autoApprove).catch(error=>{el('mcpPolicy').textContent=error.message});
};
const baseDraft=currentDraft;
currentDraft=function(){
  const config=baseDraft();
  return config.action==='mcp'?{...config,toolId:el('mcpTool').value,
    autoApprove:el('mcpAuto').checked,toolArgs:JSON.parse(el('mcpArgs').value)}:config;
};
const mcpPanel=document.createElement('dialog');
mcpPanel.innerHTML='<div class="row"><h2>MCP &amp; Tools</h2><button id="mcpClose">Close</button></div><button id="mcpReload">Reload</button><section id="mcpStatus"></section>';
document.body.append(mcpPanel);
async function inspectMcp(reload=false){
  el('mcpStatus').textContent='Checking servers…';
  try{
    const state=reload?await api('mcp/reload',{}):await api('mcp');
    el('mcpStatus').replaceChildren();
    if(state.error)el('mcpStatus').textContent=state.error;
    for(const entry of state.servers){
      const card=document.createElement('article');
      const title=document.createElement('h3');
      title.textContent=entry.name+' · '+entry.status;
      card.append(title);
      for(const line of [entry.error,...entry.tools.map(tool=>tool.id+' · '+(tool.description||''))].filter(Boolean)){
        const text=document.createElement('p');
        text.textContent=line;
        card.append(text);
      }
      el('mcpStatus').append(card);
    }
  }catch(error){el('mcpStatus').textContent=error.message}
}
const mcpButton=document.createElement('button');
mcpButton.className='sidebtn';
mcpButton.textContent='MCP & Tools';
quickReels.before(mcpButton);
mcpButton.onclick=()=>{mcpPanel.showModal();inspectMcp()};
el('mcpClose').onclick=()=>mcpPanel.close();
el('mcpReload').onclick=()=>inspectMcp(true);
setInterval(()=>{if(mcpPanel.open)inspectMcp()},5000);

const opportunityPanel=document.createElement('dialog');
opportunityPanel.innerHTML='<div class="row"><h2>Opportunities</h2><button id="closeOpportunities">Close</button></div><button id="scanOpportunities">Scan now</button><section id="opportunityList" aria-live="polite"></section>';
document.body.append(opportunityPanel);
const opportunityButton=document.createElement('button');
opportunityButton.className='sidebtn';
opportunityButton.textContent='Opportunities';
[...document.querySelectorAll('.sidebtn')].find(button=>button.textContent.includes('Run history')).after(opportunityButton);
function actionButton(label,handler){
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  button.onclick=async()=>{
    button.disabled=true;
    try{await handler()}catch(error){alert(error.message)}
    finally{button.disabled=false}
  };
  return button;
}
async function loadOpportunities(scan=false){
  const items=scan?await api('opportunities/scan',{}):await api('opportunities');
  const list=el('opportunityList');
  list.replaceChildren();
  if(!items.length)list.textContent='No pending opportunities.';
  for(const item of items){
    const card=document.createElement('article');
    card.innerHTML='<h3>'+esc(item.title)+'</h3><p>'+esc(item.reason)+'</p>';
    const missing=JSON.parse(item.draft_payload_json).kind==='missing';
    const action=actionButton(missing?'Edit inputs':'Run',async()=>{
      if(missing){
        const flow=flows.find(w=>w.id===item.suggested_workflow_id);
        if(!flow)throw Error('Workflow unavailable.');
        opportunityPanel.close();
        builder(flow);
        return;
      }
      await api('opportunities/'+item.id+'/action',{action:'execute'});
      opportunityPanel.close();
      selected=item.suggested_workflow_id;
      await refresh();
    });
    card.append(action,actionButton('Not now',async()=>{
      await api('opportunities/'+item.id+'/action',{action:'dismiss'});
      await loadOpportunities();
    }));
    list.append(card);
  }
}
opportunityButton.onclick=()=>{
  opportunityPanel.showModal();
  loadOpportunities().catch(error=>{el('opportunityList').textContent=error.message});
};
el('closeOpportunities').onclick=()=>opportunityPanel.close();
el('scanOpportunities').onclick=async()=>{
  try{await loadOpportunities(true)}catch(error){el('opportunityList').textContent=error.message}
};
const estimate=document.createElement('label');
estimate.innerHTML='Estimated minutes saved per successful run<input id="minutesSaved" type="number" min="0" max="1440" step="1" required>';
el('titleInput').parentElement.after(estimate);
const estimateBuilder=builder;
builder=function(workflow){
  estimateBuilder(workflow);
  el('minutesSaved').value=workflow?.minutes_saved_per_run??10;
};
const estimateDraft=currentDraft;
currentDraft=function(){return {...estimateDraft(),minutes_saved_per_run:Number(el('minutesSaved').value)}};

async function fillOvernight(root,generate=false){
  const data=generate?await api('digest/generate',{}):await api('digest/latest');
  const list=root.querySelector('ul');
  list.replaceChildren();
  for(const bullet of data.digest?.bullets||['No digest generated yet.']){
    const item=document.createElement('li');
    item.textContent=bullet;
    list.append(item);
  }
  root.querySelector('small').textContent='Needs your attention · '+data.pending+' pending approvals';
}
const automationRender=render;
render=function(){
  automationRender();
  if(selected){
    const flow=flows.find(w=>w.id===selected);
    if(flow?.is_enabled===false && el('run')){
      el('run').disabled=true;
      el('run').textContent='Workflow off';
    }
    return;
  }
  const view=el('view');
  view.querySelector('.overviewlead')?.remove();
  view.querySelector('.stats')?.remove();
  const brief=document.createElement('section');
  brief.className='surface';
  brief.id='dailyBrief';
  brief.setAttribute('aria-label','Daily Brief');
  view.prepend(brief);
  const sprints=document.createElement('section');
  sprints.id='sprints';
  sprints.className='surface';
  sprints.innerHTML='<div class="row"><h2>Sprints</h2><button>＋ New sprint</button></div><div class="sprintGrid" aria-live="polite"></div>';
  sprints.querySelector('button').onclick=openSprintDialog;
  brief.after(sprints);
  refreshSprints();
  const cards=el('cards');
  if(!cards)return;
  const header=cards.previousElementSibling;
  header.textContent='Automations';
  const stats=document.createElement('p');
  header.after(stats);
  api('automations/stats').then(data=>{
    stats.textContent=flows.filter(w=>w.is_enabled).length+' of '+flows.length+' on · '+data.runs+
      ' runs this month · ~'+(data.minutes/60).toFixed(1)+' hours saved';
  }).catch(error=>{stats.textContent=error.message});
  for(const [index,card] of [...cards.querySelectorAll(':scope > button')].entries()){
    const flow=flows[index];
    const box=document.createElement('article');
    card.before(box);
    const toggle=actionButton(flow.is_enabled?'On':'Off',async()=>{
      await api('automations/enabled',{id:flow.id,enabled:!flow.is_enabled});
      await refresh();
    });
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-label',flow.name+' enabled');
    toggle.setAttribute('aria-checked',String(!!flow.is_enabled));
    box.append(card,toggle);
  }
};

// Use a separate selection so no workflow ID can shadow the team view.
const teamSelection=Symbol('team');
let teamData={agents:[],pending:[],history:[]},teamRequest=0;
const chatApprovals=new Set();
const hireInbox=document.createElement('section');
const hireStatus=document.createElement('small');
hireStatus.setAttribute('role','status');
el('localChat').before(hireStatus,hireInbox);
async function refreshHireInbox(){
  hireStatus.textContent='';
  try{await syncTeam();renderChatApprovals()}
  catch(error){
    hireStatus.textContent=/^(Invalid request|Unknown endpoint)$/.test(error.message)
      ?'Restart Deskwork to load My AI Team approvals.'
      :'Could not refresh hire approvals. '+error.message;
  }
}
function inspectPlan(id){
  inspector.showModal();
  showTrace(inspector.querySelector('section'),id);
}
function hireCard(record){
  if(record.type==='create_worker'||record.type==='run_worker')return workerCard(record);
  const card=document.createElement('article');
  card.className='hireCard';
  const plan=JSON.parse(record.preview);
  const steps=plan.steps.map(step=>'<li>'+esc(step.task)+' · <small>'+
    esc(step.resource?.name||'Needs review')+'</small></li>').join('');
  card.innerHTML='<small>CEO approval · Registration only</small><h3>'+esc(record.workflow)+'</h3>'+
    '<p>'+esc(plan.specialist.role)+'</p><ol>'+steps+'</ol><p>'+esc(record.destination)+'</p><details><summary>Review exact plan and permissions</summary><pre>'+
    esc(record.preview)+'</pre></details>';
  for(const action of ['approve','reject']){
    const button=actionButton(action==='approve'?'Approve hire':'Reject',async()=>{
      try{await api(action,{id:record.id,type:record.type})}
      finally{await syncTeam()}
    });
    if(action==='approve')button.className='accent';
    card.append(button);
  }
  card.append(actionButton('Trace',()=>inspectPlan(record.id)));
  return card;
}
function renderTeam(){
  el('crumb').textContent='My AI Team';
  const root=el('view');
  root.innerHTML='<div class="row"><div><small>LOCAL WORKSPACE</small><h1>My AI Team</h1></div>'+
    '<button class="accent" id="hireAgent">+ Hire Agent</button></div>'+
    '<p>Each worker creation and each run requires separate CEO approval.</p>'+
    '<section class="teamGrid"></section><h2 class="section">Pending approvals</h2><section id="hireQueue"></section>'+
    '<h2 class="section">Recent delegations</h2><section id="teamHistory" class="surface"></section>';
  el('hireAgent').onclick=()=>el('hireDialog').showModal();
  for(const agent of teamData.agents){
    const card=document.createElement('article');
    const enabled=agent.status==='enabled';
    card.innerHTML='<div class="row"><h3>'+esc(agent.name)+'</h3></div><p>'+esc(agent.role)+'</p>'+
      '<small>'+agent.runs+' planning runs · '+agent.workerRuns+' worker runs</small><p>Tools · '+esc(agent.tools.join(', ')||'None')+'</p>';
    const toggle=actionButton(enabled?'On':'Off',async()=>{
      await api('agents/enabled',{id:agent.id,enabled:!enabled});
      await syncTeam();
    });
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-label',agent.name+' enabled');
    toggle.setAttribute('aria-checked',String(enabled));
    card.querySelector('.row').append(toggle);
    if(enabled && agent.id!=='agent_builder')card.append(actionButton('Worker request',()=>openWorker(agent)));
    root.querySelector('.teamGrid').append(card);
  }
  el('hireQueue').replaceChildren(...teamData.pending.map(hireCard));
  if(!teamData.pending.length)el('hireQueue').textContent='No pending approvals.';
  for(const item of teamData.history){
    const button=actionButton(item.name+' · '+item.status+' · View trace',()=>inspectPlan(item.id));
    button.className='entry';
    el('teamHistory').append(button);
  }
  if(!teamData.history.length)el('teamHistory').textContent='No planning runs yet.';
}
const workspaceTools=document.createElement('details');
workspaceTools.id='workspaceTools';
workspaceTools.innerHTML='<summary>Workspace &amp; Tools</summary><nav aria-label="Workflows"></nav>';
const workspaceNav=workspaceTools.querySelector('nav');
const sidebar=document.querySelector('aside');
el('teamTab').after(aiButton,workspaceTools);
for(const item of sidebar.querySelectorAll(':scope > .sidebtn, :scope > small')){
  if(item===aiButton||item===el('teamTab'))continue;
  if(item.matches('small')||item.getAttribute('onclick')==='ask()')item.remove();
  else workspaceTools.append(item);
}
const digestPanel=document.createElement('dialog');
digestPanel.innerHTML='<div class="row"><h2>Overnight digest</h2><button aria-label="Close digest">×</button></div><small></small><ul></ul>';
document.body.append(digestPanel);
digestPanel.querySelector('button').onclick=()=>digestPanel.close();
async function showDigest(generate=false){
  try{await fillOvernight(digestPanel,generate)}
  catch(error){digestPanel.querySelector('small').textContent=error.message}
}
digestPanel.querySelector('.row').append(actionButton('Refresh Digest',()=>showDigest(true)));
const digestButton=actionButton('Overnight digest',()=>{digestPanel.showModal();showDigest()});
digestButton.className='sidebtn';
workspaceTools.append(digestButton);
const workspaceStyle=document.createElement('style');
workspaceStyle.textContent=`
  #workspaceTools summary{cursor:pointer;list-style:none;font-size:13px;padding:10px 5px}
  #workspaceTools summary::after{content:' ▾'}
  #workspaceTools[open] summary::after{content:' ▴'}
  #workspaceTools nav{background:#ffffff08;border-radius:8px}
  aside .sidebtn{display:block}
  #workspaceTools nav{display:block;max-height:32vh;overflow:auto}
  #workspaceTools nav button{width:100%;white-space:normal}
  #settingsView{max-width:840px;margin:24px auto}
  #settingsView[hidden],#view[hidden]{display:none}
  #dailyBrief,#sprints{margin-top:16px}
  #dailyBrief{padding:clamp(16px,3vw,32px)}
  #dailyBrief h1{margin:0 0 16px}
  .modelBadge{display:inline-block;white-space:nowrap;border:1px solid var(--edge);border-radius:20px;padding:4px 10px;margin-bottom:14px}
`;
document.head.append(workspaceStyle);
const renderWorkspace=render;
render=function(){
  const settings=selected===settingsSelection;
  const entering=settings && settingsView.hidden;
  if(!settings && !settingsView.hidden){
    boostLoading++;
    el('boostKey').value='';
  }
  settingsView.hidden=!settings;
  el('view').hidden=settings;
  aiButton.setAttribute('aria-current',settings?'page':'false');
  renderWorkspace();
  workspaceNav.replaceChildren(...Array.from(el('nav').children).slice(1));
  if(settings){
    el('crumb').textContent='Settings';
    if(entering){loadBoost();updateAI()}
  }
  el('teamTab').setAttribute('aria-current',selected===teamSelection?'page':'false');
  if(selected===teamSelection)renderTeam();
  else if(!selected && teamData.pending.length){
    el('review').querySelector(':scope > p')?.remove();
    el('review').prepend(...teamData.pending.map(hireCard));
  }
  if(!selected){
    const ops=el('ops');
    if(!ops.firstElementChild.querySelector('.entry'))ops.firstElementChild.remove();
    if(!el('review').querySelector('article,button'))el('review').parentElement.remove();
    if(!ops.children.length)ops.remove();
    else if(ops.children.length===1)ops.style.gridTemplateColumns='1fr';
  }
};
function renderChatApprovals(){
  hireInbox.replaceChildren(...teamData.pending.filter(item=>chatApprovals.has(item.id)).map(hireCard));
}
async function syncTeam(){
  const request=++teamRequest;
  const data=await api('agents');
  if(request!==teamRequest||JSON.stringify(data)===JSON.stringify(teamData))return;
  teamData=data;
  renderChatApprovals();
  if(!selected||selected===teamSelection)render();
}
el('teamTab').onclick=()=>{
  go(teamSelection);
  syncTeam().catch(error=>alert(error.message));
};
el('hireForm').onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('.accent');
  button.disabled=true;
  try{
    const result=await api('agents/draft',Object.fromEntries(new FormData(form)));
    if(!result.pending_approval)throw Error(result.text);
    form.reset();
    el('hireDialog').close();
    await syncTeam();
  }catch(error){alert(error.message)}
  finally{button.disabled=false}
};
syncTeam().catch(error=>console.error(error));
setInterval(()=>syncTeam().catch(()=>{}),4000);

const workerDialog=document.createElement('dialog');
workerDialog.innerHTML=`<form>
  <div class="row"><h2>Worker request</h2><button type="button">Cancel</button></div>
  <p></p>
  <label>Action<select name="mode">
    <option value="draft">Builder · Draft from a goal</option>
    <option value="source">Builder · Propose exact source</option>
    <option value="run">Specialist · Request one run</option>
  </select></label>
  <label>Worker path<input name="script" required maxlength="85" placeholder="workers/custom/summary.py"></label>
  <label data-mode="draft">Goal<textarea name="goal" maxlength="800" rows="4"></textarea></label>
  <label data-mode="source">Exact Python or Node source<textarea name="source" rows="9" spellcheck="false"></textarea></label>
  <section data-mode="run">
    <label>Client folder<input name="output" value="clients/preview"></label>
    <label>Arguments as a JSON array<textarea name="args" rows="3">["--dry-run"]</textarea></label>
    <small>Custom scripts accept an optional --label value and --dry-run. Maps requires a place URL, the matching client folder and --dry-run.</small>
    <button type="button" id="mapsExample">Fill Maps dry-run arguments</button>
  </section>
  <p>Offline sandbox · 60 seconds · Dry runs save no files. Other runs save stdout as result.txt in the client folder.</p>
  <button class="accent">Request CEO review</button>
</form>`;
document.body.append(workerDialog);
const workerForm=workerDialog.querySelector('form');
const fields=workerForm.elements;
workerForm.querySelector('button').onclick=()=>workerDialog.close();
fields.mode.onchange=()=>{
  for(const row of workerForm.querySelectorAll('[data-mode]')){
    row.style.display=row.dataset.mode===fields.mode.value?'':'none';
  }
};
el('mapsExample').onclick=()=>{
  fields.script.value='workers/custom/gmaps_scraper.py';
  fields.args.value=JSON.stringify(['PASTE_HTTPS_GOOGLE_MAPS_PLACE_URL',fields.output.value,'--dry-run']);
};
function openWorker(agent){
  workerForm.reset();
  workerForm.dataset.agent=agent.id;
  workerForm.querySelector('p').textContent=agent.name;
  fields.mode.onchange();
  workerDialog.showModal();
}
workerForm.onsubmit=async event=>{
  event.preventDefault();
  const submit=workerForm.querySelector('.accent');
  submit.disabled=true;
  try{
    const body={agent_id:workerForm.dataset.agent,script:fields.script.value.trim()};
    const run=fields.mode.value==='run';
    if(run){
      body.output=fields.output.value.trim();
      body.args=JSON.parse(fields.args.value);
    }else if(fields.mode.value==='source')body.source=fields.source.value;
    else body.goal=fields.goal.value;
    await api(run?'workers/run':'workers/create',body);
    workerDialog.close();
    await syncTeam();
    el('hireQueue')?.scrollIntoView({block:'nearest'});
  }catch(error){alert(error.message)}
  finally{submit.disabled=false}
};
function workerCard(record){
  const card=document.createElement('article');
  card.className='hireCard';
  const create=record.type==='create_worker';
  card.innerHTML='<small>CEO approval · '+(create?'Create only':'Run once')+'</small>'+
    '<h3>'+esc(record.workflow)+'</h3><p></p><pre></pre>';
  card.querySelector('p').textContent=record.destination;
  card.querySelector('pre').textContent=record.preview;
  for(const action of ['approve','reject']){
    const button=actionButton(action==='reject'?'Reject':create?'Approve creation':'Approve run',async()=>{
      try{
        const result=await api(action,{id:record.id,type:record.type});
        if(result.status==='failed')alert(result.error+' See trace for details.');
        if(result.status==='completed' && result.preview)inspectPlan(record.id);
      }finally{await syncTeam()}
    });
    if(action==='approve')button.className='accent';
    card.append(button);
  }
  card.append(actionButton('Trace',()=>inspectPlan(record.id)));
  return card;
}

async function refreshBrief(){
  const panel=el('dailyBrief');
  if(!panel)return;
  const request=++briefRequest;
  try{
    const brief=await api('daily-brief');
    if(!panel.isConnected||request!==briefRequest)return;
    const key=JSON.stringify(brief);
    if(panel.dataset.state===key)return;
    panel.dataset.state=key;
    panel.innerHTML='<h1></h1><h2>Daily Brief</h2><ol></ol><div class="promptChips" aria-label="Ask Jerry"></div>';
    panel.querySelector('h1').textContent=brief.greeting;
    const list=panel.querySelector('ol');
    for(const text of brief.topPriorities){
      const item=document.createElement('li');
      item.textContent=text;
      list.append(item);
    }
    if(!brief.topPriorities.length)list.replaceWith('Nothing needs your attention right now.');
    if(brief.streakAlert){
      const alert=document.createElement('p');
      alert.className='joker';
      alert.style.whiteSpace='normal';
      alert.textContent=brief.streakAlert;
      panel.querySelector('.promptChips').before(alert);
    }
    for(const question of brief.quickChips){
      const button=document.createElement('button');
      button.textContent=question;
      button.onclick=()=>{
        ask();
        if(el('sendQuestion').disabled)return;
        el('question').value=question;
        el('localChat').requestSubmit();
        discoHistory.lastElementChild?.scrollIntoView({block:'center'});
      };
      panel.querySelector('.promptChips').append(button);
    }
  }catch(error){
    if(request===briefRequest){
      delete panel.dataset.state;
      panel.textContent='Daily Brief unavailable. '+error.message;
    }
  }
}
let briefRequest=0;
const presetArea=document.createElement('section');
presetArea.innerHTML='<h3>Start from a preset</h3><div class="promptChips"></div><small>Or customize your own sprint below.</small>';
el('sprintForm').querySelector('label').before(presetArea);
async function openSprintDialog(){
  const dialog=el('sprintDialog');
  dialog.showModal();
  dialog.scrollTop=0;
  const buttons=presetArea.querySelector('.promptChips');
  buttons.textContent='Loading presets…';
  try{
    const presets=await api('sprints/presets');
    buttons.replaceChildren();
    for(const preset of presets){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=preset.title;
      button.title=preset.difficulty+' · '+preset.target_days+' days · '+preset.jokers_total+' Jokers';
      button.onclick=()=>startSprint(preset);
      buttons.append(button);
    }
  }catch(error){buttons.textContent='Presets unavailable. '+error.message}
}
async function startSprint(data){
  const form=el('sprintForm'), submit=form.querySelector('.accent');
  if(submit.disabled)return;
  const controls=form.querySelectorAll('.accent,.promptChips button');
  controls.forEach(button=>button.disabled=true);
  try{
    await api('sprints',data);
    form.reset();
    el('sprintDialog').close();
    await refreshSprints();
  }catch(error){alert(error.message)}
  finally{controls.forEach(button=>button.disabled=false)}
}
el('sprintForm').onsubmit=async event=>{
  event.preventDefault();
  const data=Object.fromEntries(new FormData(event.currentTarget));
  await startSprint({...data,target_days:Number(data.target_days),jokers_total:Number(data.jokers_total)});
};
let sprintRequest=0;
async function refreshSprints(){
  refreshBrief();
  const grid=document.querySelector('#sprints .sprintGrid');
  if(!grid)return;
  const request=++sprintRequest;
  try{
    const rows=await api('sprints');
    if(request!==sprintRequest||!grid.isConnected)return;
    const today=new Date().toLocaleDateString('sv-SE');
    const active=rows.filter(row=>row.status==='active');
    const cards=active.map(row=>{
      const card=document.createElement('article');
      const done=row.last_checkin_date===today;
      card.innerHTML='<div class="row"><b></b><span class="joker">✦ '+row.jokers_remaining+' Joker'+(row.jokers_remaining===1?'':'s')+'</span></div>'+
        '<progress aria-label="Sprint progress" value="'+row.completed_days+'" max="'+row.target_days+'"></progress>'+
        '<div class="row"><small>'+row.completed_days+' / '+row.target_days+' days · '+row.difficulty+'</small><button class="accent"></button></div>';
      card.querySelector('b').textContent=row.title;
      const button=card.querySelector('button');
      button.textContent=done?'Checked in ✓':'Check In';
      button.disabled=done;
      button.onclick=async()=>{
        button.disabled=true;
        try{await api('sprints/'+row.id+'/checkin',{});await refreshSprints()}
        catch(error){button.disabled=false;alert(error.message)}
      };
      return card;
    });
    grid.replaceChildren(...cards);
    if(!active.length)grid.textContent='No active sprints. Set a daily goal to get started.';
    const closed=rows.filter(row=>row.status!=='active');
    if(closed.length){
      const history=document.createElement('details');
      history.innerHTML='<summary>Past sprints ('+closed.length+')</summary>';
      for(const row of closed){
        const line=document.createElement('p');
        line.textContent=row.title+' · '+row.status+' · '+row.completed_days+'/'+row.target_days+' days';
        history.append(line);
      }
      grid.append(history);
    }
  }catch(error){if(request===sprintRequest)grid.textContent=error.message}
}
window.addEventListener('focus',refreshSprints);
setInterval(refreshSprints,60000);
