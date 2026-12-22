'use strict';
// Run with Node 22.18+ on the Windows machine that hosts Deskwork.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {spawn, fork, execFileSync} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: sleep} = require('node:timers/promises');
// Allow the scan to be tested without launching the verification server.
if (require.main !== module) {
  module.exports = scan;
  return;
}
process.emitWarning = ((emit) => (warning,...args) => {
  if(String(warning).startsWith('SQLite is an experimental feature'))return;
  emit(warning,...args);
})(process.emitWarning.bind(process));
const {DatabaseSync} = require('node:sqlite');

const app = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwork-verify-'));
const data = path.join(root,'data');
const workspace=fs.realpathSync.native(root);
const workerFolder=path.join(workspace,'workers','custom');
fs.mkdirSync(workerFolder,{recursive:true});
for(const file of ['gmaps_scraper.py','site_builder.py','pitch_generator.py'])
  fs.copyFileSync(path.join(app,'workers','custom',file),path.join(workerFolder,file));
// Keep the Windows runtime lookup isolated on hosts without LOCALAPPDATA.
process.env.LOCALAPPDATA ||= root;
const ollama = 'http://localhost:11434';
const model = 'qwen3-vl:2b';
const malformedPlanPrompt='Please plan a website for a dental clinic from a Google Business link and identify the specialists needed';
const malformedPlanFixture=path.join(root,'malformed-ollama.cjs');
fs.writeFileSync(malformedPlanFixture,`
  const originalFetch=globalThis.fetch;
  globalThis.fetch=(url,options)=>{
    if(url==='http://127.0.0.1:11434/api/chat' && options?.body){
      const {messages}=JSON.parse(options.body);
      const routing=messages?.[0]?.content.startsWith('Route a Deskwork command.');
      if(routing && JSON.parse(messages[1].content).message===${JSON.stringify(malformedPlanPrompt)})
        return Promise.resolve(Response.json({message:{content:'{"intent":"draft_plan'}}));
    }
    return originalFetch(url,options);
  };
`);
let service, runtime, db, base, failures=0;
let diagnostic='';
const children = new Set();
function supervise(child) {
  children.add(child);
  child.stderr.on('data', chunk => { diagnostic=(diagnostic+chunk).slice(-1500); });
  child.once('exit',()=>children.delete(child));
  child.once('error',err=>{diagnostic=err.message;children.delete(child)});
  return child;
}
async function until(check, timeout=30000) {
  const deadline=Date.now()+timeout;
  do {
    const value=await check();
    if(value)return value;
    await sleep(350);
  } while(Date.now()<deadline);
  throw Error('Timeout waiting for service or run. '+diagnostic);
}
async function getJson(url,body,timeout=120000) {
  const options={signal:AbortSignal.timeout(timeout),redirect:'error'};
  if(body!==undefined)Object.assign(options,{
    method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  const response=await fetch(url,options);
  const result=await response.json();
  if(!response.ok)throw Error(result.error||String(response.status));
  return result;
}
const api=(route,body)=>getJson(base+'/api/'+route,body);
async function startOllama(){
  const tags=()=>getJson(ollama+'/api/tags',undefined,2500);
  try {return await tags()} catch(error){
    if(error.cause?.code!=='ECONNREFUSED')throw error;
  }
  const home=path.join(process.env.LOCALAPPDATA,'Deskwork');
  const binary=['runtime','cpu'].map(dir=>path.join(home,dir,'ollama.exe')).find(file=>fs.existsSync(file));
  assert(binary,'Install the Deskwork Ollama runtime or start Ollama on 11434');
  runtime=supervise(spawn(binary,['serve'],{
    windowsHide:true,stdio:['ignore','ignore','pipe'],
    env:{...process.env,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_NO_CLOUD:'1',
      OLLAMA_MODELS:path.join(fs.realpathSync.native(home),'runtime','models'),OLLAMA_NUM_PARALLEL:'1',OLLAMA_CONTEXT_LENGTH:'4096'}
  }));
  return until(async()=>{try{return await tags()}catch{return false}});
}
async function startApp(){
  const probe=net.createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  base='http://127.0.0.1:'+port;
  service=supervise(fork(path.join(app,'server.mjs'),[],{
    cwd:app,windowsHide:true,stdio:['ignore','ignore','pipe','ipc'],
    execArgv:[...process.execArgv,'--require',malformedPlanFixture],
    env:{...process.env, DESKWORK_DATA:data,DESKWORK_WORKSPACE:workspace,DESKWORK_PORT:String(port),
         DESKWORK_OLLAMA_PORT:'11434',DESKWORK_EXTERNAL_OLLAMA:'1'}
  }));
  // A pending Promise alone cannot keep Node alive after the child exits.
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(Error('Backend readiness timed out')),15000);
    const exited=(code,signal)=>finish(Error('Backend exited before readiness: '+(signal||'code '+code)));
    const ready=event=>finish(event?.ready===true?null:Error('Invalid backend readiness signal'));
    function finish(error){
      clearTimeout(timer);
      service.off('exit',exited).off('message',ready).off('error',finish);
      if(error)reject(error);
      else resolve();
    }
    service.once('exit',exited).once('message',ready).once('error',finish);
  });
  assert.deepEqual(await api('state'),[]);
  db=new DatabaseSync(path.join(data,'workspace.sqlite'),{readOnly:true});
}
async function test(name,fn){
  try{await fn(); console.log('PASS  '+name)}
  catch(error){failures++;console.error('FAIL  '+name+' — '+error.message)}
}
function fixture(name) {
  const folder=path.join(root,name);
  fs.mkdirSync(folder);
  return folder;
}
async function create(folder,action='inventory',report=false) {
  const config={name:'Verify '+action,root:folder,action,report,lookup:false,freq:'manual',at:'09:00'};
  const {id}=await api('save',config);
  assert(id);
  return {...config,id};
}
async function workflow(id){
  return (await api('state')).find(w=>w.id===id);
}
async function run(id){
  await api('run',{id});
  const record=await until(async()=>{
    const latest=(await workflow(id)).history[0];
    if(latest&&!['Queued','Researching','MCP executing'].includes(latest.status))return latest;
  },780000);
  assert(!['Failed','Partial','Interrupted'].includes(record.status),record.result);
  return record;
}
function scan(app){
  const banned=/\b(codex|chatgpt|openai|anthropic|gemini|claude|openrouter|groq|azure_openai|mistral_api_key)\b|(?:openai|anthropic|gemini|groq|openrouter)_api_key/gi;
  const files=fs.readdirSync(app,{recursive:true}).filter(file=>
    !/^(scripts|node_modules|graphify-out)[\\/]/.test(file)&&!file.split(path.sep).includes('node_modules')&&/\.(?:m?js|cjs|ts|py|cmd|ps1|html)$/i.test(file));
  assert(files.includes('server.mjs')&&files.includes('reel.py'));
  assert(files.some(file=>file.split(path.sep).join('/')==='src/cloudBoost.mjs'));
  for(const file of files){
    const content=fs.readFileSync(path.join(app,file),'utf8');
    const reviewedBoost=file.split(path.sep).join('/')==='src/cloudBoost.mjs';
    // Keep the original ban everywhere else. Only these two explicitly reviewed
    // provider words and fixed endpoints may occur in the opt-in module.
    for(const [name] of content.matchAll(banned))
      assert(reviewedBoost&&['gemini','openrouter'].includes(name.toLowerCase()),'Unexpected provider reference in '+file);
    for(const [,domain] of content.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)){
      const local=['127.0.0.1','localhost','en.wikipedia.org','api.github.com','www.instagram.com'].includes(domain);
      const optional=reviewedBoost&&['generativelanguage.googleapis.com','openrouter.ai'].includes(domain);
      assert(local||optional,'Review network host '+domain+' in '+file);
    }
  }
}
async function verifyCloudBoost(){
  const {createCloudBoost}=await import('../src/cloudBoost.mjs');
  const settingsDb=new DatabaseSync(':memory:');
  const dummyKey='fake-test-only-key-not-a-real-credential';
  const schema={type:'object',required:['ok'],additionalProperties:false,properties:{ok:{type:'boolean'}}};
  let network=0,local=0,mode='ok',last;
  const boost=createCloudBoost(settingsDb,{
    localGenerate:async()=>{local++;return {ok:false}},
    fetchImpl:async(url,options)=>{
      network++;last={url,options,body:JSON.parse(options.body)};
      if(mode==='network')throw Error('simulated network failure '+dummyKey);
      if(mode==='rate')return Response.json({error:dummyKey},{status:429});
      const text=mode==='malformed'?'not JSON':mode==='schema'?'{"ok":"wrong"}':'{"ok":true}';
      if(url.includes('generativelanguage.googleapis.com'))
        return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
      return Response.json({choices:[{finish_reason:'stop',message:{content:text}}]});
    }
  });
  try{
    assert.equal(boost.settings().enabled,false);
    assert.equal(boost.settings().provider,'none');
    assert.deepEqual(await boost.generateHeavyPlanOrCode('draft',schema),{ok:false});
    assert.equal(network,0);
    const google={provider:'gemini_free',model:'gemini-3.8-flash',enabled:true,
      free_tier_confirmed:true,api_key:dummyKey};
    assert.throws(()=>boost.save({...google,free_tier_confirmed:false}),/confirmation/);
    assert.throws(()=>boost.save({...google,model:'paid-only-model'}),/free model/);
    const settings=boost.save(google);
    assert.equal(settings.has_api_key,true);
    assert(!JSON.stringify(settings).includes(dummyKey));
    assert(!Object.hasOwn(settings,'api_key'));
    assert.deepEqual(await boost.generateHeavyPlanOrCode('draft',schema),{ok:true});
    assert.equal(last.options.headers['x-goog-api-key'],dummyKey);
    assert(!last.url.includes(dummyKey));
    assert.equal(last.options.redirect,'error');
    assert.equal(last.body.generationConfig.responseMimeType,'application/json');
    for(const failure of ['network','rate','malformed','schema']){
      mode=failure;
      assert.deepEqual(await boost.generateHeavyPlanOrCode('draft',schema),{ok:false});
    }
    assert.equal(local,5);
    assert.throws(()=>boost.save({provider:'openrouter_free',model:'paid/model',enabled:true,
      free_tier_confirmed:true,api_key:dummyKey}),/free model/);
    assert.throws(()=>boost.save({provider:'openrouter_free',model:'openrouter/free',enabled:true,
      free_tier_confirmed:true}),/validly formatted key/);
    boost.save({provider:'openrouter_free',model:'openrouter/free',enabled:true,
      free_tier_confirmed:true,api_key:dummyKey});
    mode='ok';
    const trace={tool_calls:[]};
    await boost.withTrace(trace,()=>boost.generateHeavyPlanOrCode('draft',schema));
    trace.tool_calls.push({tool:'ollama.plan',arguments:{choices:1},output:'Draft ready'});
    boost.annotateTrace(trace);
    assert.equal(trace.tool_calls[0].tool,'cloud.plan');
    assert.equal(last.body.model,'openrouter/free');
    assert.equal(last.body.provider.allow_fallbacks,false);
    assert.deepEqual(last.body.provider.max_price,{prompt:0,completion:0,request:0,image:0});
    const previous=network;
    boost.save({provider:'openrouter_free',model:'openrouter/free',enabled:false,free_tier_confirmed:true});
    assert.equal(boost.settings().has_api_key,true);
    assert.deepEqual(await boost.generateHeavyPlanOrCode('draft',schema),{ok:false});
    assert.equal(network,previous);
    boost.save({provider:'none',model:'',enabled:false,free_tier_confirmed:false});
    assert.equal(boost.settings().has_api_key,false);
    const reopened=createCloudBoost(settingsDb);
    assert.equal(reopened.settings().enabled,false);
    assert.equal(reopened.settings().provider,'none');
  }finally{settingsDb.close()}
}
async function main(){
  await startApp();
  await test('Local Ollama · model, JSON at temperature 0, provider scan',async()=>{
    scan(app);
    await verifyCloudBoost();
    const initial=await api('settings/ai-boost');
    assert.equal(initial.enabled,false);
    assert.equal(initial.provider,'none');
    assert.equal(initial.has_api_key,false);
    const saved=await api('settings/ai-boost',{provider:'none',model:'',enabled:false,free_tier_confirmed:false});
    assert.equal(saved.enabled,false);
    assert(!Object.hasOwn(saved,'api_key'));
    const tags=await startOllama();
    assert(tags.models.some(item=>item.name===model),'Missing '+model);
    const status=await api('ai');
    assert(status.ready&&status.model===model);
    const result=await getJson(ollama+'/api/chat',{
      model,stream:false,think:false,format:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']},
      options:{temperature:0,num_predict:64,num_ctx:4096},
      messages:[{role:'user',content:'Return only JSON with one boolean field ok set to true.'},{role:'assistant',content:'JSON: '}]
    },240000);
    assert.equal(result.model,model);
    assert.deepEqual(JSON.parse(result.message.content),{ok:true});
  });
  await test('SQLite workflow create, read, update and delete',async()=>{
    const config=await create(fixture('crud'));
    const query=db.prepare('SELECT config FROM workflows WHERE id=?');
    assert.equal(JSON.parse(query.get(config.id).config).name,config.name);
    assert.equal((await workflow(config.id)).action,'inventory');
    await api('save',{...config,name:'Updated',action:'lines'});
    assert.equal((await workflow(config.id)).name,'Updated');
    assert.equal(JSON.parse(query.get(config.id).config).action,'lines');
    await api('delete',{id:config.id});
    assert.equal(query.get(config.id),undefined);
    assert.equal(await workflow(config.id),undefined);
  });
  await test('Live Windows folder · two files, then three',async()=>{
    const folder=fixture('live');
    const names=['one.txt','two.txt','three.txt'];
    for(const name of names.slice(0,2))fs.writeFileSync(path.join(folder,name),'sample');
    const {id}=await create(folder);
    for(const count of [2,3]){
      if(count===3)fs.writeFileSync(path.join(folder,names[2]),'sample');
      const record=await run(id);
      assert.equal(record.status,'Completed');
      assert.deepEqual(record.result.split('\n').map(line=>line.split(' · ')[0]).sort(),names.slice(0,count).sort());
      assert.equal(fs.readdirSync(folder).length,count);
      for(const name of names.slice(0,count))assert.equal(fs.readFileSync(path.join(folder,name),'utf8'),'sample');
    }
    await api('delete',{id});
  });
  await test('Approval gate · SQLite pause, exact write, replay and rejection',async()=>{
    const folder=fixture('reports');
    fs.writeFileSync(path.join(folder,'sample.txt'),'three test words');
    const {id}=await create(folder,'words',true);
    const row=await run(id);
    assert.equal(row.status,'Awaiting approval');
    const get=db.prepare('SELECT * FROM pending_approval WHERE run_id=?');
    const pending=get.get(row.id);
    assert.equal(pending.status,'pending');
    assert.equal(pending.destination,row.dest);
    assert.equal(pending.preview,'sample.txt · 3 words');
    assert.deepEqual(fs.readdirSync(folder),['sample.txt']);
    assert.equal(fs.existsSync(row.dest),false);
    await api('approve',{id:row.id});
    assert.equal(get.get(row.id).status,'approved');
    assert.equal(fs.readFileSync(row.dest,'utf8'),pending.preview);
    await assert.rejects(api('approve',{id:row.id}),/already been resolved/);
    const second=await run(id);
    await api('reject',{id:second.id});
    assert.equal(get.get(second.id).status,'rejected');
    assert.equal(fs.existsSync(second.dest),false);
    await api('delete',{id});
    assert.equal(get.get(row.id),undefined);
  });
  await test('POST /api/workflows/draft · supported, unsupported, no auto-save',async()=>{
    const before=await api('state');
    const good=await api('workflows/draft',{prompt:'Count words in my notes every day at 8 pm'});
    assert.equal(good.supported,true);
    assert.equal(good.draft.action,'words');
    assert.equal(good.draft.freq,'daily');
    assert.equal(good.draft.at,'20:00');
    assert.deepEqual(await api('state'),before);
    const bad=await api('workflows/draft',{prompt:'Post this to Instagram'});
    assert.equal(bad.supported,false);
    assert.equal(bad.action,'unsupported');
    assert.equal(bad.draft,null);
    assert.deepEqual(await api('state'),before);
  });
  await test('Reel duplicate prevention · real video, second run skipped',async()=>{
    const folder=fixture('video');
    execFileSync('py',['-3','-B','-c',videoScript,path.join(folder,'sample.mp4')],{windowsHide:true});
    const {id}=await create(folder,'reels');
    const first=await run(id);
    assert.equal(first.status,'Completed');
    assert.match(first.result,/^Saved · /);
    const reports=()=>fs.readdirSync(folder,{recursive:true}).filter(f=>f.endsWith('.md'));
    assert.equal(reports().length,1);
    const file=path.join(folder,reports()[0]);
    const original=fs.readFileSync(file,'utf8');
    assert.match(original,/Local AI summary/);
    const modified=fs.statSync(file).mtimeMs;
    const next=await run(id);
    assert.notEqual(next.id,first.id);
    assert.equal(next.result,'Already filed · '+file);
    assert.equal(reports().length,1);
    assert.equal(fs.statSync(file).mtimeMs,modified);
    assert.equal(fs.readFileSync(file,'utf8'),original);
    await api('delete',{id});
  });
  await test('MCP discovery, read, approval, write and trace',async()=>{
    const registry=await api('mcp/reload',{});
    const server=registry.servers.find(item=>item.name==='deskwork-test');
    assert.equal(server?.status,'Connected',server?.error||registry.error);
    assert.equal(server.tools.length,2);
    const save=async(name,toolId)=> (await api('save',{
      name,action:'mcp',freq:'manual',at:'09:00',toolId,toolArgs:{},autoApprove:true
    })).id;
    const reader=await save('Read counter','mcp:deskwork-test:read_count');
    const writer=await save('Increase counter','mcp:deskwork-test:increment');
    const count=record=>JSON.parse(JSON.parse(record.result).content[0].text).count;
    assert.equal(count(await run(reader)),0);
    const pending=await run(writer);
    assert.equal(pending.status,'Awaiting approval');
    assert.equal((await api('traces/'+pending.id)).tool_calls.length,0);
    assert.equal(count(await run(reader)),0);
    await api('approve',{id:pending.id});
    assert.equal(count(await run(reader)),1);
    const trace=await api('traces/'+pending.id);
    assert.equal(trace.permission_check,'approved_by_user');
    assert.equal(trace.tool_calls[0].server,'deskwork-test');
    assert.equal(trace.tool_calls[0].tool,'increment');
    assert.deepEqual(trace.tool_calls[0].arguments,{});
    assert.match(trace.tool_calls[0].output,/count/);
    await assert.rejects(api('approve',{id:pending.id}),/resolved/);
    const rejected=await run(writer);
    await api('reject',{id:rejected.id});
    assert.equal(count(await run(reader)),1);
    await api('delete',{id:reader});
    await api('delete',{id:writer});
  });
  await test('Overnight digest, opportunities, approvals and automation settings',async()=>{
    const input=fixture('night');
    fs.writeFileSync(path.join(input,'notes.txt'),'night shift test');
    const first=await create(input,'words',true);
    const second=await create(input,'lines',true);
    const scan=await api('opportunities/scan',{});
    const proposed=scan.find(item=>item.suggested_workflow_id===first.id);
    const dismiss=scan.find(item=>item.suggested_workflow_id===second.id);
    assert(proposed&&dismiss);
    assert.deepEqual((await api('opportunities/scan',{})).map(row=>row.id),(await api('opportunities')).map(row=>row.id));
    await api('opportunities/'+dismiss.id+'/action',{action:'dismiss'});
    assert.equal(db.prepare('SELECT status FROM opportunities WHERE id=?').get(dismiss.id).status,'dismissed');
    assert(!(await api('opportunities/scan',{})).some(item=>item.id===dismiss.id));
    await api('automations/enabled',{id:first.id,enabled:false});
    await assert.rejects(api('run',{id:first.id}),/Turn this workflow on/);
    await assert.rejects(api('opportunities/'+proposed.id+'/action',{action:'execute'}),/turned off/);
    await api('automations/enabled',{id:first.id,enabled:true});
    const result=await api('opportunities/'+proposed.id+'/action',{action:'execute'});
    assert.equal(result.pending_approval.status,'pending');
    assert(!fs.existsSync(result.pending_approval.destination));
    const generated=await api('digest/generate',{});
    const stored=db.prepare('SELECT * FROM overnight_digests WHERE id=?').get(generated.digest.id);
    const bullets=JSON.parse(stored.summary_bullets_json);
    assert.deepEqual(bullets,generated.digest.bullets);
    assert(bullets.length>=2&&bullets.length<=4&&bullets.every(b=>typeof b==='string'&&b.trim()));
    assert.equal(stored.runs_count,1);
    assert.equal(stored.approvals_pending_count,1);
    assert.equal((await api('digest/latest')).digest.id,stored.id);
    assert.equal((await api('automations/stats')).minutes,0);
    await api('approve',{id:result.run_id});
    assert(fs.existsSync(result.pending_approval.destination));
    assert.equal((await api('automations/stats')).minutes,10);
    await api('delete',{id:first.id});
    await api('delete',{id:second.id});
  });
  await test('My AI Team · draft, immutable preview, decision and delegation trace',async()=>{
    const before=await api('state');
    const initial=await api('agents');
    assert.deepEqual(initial.agents.map(a=>a.id),['agent_builder']);
    const runs=db.prepare('SELECT count(*) AS n FROM runs');
    const count=runs.get().n;
    const result=await api('jerry/command',{message:malformedPlanPrompt});
    assert.equal(result.intent,'draft_plan');
    const request=result.pending_approval;
    const decision={id:request.id,type:'agent_plan'};
    assert.equal(request.type,decision.type);
    assert.equal(request.status,'pending');
    const plan=JSON.parse(request.preview);
    assert.equal(plan.builder.id,'agent_builder');
    assert(plan.steps.length>=2);
    assert.deepEqual(plan.files,[]);
    assert.deepEqual(plan.commands,[]);
    assert.deepEqual(plan.specialist.allowed_tools,[]);
    assert.equal(plan.specialist.script_path,null);
    assert.deepEqual((await api('home')).approvals.find(a=>a.id===decision.id),request);
    const lookup=db.prepare('SELECT * FROM agents WHERE id=?');
    assert.equal(lookup.get(plan.specialist.id),undefined);
    const pendingTrace=await api('traces/'+decision.id);
    assert.equal(pendingTrace.permission_check,'paused_for_approval');
    assert(pendingTrace.tool_calls.some(call=>call.tool==='ollama.route'&&/invalid model JSON/i.test(call.output)));
    assert(!pendingTrace.tool_calls.some(call=>call.tool==='ollama.plan'));
    const unknown=await fetch(base+'/api/missing-agent-route');
    assert.equal(unknown.status,404);
    assert.equal((await unknown.json()).error,'Unknown endpoint');
    await assert.rejects(api('approve',{...decision,preview:'modified'}),/immutable/);
    await assert.rejects(api('approve',{id:decision.id}),/resolved/);
    const toggle=enabled=>api('agents/enabled',{id:'agent_builder',enabled});
    await toggle(false);
    await assert.rejects(api('approve',decision),/disabled/);
    assert.equal((await api('jerry/command',{message:'Hire a planner'})).intent,'clarify');
    await toggle(true);
    assert.equal(lookup.get(plan.specialist.id),undefined);
    await api('approve',decision);
    const saved=lookup.get(plan.specialist.id);
    assert.equal(saved.name,plan.specialist.name);
    assert.equal(saved.role,plan.specialist.role);
    assert.equal(saved.system_prompt,plan.specialist.system_prompt);
    assert.equal(saved.script_path,null);
    assert.deepEqual(JSON.parse(saved.allowed_tools_json),[]);
    await assert.rejects(api('approve',decision),/resolved/);
    await assert.rejects(api('reject',decision),/resolved/);
    const trace=await api('traces/'+decision.id);
    assert.equal(trace.trigger.type,'jerry_command');
    assert.equal(trace.boss_decision.agent_id,'agent_builder');
    assert.equal(trace.permission_check,'approved_by_user');
    assert.equal(trace.tool_calls.at(-1).tool,'agent.register');
    assert.equal(trace.result.status,'Registered');
    const other=await api('agents/draft',{name:'Reviewer',role:'Review the increment tool'});
    const rejected=other.pending_approval;
    const rejectedPlan=JSON.parse(rejected.preview);
    assert(rejectedPlan.steps.some(s=>s.resource?.id==='mcp:deskwork-test:increment'));
    await api('reject',{type:rejected.type,id:rejected.id});
    await assert.rejects(api('approve',{type:rejected.type,id:rejected.id}),/resolved/);
    assert.equal(lookup.get(rejectedPlan.specialist.id),undefined);
    const after=await api('agents');
    assert.equal(after.pending.length,0);
    assert.equal(after.agents.find(a=>a.id==='agent_builder').runs,2);
    const source=await create(fixture('team'));
    const stale=(await api('agents/draft',{name:'Catalog',role:'Review inventory'})).pending_approval;
    assert(JSON.parse(stale.preview).steps.some(s=>s.resource?.id===source.id));
    await api('save',{...source,name:'Updated source'});
    const staleDecision={type:stale.type,id:stale.id};
    await assert.rejects(api('approve',staleDecision),/changed/);
    await api('reject',staleDecision);
    await api('delete',{id:source.id});
    assert.equal(runs.get().n,count);
    assert.deepEqual(await api('state'),before);
  });
  await test('Worker approvals · containment, exact create, sandbox, trace and replay',async()=>{
    const {specialistTitle}=await import('../src/team.mjs');
    assert.equal(specialistTitle(malformedPlanPrompt),'Dental Clinic Website Specialist');
    const hire=(await api('agents/draft',{name:'Worker Tester',role:'Review local output'})).pending_approval;
    const decision=({id,type})=>({id,type});
    await api('approve',decision(hire));
    const agent_id=JSON.parse(hire.preview).specialist.id;
    const script='workers/custom/verification.js';
    const privateFile=path.join(root,'private-canary.txt');
    fs.writeFileSync(privateFile,'outside worker staging');
    const source=[
      "const fs=require('node:fs');",
      "const canary="+JSON.stringify(privateFile)+";",

      "try{fs.readFileSync(canary);process.exit(5)}catch{}",
      "try{fs.writeFileSync('escape.txt','bad');process.exit(6)}catch{}",
      "const cp=require('node:child_process');",
      "if(process.platform==='win32' ){try{if(cp.spawnSync(process.execPath,['--version'],{shell:false,timeout:2000}).status===0)process.exit(7)}catch{}}",
      "if(process.env.DESKWORK_DATA)process.exit(2);try{if(fs.existsSync('/etc/passwd'))process.exit(2)}catch{}",
      "const wrote=(()=>{try{fs.writeFileSync('/clients/escape','bad');return true}catch{return false}})();",
      "if(wrote)process.exit(3);",
      "console.error('isolated');console.log('verified');"
    ].join('\n');
    const create={agent_id,script,source};
    const file=path.join(workspace,script);
    const output='clients/verification';
    for(const invalid of ['../outside.py','workers/custom/../escape.py','workers/custom/CON.js','C:\\escape.py']){
      await assert.rejects(api('workers/create',{...create,script:invalid}),/path/);
    }
    const proposal=(await api('workers/create',create)).pending_approval;
    assert.equal(proposal.type,'create_worker');
    assert.equal(proposal.destination,file);
    assert(proposal.preview.endsWith(source));
    assert(!fs.existsSync(file));
    await assert.rejects(api('approve',{...decision(proposal),source:'changed'}),/immutable/);
    assert(!fs.existsSync(file));
    await api('approve',decision(proposal));
    assert.equal(fs.readFileSync(file,'utf8'),source);
    await assert.rejects(api('approve',decision(proposal)),/resolved/);
    await assert.rejects(api('workers/create',create),/exists/);
    const run={agent_id,script,output,args:[]};
    await assert.rejects(api('workers/run',{...run,output:'clients/../outside'}),/output/);
    await assert.rejects(api('workers/run',{...run,args:['--eval','unsafe']}),/arguments/);
    const stale=(await api('workers/run',run)).pending_approval;
    fs.appendFileSync(file,'\n');
    await assert.rejects(api('approve',decision(stale)),/changed/);
    await api('reject',decision(stale));
    fs.writeFileSync(file,source);
    const custom=(await api('workers/run',run)).pending_approval;
    const dest=path.join(workspace,output,'result.txt');
    assert(!fs.existsSync(dest));
    const executed=await api('approve',decision(custom));
    const customTrace=await api('traces/'+custom.id);
    assert.equal(executed.status,'completed',JSON.stringify(customTrace.tool_calls));
    assert.equal(fs.readFileSync(dest,'utf8'),'verified\n');
    assert.equal(customTrace.tool_calls[0].output.stderr,'isolated\n');
    const sandbox=customTrace.tool_calls[0].sandbox;
    assert((process.platform==='win32'?['windows-restricted-process','wsl-bubblewrap']:['linux-bubblewrap']).includes(sandbox));
    assert.equal(sandbox,customTrace.tool_calls[0].output.sandbox);
    await assert.rejects(api('workers/run',run),/exists/);
    const rejected=(await api('workers/create',{...create,script:'workers/custom/reject.py',source:'print(1)'})).pending_approval;
    await api('reject',decision(rejected));
    await assert.rejects(api('approve',decision(rejected)),/resolved/);
    assert(!fs.existsSync(rejected.destination));
    const url='https://www.google.com/maps/place/Verification+Clinic';
    const dry='clients/dry-test';
    const request=(await api('workers/run',{agent_id,script:'workers/custom/gmaps_scraper.py',
      output:dry,args:[url,dry,'--dry-run']})).pending_approval;
    assert.equal(request.type,'run_worker');
    assert((await api('home')).approvals.some(a=>a.id===request.id));
    assert.deepEqual((await api('traces/'+request.id)).tool_calls,[]);
    const attempts=await Promise.allSettled([api('approve',decision(request)),api('approve',decision(request))]);
    assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);
    const trace=await api('traces/'+request.id);
    assert.equal(trace.trigger.type,'worker_request');
    assert.equal(trace.boss_decision.intent,'run_worker');
    assert.equal(trace.permission_check,'approved_by_user');
    assert.equal(trace.result.status,'completed',JSON.stringify(trace.tool_calls));
    assert.equal(trace.tool_calls.length,1);
    const {stdout,stderr,code}=trace.tool_calls[0].output;
    assert.equal(code,0,stderr);
    const result=JSON.parse(stdout);
    assert.equal(result.status,'dry_run');
    assert.equal(result.network,false);
    assert.equal(result.files_written,false);
    assert(!fs.existsSync(path.join(workspace,dry)));
    await assert.rejects(api('approve',decision(request)),/resolved/);
    const link=path.join(workspace,'clients','alias');
    fs.symlinkSync(root,link,'junction');
    await assert.rejects(api('workers/run',{...run,output:'clients/alias'}),/Unsafe/);
    fs.unlinkSync(link);
    const folder=path.join(workspace,'workers','custom');
    fs.renameSync(folder,folder+'-original');
    fs.symlinkSync(root,folder,'junction');
    await assert.rejects(api('workers/create',create),/Unsafe/);
    fs.unlinkSync(folder);
    fs.renameSync(folder+'-original',folder);
  });
  await test('Website and pitch · approval, isolated build, local preview and containment',async()=>{
    const slug='sample-dental-clinic',client=path.join(workspace,'clients',slug);
    const target=path.join(client,'site','index.html');
    const preview='/preview/'+slug+'/';
    const decide=({id,type})=>({id,type});
    const rawStatus=route=>new Promise((resolve,reject)=>{
      // fetch normalizes dot segments before sending, so use a raw request path.
      require('node:http').get(base,{path:route},res=>{
        res.resume();
        resolve(res.statusCode);
      }).on('error',reject);
    });
    assert(!fs.existsSync(client));
    try{
      const response=await api('jerry/command',{message:'Build a sample dental clinic website'});
      const card=response.pending_approval;
      assert.equal(card?.type,'run_worker',response.text);
      assert(card.preview.includes('workers/custom/site_builder.py'));
      assert(card.preview.includes('--sample'));
      assert(card.preview.includes('clients/'+slug+'/site'));
      assert.equal(fs.existsSync(client),false);
      assert.equal(await rawStatus(preview),404);
      const approved=await api('approve',decide(card));
      const trace=await api('traces/'+card.id);
      assert.equal(approved.status,'completed',JSON.stringify(trace.tool_calls));
      assert.equal(approved.preview,preview);
      assert.equal(trace.permission_check,'approved_by_user');
      assert.equal(trace.tool_calls[0].output.preview,preview);
      const sandbox=trace.tool_calls[0].sandbox;
      assert((process.platform==='win32'?['windows-restricted-process','wsl-bubblewrap']:['linux-bubblewrap']).includes(sandbox));
      assert.equal(trace.tool_calls[0].output.sandbox,sandbox);
      await assert.rejects(api('approve',decide(card)),/resolved/);
      const html=fs.readFileSync(target,'utf8');
      assert.match(html,/Fern Dental Studio/);
      const page=await fetch(base+preview);
      assert.equal(page.status,200);
      assert.equal(await page.text(),html);
      assert.match(page.headers.get('content-type'),/^text\/html/);
      assert.match(page.headers.get('content-security-policy'),/sandbox allow-scripts/);
      assert(!page.headers.get('content-security-policy').includes('allow-same-origin'));
      for(const file of ['styles.css','script.js'])assert.equal(await rawStatus(preview+file),200);
      for(const bad of ['../../server.mjs','%2e%2e/%2e%2e/server.mjs','..%5Cprofile.json','../pitch.md','profile.json']){
        assert([400,403,404].includes(await rawStatus(preview+bad)));
      }
      const alias=path.join(client,'site','alias');
      fs.symlinkSync(client,alias,'junction');
      assert.equal(await rawStatus(preview+'alias/site/index.html'),404);
      fs.unlinkSync(alias);
      const req={agent_id:'agent_builder',script:'workers/custom/site_builder.py',output:'clients/'+slug};
      await assert.rejects(api('workers/run',{...req,args:['--sample','--out','clients/other/site']}),/exact/);
      await assert.rejects(api('workers/run',{...req,args:['--sample','--out',req.output+'/site','--force']}),/exact/);
      const profile=path.join(client,'profile.json');
      fs.writeFileSync(profile,JSON.stringify({business:{name:'Test Dental'}}));
      const pitch=()=>api('jerry/command',{message:'Generate a client pitch for clients/'+slug});
      const first=(await pitch()).pending_approval;
      assert(!fs.existsSync(path.join(client,'pitch.md')));
      fs.appendFileSync(profile,' ');
      await assert.rejects(api('approve',decide(first)),/profile changed/);
      await api('reject',decide(first));
      const next=(await pitch()).pending_approval;
      const pitchResult=await api('approve',decide(next));
      const pitchTrace=await api('traces/'+next.id);
      assert.equal(pitchResult.status,'completed',JSON.stringify(pitchTrace.tool_calls));
      assert.equal(pitchTrace.tool_calls[0].sandbox,sandbox);
      assert.equal(pitchTrace.tool_calls[0].output.sandbox,sandbox);
      console.log('      Website and pitch sandbox: '+sandbox);
      assert.match(fs.readFileSync(path.join(client,'pitch.md'),'utf8'),/Test Dental/);
      assert.equal(await rawStatus(preview+'../pitch.md'),404);
    }finally{
      fs.rmSync(client,{recursive:true,force:true});
    }
    assert(!fs.existsSync(client));
  });
  for(const table of ['workflows','runs','pending_approval']){
    if(!failures)assert.equal(db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0);
  }
}
const videoScript = [
  'import av,sys',
  'from PIL import Image,ImageDraw,ImageFont',
  'image=Image.new("RGB",(360,480))',
  'ImageDraw.Draw(image).text((25,200),"SQLite WAL mode",fill="white",font=ImageFont.truetype("arial.ttf",32))',
  'with av.open(sys.argv[1],"w") as c:',
  '    stream=c.add_stream("mpeg4",rate=12)',
  '    stream.codec_context.width,stream.codec_context.height=image.size',
  '    for i in range(24):',
  '        c.mux(stream.encode(av.VideoFrame.from_image(image)))',
  '    c.mux(stream.encode())'
].join('\n');
async function cleanup(){
  db?.close();
  for(const child of [...children]){
    if(child.exitCode!==null)continue;
    const done=once(child,'exit');
    child.kill();
    await done;
  }
  assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
  assert(path.basename(root).startsWith('deskwork-verify-'));
  fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:200});
  assert(!fs.existsSync(root));
  console.log('PASS  Temporary files and database cleaned up');
}
main().catch(error=>{failures++;console.error('FAIL  Setup or final database check — '+error.message,diagnostic)})
  .finally(async()=>{
    try{await cleanup()}catch(e){failures++;console.error('FAIL  Cleanup — '+e.message)}
    process.exitCode=failures?1:0;
  });




