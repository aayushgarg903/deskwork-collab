import {createAdvisor,declaredGoals,strategyIntent} from './src/advisorEngine.mjs';
import {personalOs,personalAnswer} from './src/personalOs.mjs'
import {listClientWorkspaces,readClientPitch} from './src/clientWorkspace.mjs'
import {SPRINT_PRESETS} from './src/sprintPresets.mjs';
import {buildDailyBrief} from './src/dailyBrief.mjs';
import {initSprintsTable, createSprint, listSprints, evaluateMissedDays, checkinSprint} from './src/sprints.mjs';
import {createWorkers} from './src/workers.mjs';
import {createCloudBoost} from './src/cloudBoost.mjs';
import {createTeam,clientBuildIntent} from './src/team.mjs';
import nightShift from './src/nightShift.js';
import McpManager from './src/mcpManager.js';
import {draftWorkflow} from './planner.mjs';
import {enqueue,localStatus,askLocal,routeCommand,summarizeDigest,generatePlan,generateWorker} from './engine.mjs';
import {processReels,unprocessedReels} from './reels.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const here=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.DESKWORK_PORT||4381), host='127.0.0.1:'+port;
const data=process.env.DESKWORK_DATA||path.join(process.env.LOCALAPPDATA,'Deskwork');
fs.mkdirSync(data,{recursive:true});
const db=new DatabaseSync(path.join(data,'workspace.sqlite'));
initSprintsTable(db);
function sprintDay(){
 const now=new Date();
 const today=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
 evaluateMissedDays(db,today);
 return today;
}
const boost=createCloudBoost(db,{localPlan:generatePlan});
db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY, config TEXT NOT NULL); CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,wid TEXT,time INTEGER,trigger TEXT,status TEXT,result TEXT,dest TEXT,day TEXT); CREATE UNIQUE INDEX IF NOT EXISTS schedule_once ON runs(wid,day) WHERE day IS NOT NULL");
db.exec( `
  CREATE TABLE IF NOT EXISTS pending_approval (
    run_id TEXT PRIMARY KEY, destination TEXT NOT NULL, preview TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', resolved_at INTEGER
  );
  CREATE TRIGGER IF NOT EXISTS approval_created AFTER INSERT ON runs
  WHEN NEW.status='Awaiting approval' BEGIN
    INSERT INTO pending_approval(run_id,destination,preview) VALUES(NEW.id,NEW.dest,NEW.result);
  END;
  CREATE TRIGGER IF NOT EXISTS approval_resolved AFTER UPDATE OF status ON runs
  WHEN OLD.status='Awaiting approval' BEGIN
    UPDATE pending_approval SET status=CASE WHEN NEW.status='Rejected' THEN 'rejected' ELSE 'approved' END,
      resolved_at=unixepoch()*1000 WHERE run_id=NEW.id;
  END;
  INSERT OR IGNORE INTO pending_approval(run_id,destination,preview)
    SELECT id,dest,result FROM runs WHERE status='Awaiting approval';
`);
db.exec(`
 CREATE TABLE IF NOT EXISTS activity_traces (
   id TEXT PRIMARY KEY, time INTEGER NOT NULL, payload TEXT NOT NULL
 );
`);
const mcp=new McpManager(here);
let registryError=null;
async function reloadMcp(){
 try{await mcp.reload();registryError=null}
 catch(error){registryError=error.message}
 return mcpState();
}
function mcpState(){return {servers:mcp.status(),error:registryError}}
db.exec("UPDATE runs SET status='Failed',result='MCP execution interrupted. Check the server before retrying.' WHERE status='MCP executing'");
const traceWrite=db.prepare('INSERT OR REPLACE INTO activity_traces VALUES(?,?,?)');
function storeTrace(trace){
 boost.annotateTrace(trace);
 traceWrite.run(trace.id,trace.trigger.timestamp,JSON.stringify(trace));
}
function readTrace(id){
 const entry=db.prepare('SELECT payload FROM activity_traces WHERE id=?').get(id);
 return entry?JSON.parse(entry.payload):null;
}
const summarize=value=>String(value??'').slice(0,220);
function runTrace(id){
 const run=db.prepare('SELECT * FROM runs WHERE id=?').get(id);
 if(!run)return;
 const w=db.prepare('SELECT config FROM workflows WHERE id=?').get(run.wid);
 const config=w?JSON.parse(w.config):{};
 const existing=readTrace(id);
 const permissions={'Awaiting approval':'paused_for_approval','Rejected':'rejected_by_user','Approved · report created':'approved_by_user','Approved · MCP action completed':'approved_by_user','Approved · MCP action failed':'approved_by_user','Failed':'blocked'};
 const trace={
   id,workflow_id:run.wid,
   trigger:existing?.trigger||{type:run.trigger==='Jerry'?'jerry_command':run.trigger.toLowerCase(),timestamp:run.time},
   boss_decision:existing?.boss_decision||{intent:'run_workflow',workflow:config.name,reason:'Executed the saved workflow settings.'},
   tool_calls:existing?.tool_calls||[{tool:config.action||'workflow',arguments:{folder:config.root,report:config.report===true,lookup:config.lookup===true},output:''}],
   permission_check:permissions[run.status]||'auto_approved',
   result:{status:run.status,summary:summarize(run.result),duration_ms:Date.now()-run.time}
 };
 if(trace.tool_calls.length && config.action!=='mcp')trace.tool_calls[0].output=summarize(run.result);
 storeTrace(trace);
}
function traceList(){
 return db.prepare('SELECT payload FROM activity_traces ORDER BY time DESC LIMIT 200').all().map(x=>JSON.parse(x.payload));
}
function commandContext(){
 return {
   workflows:db.prepare(`SELECT id,json_extract(config,'$.name') AS name,
   COALESCE(json_extract(config,'$.description'),json_extract(config,'$.action')) AS description,
   CASE WHEN json_extract(config,'$.action')='mcp' THEN '[]' ELSE json_array(json_extract(config,'$.root')) END AS allowed_folders FROM workflows`).all()
    .map(w=>({...w,allowed_folders:JSON.parse(w.allowed_folders)})),
   recent_runs:db.prepare(`SELECT wid AS workflow_id,time,status,substr(result,1,160) AS summary
     FROM runs ORDER BY time DESC,rowid DESC LIMIT 5`).all()
 };
}
const team=createTeam(db,{mcp,storeTrace,readTrace,generate:boost.generatePlan});
const draftTeam=(message,trace,manual,options)=>boost.withTrace(trace,()=>team.draft(message,trace,manual,options));
const workers=createWorkers(db,{workspace:process.env.DESKWORK_WORKSPACE||here,storeTrace,readTrace,generate:generateWorker});
const clientsRoot=path.join(process.env.DESKWORK_WORKSPACE||here,'clients')
const personal=personalOs(db,data,()=>({
 clients:listClientWorkspaces(clientsRoot).length,
 sprints:listSprints(db).filter(x=>x.status==='active'),
 approvals:db.prepare("SELECT count(*) n FROM pending_approval WHERE status='pending'").get().n+team.pending().length+workers.pending().length,
 failures:db.prepare("SELECT count(*) n FROM runs WHERE status='Failed' AND time>=?").get(Date.now()-7*86400000).n
}))
const advisor=createAdvisor(db,{dir:data,root:here,clientsRoot,personal,rank:boost.rankAdvisor});
function teamState(){
 const state=team.state();
 state.pending.push(...workers.pending());
 state.history=state.history.concat(workers.history()).sort((a,b)=>b.created_at-a.created_at).slice(0,30);
 return state;
}
function dailyBrief(){
 const todayDate=sprintDay();
 const sprints=listSprints(db).filter(s=>s.status==='active');
 const pendingApprovals=db.prepare(`SELECT status FROM pending_approval WHERE status='pending'
   UNION ALL SELECT status FROM agent_plans WHERE status='pending'
   UNION ALL SELECT status FROM worker_approvals WHERE status='pending'`).all();
 const recentRuns=db.prepare('SELECT status FROM runs WHERE time>=?').all(Date.now()-86400000);
 return buildDailyBrief({todayDate,sprints,pendingApprovals,recentRuns});
}

// Keep Home shortcuts read-only, even if the local model is offline.
const briefAnswers=new Map([
 ['What should I focus on today?',()=>dailyBrief().topPriorities.join(' ')||'No urgent priorities. Start a sprint on Home to set a goal.'],
 ['Which streaks need protection today?',()=>dailyBrief().streakAlert||'No streak alerts today.'],
 ['What is my next sprint check-in?',()=>dailyBrief().topPriorities.find(p=>p.startsWith('Check in for '))||'No check-ins due today.'],
 ['Which sprint would help me build a daily habit?',()=>'Try '+SPRINT_PRESETS.find(p=>p.difficulty==='easy').title+'. Open New sprint on Home to start it.'],
 ['Which pending approvals need my attention first?',()=>{
   const counts=dailyBrief().topPriorities.find(p=>p.includes('pending approval'));
   return counts?counts+' Open Needs your attention on Home to review each action before approving.':'No pending approvals.';
 }],
 ['What went wrong in my recent runs?',()=>db.prepare(`SELECT json_extract(w.config,'$.name') AS name,r.status,substr(r.result,1,160) AS summary
    FROM runs r JOIN workflows w ON r.wid=w.id WHERE r.time>=? ORDER BY r.time DESC`).all(Date.now()-86400000)
    .filter(r=>/\b(failed|interrupted|partial)\b/i.test(r.status)).slice(0,5).map(r=>r.name+' · '+r.status+' · '+r.summary).join('\n')||'No issues in the last 24 hours.'],
 ['Summarize my latest workflow results.',()=>commandContext().recent_runs.map(r=>r.status+' · '+r.summary).join('\n')||'No recent runs.'],
 ['List my saved workflows.',()=>commandContext().workflows.map(w=>w.name).join(', ')||'No saved workflows.']
]);
async function command(message,manual=null){
 if(typeof message!=='string'||!message.trim()||message.length>1600)throw Error('Enter a command of up to 1,600 characters.');
 const trace={id:randomUUID(),trigger:{type:'jerry_command',timestamp:Date.now()},boss_decision:{},tool_calls:[],
   permission_check:'auto_approved',result:{}};
 const finish=(status,summary)=>{trace.result={status,summary:summarize(summary),duration_ms:Date.now()-trace.trigger.timestamp};storeTrace(trace)};
 try{
   if(!manual){
     const drafts=declaredGoals(message);
     if(drafts.length || strategyIntent(message)){
       const plan=drafts.length?null:await advisor.ask({prompt:message});
       trace.boss_decision={intent:'answer_question',reason:'Strategic review'};
       finish('Completed',drafts.length?'Goal drafts pending confirmation':plan.backend_used);
       return {intent:'answer_question',text:drafts.length?'Review your goals before saving.':plan.headline,
         advisor:plan,goalDrafts:drafts,trace_id:trace.id};
     }
   }
   const snapshot=personal.summary()
   const reply=!manual&&personalAnswer(message,snapshot)
   if(reply){trace.boss_decision={intent:'answer_question',reason:'Local personal summary'};finish('Completed','Local summary');return {...reply,intent:'answer_question',trace_id:trace.id}}
   if(!manual && briefAnswers.has(message.trim())){
     const text=briefAnswers.get(message.trim())();
     trace.boss_decision={intent:'answer_question',reason:'Read the requested Daily Brief information locally.'};
     trace.tool_calls.push({tool:'dailyBrief.answer',arguments:{question:message.trim()},output:summarize(text)});
     finish('Completed',text);
     return {intent:'answer_question',text,trace_id:trace.id};
   }
   if(!manual && (/^check my sprints[?.!]?$/i.test(message.trim())||message.trim()==='How are my active sprints progressing?')){
     const today=sprintDay();
     const active=listSprints(db).filter(s=>s.status==='active');
     const text=active.map(s=>s.title+' · '+s.completed_days+'/'+s.target_days+' days · '+s.jokers_remaining+' Jokers left · '+(s.last_checkin_date===today?'Checked in':'Due today')).join('\n') || 'No active sprints. Start one on Home.';
     trace.boss_decision={intent:'answer_question',reason:'Read current sprint progress from SQLite.'};
     trace.tool_calls.push({tool:'sprints.list',arguments:{today},output:active.length+' active'});
     finish('Completed',text);
     return {intent:'answer_question',text,trace_id:trace.id};
   }
   const build=!manual&&clientBuildIntent(message);
   if(build){
     const proposal=await workers.propose('run_worker',build);
     return {...proposal,intent:'run_worker',text:'Review the offline build for '+build.output+'. Nothing will be published or sent.'};
   }
   const context=commandContext();
   const {waterAdvice,nutritionAdvice,restAdvice,workSummary}=snapshot
   context.personal={waterAdvice,nutritionAdvice,restAdvice,workSummary:{...workSummary,tasks:workSummary.tasks.map(t=>t.title).slice(0,5),overdue:workSummary.overdue.length,sprints:workSummary.sprints.length}};
   const input=message.trim();
   const namedWorkflow=context.workflows.some(w=>w.name && input.toLowerCase().includes(w.name.toLowerCase()));
   const request=input.replace(/^(?:please\s+|(?:can|could|would) you\s+|i (?:need|want) you to\s+)+/i,'');
   const explicitPlan=/^(?:hire\b|(?:draft|make|create) (?:a )?plan\b|plan\b)/i.test(input);
   const complex=!namedWorkflow && /^(?:plan|build|hire|design|develop|scrape|research|generate)\b/i.test(request);
   if(manual || (explicitPlan&&!namedWorkflow) || (complex&&boost.settings().enabled))return await draftTeam(message,trace,manual);
   let route;
   try{
     route=await routeCommand(message,context);
     trace.tool_calls.push({tool:'ollama.route',arguments:{workflow_count:context.workflows.length,run_count:context.recent_runs.length},output:route.intent});
   }
   catch(error){
     if(complex)
       return await draftTeam(message,trace);
     if(/^(list|show) (my )?(saved )?workflows\b/i.test(message.trim()))
       route={intent:'answer_question',text:context.workflows.map(w=>w.name).join(', ')||'No saved workflows.',reason:'SQLite fallback'};
     else throw error;
   }
   trace.boss_decision={intent:route.intent,workflow_id:route.workflow_id,reason:summarize(route.reason)};
   if(complex && route.malformed){
     trace.tool_calls.at(-1).output='Invalid model JSON. Using deterministic planning.';
     return await draftTeam(message,trace,null,{deterministic:true});
   }
   if(route.intent==='draft_plan'&&!namedWorkflow || (complex && route.intent==='clarify'))
     return await draftTeam(message,trace);
   if(route.intent==='run_workflow'){
     const w=all().find(item=>item.id===route.workflow_id);
     if(!w)throw Error('Choose a saved workflow to run.');
     if(!/\b(run|start|execute|launch)\b/i.test(message) || !message.toLowerCase().includes(w.name.toLowerCase()))
       throw Error('Name the saved workflow you want to run. Disco uses its saved folder and permissions.');
     if(/[a-z]:\\|https?:\/\/|\b(new folder|different folder|instead|override)\b/i.test(message))
       throw Error('Folder overrides require editing the workflow permissions first.');
     const runId=execute(w,'Jerry');
     const execution=readTrace(runId);
     execution.boss_decision={...trace.boss_decision,workflow:w.name};
     storeTrace(execution);
     const pending=db.prepare("SELECT * FROM pending_approval WHERE run_id=? AND status='pending'").get(runId);
     trace.tool_calls.push({tool:'workflow.run',arguments:{workflow_id:w.id,folder:w.root},output:execution.result.status});
     trace.permission_check=execution.permission_check;
     finish(execution.result.status,w.name);
     return {intent:route.intent,text:w.name+' · '+execution.result.status,trace_id:runId,pending_approval:pending||null};
   }
   const draft=route.intent==='draft_workflow'?await draftWorkflow({prompt:message},all()):null;
   if(draft)trace.tool_calls.push({tool:'workflow.draft',arguments:{prompt:message},output:draft.supported?'Draft ready':draft.reason});
   if(draft && !draft.supported)return await draftTeam(message,trace);
   const text=draft?(draft.supported?'Draft ready for review.':draft.reason):route.text;
   finish('Completed',text);
   return {intent:route.intent,text,trace_id:trace.id,draft};
 }catch(error){
   trace.permission_check='blocked';
   finish('Blocked',error.message);
   return {intent:'clarify',text:error.message,trace_id:trace.id};
 }
}
function deleteWorkflow(id) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if(db.prepare("SELECT 1 FROM runs WHERE wid=? AND status IN ('Queued','Researching','Stopping','MCP executing','Awaiting approval')").get(id))
      throw Error('Resolve active runs and approvals before deleting.');
    db.prepare('DELETE FROM pending_approval WHERE run_id IN (SELECT id FROM runs WHERE wid=?)').run(id);
    db.prepare('DELETE FROM runs WHERE wid=?').run(id);
    if(!db.prepare('DELETE FROM workflows WHERE id=?').run(id).changes)throw Error('Unknown workflow');
    db.exec('COMMIT');
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
const all=()=>db.prepare('SELECT * FROM workflows').all().map(r=>({...JSON.parse(r.config),
 is_enabled:!!r.is_enabled,minutes_saved_per_run:r.minutes_saved_per_run}));
const night=nightShift(db,{summarize:summarizeDigest,workflows:all,execute,unprocessed:unprocessedReels});
const rows=()=>db.prepare('SELECT * FROM runs ORDER BY time DESC,rowid DESC').all();
const canonical=p=>fs.realpathSync.native(p);
function folder(p){if(typeof p!=='string'||!path.isAbsolute(p))throw Error('Enter an absolute folder path');let root=canonical(p);if(!fs.statSync(root).isDirectory())throw Error('Choose a directory');return root}
function check(w){if(folder(w.root)!==w.root)throw Error('Folder location changed. Review its permissions.')}
db.exec("UPDATE runs SET status='Queued' WHERE status='Researching'; UPDATE runs SET status='Stopped' WHERE status='Stopping';");
function endTask(workflowId, runId) {
  const run=db.prepare("SELECT * FROM runs WHERE wid=? AND id=?").get(workflowId,runId);
  if(!run || !['Queued','Researching','Stopping'].includes(run.status))throw Error('This task is no longer running.');
  const status=run.status==='Researching'?'Stopping':run.status==='Queued'?'Stopped':'Stopping';
  db.prepare('UPDATE runs SET status=? WHERE id=?').run(status,run.id);
  runTrace(run.id);
}
const active = new Set();
async function drainQueue() {
  if (active.size) return;
  const job=db.prepare("SELECT * FROM runs WHERE status='Queued' ORDER BY time LIMIT 1").get();
  if(!job)return;
  active.add(job.id);
  const update=(result,status='Researching')=>{db.prepare('UPDATE runs SET status=?,result=? WHERE id=?').run(status,result,job.id);runTrace(job.id)};
  const record=(tool,args,output)=>{
    const trace=readTrace(job.id);
    trace.tool_calls.push({tool,arguments:args,output:summarize(output)});
    storeTrace(trace);
  };
  const stopped=()=>['Stopped','Stopping'].includes(db.prepare('SELECT status FROM runs WHERE id=?').get(job.id)?.status);
  try {
    const w=all().find(item=>item.id===job.wid);
    if(!w || w.action!=='reels')throw Error('Workflow changed.');
    const ready=(await localStatus()).ready;
    if(stopped())return;
    if(!ready){
      update('Waiting for local AI. Deskwork will retry automatically.','Queued');
      return;
    }
    const validate=()=>{
      check(w);
      if(!all().some(item=>item.id===w.id && item.root===w.root && item.action===w.action && item.lookup===w.lookup))throw Error('Workflow changed. Run again.');
    };
    await enqueue(async()=>{if(stopped())return;validate();await processReels(w,update,validate,stopped,record)});
  }catch(error){if(!stopped())update(error.message,'Failed')}
  finally{
    db.prepare("UPDATE runs SET status='Stopped' WHERE id=? AND status='Stopping'").run(job.id);
    runTrace(job.id);
    active.delete(job.id);
  }
}
setInterval(drainQueue,5000);
function mcpConfig(body){
 if(body.action!=='mcp')return {};
 const tool=mcp.tools.get(body.toolId);
 if(!tool)throw Error('Select a discovered MCP tool.');
 const args=body.toolArgs??{};
 if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Tool arguments must be a JSON object.');
 return {toolId:tool.id,toolRevision:tool.revision,toolArgs:args,
   autoApprove:tool.readOnly && body.autoApprove===true};
}
function verifyMcp(w){
 const tool=mcp.tools.get(w.toolId);
 if(!tool||tool.revision!==w.toolRevision)throw Error('MCP tool unavailable or changed. Review and save the workflow again.');
 return tool;
}
function executeMcp(w,trigger,day){
 const tool=verifyMcp(w);
 const id=randomUUID(),time=Date.now();
 const auto=tool.readOnly && w.autoApprove===true;
 const preview=JSON.stringify({server:tool.server,tool:tool.name,arguments:w.toolArgs,revision:tool.revision},null,2);
 db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)')
   .run(id,w.id,time,trigger,auto?'MCP executing':'Awaiting approval',preview,tool.id,day);
 const trace={id,workflow_id:w.id,trigger:{type:trigger==='Jerry'?'jerry_command':trigger.toLowerCase(),timestamp:time},
   boss_decision:{intent:'run_workflow',workflow:w.name,reason:'Use the MCP tool saved in this workflow.'},
   tool_calls:[],permission_check:auto?'auto_approved':'paused_for_approval',
   result:{status:auto?'MCP executing':'Awaiting approval',summary:preview,duration_ms:0}};
 storeTrace(trace);
 if(auto)void callMcp(id,w,tool,false);
 return id;
}
async function callMcp(id,w,tool,approved){
 const trace=readTrace(id);
 const call={tool:tool.name,server:tool.server,arguments:w.toolArgs,output:'Calling tool'};
 trace.tool_calls.push(call);
 if(approved)trace.permission_check='approved_by_user';
 trace.result.status='MCP executing';
 storeTrace(trace);
 let status=approved?'Approved · MCP action completed':'Completed';
 try{call.output=await mcp.invoke(tool,w.toolArgs)}
 catch(error){
   status=approved?'Approved · MCP action failed':'Failed';
   call.output=error.message;
 }
 db.prepare('UPDATE runs SET status=?,result=? WHERE id=?').run(status,call.output,id);
 storeTrace(trace);
 runTrace(id);
}
function execute(w,trigger,day=null){
 if(!w.is_enabled)throw Error('Turn this workflow on before running it.');
 if(w.action==='mcp')return executeMcp(w,trigger,day);
 if(w.action==='reels'){
   check(w);
   if(db.prepare("SELECT id FROM runs WHERE wid=? AND status IN ('Researching','Queued','Stopping')").get(w.id))throw Error('This workflow is already queued or running.');
   const id=randomUUID();
   db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run(id,w.id,Date.now(),trigger,'Queued','Waiting for local AI…',null,day);
   runTrace(id);
   void drainQueue();
   return id;
 }
 const id=randomUUID(),time=Date.now();let status='Completed',result,dest=null;
 try{check(w);const entries=fs.readdirSync(w.root,{withFileTypes:true}).filter(e=>e.isFile()).sort((a,b)=>a.name.localeCompare(b.name));
 result=entries.map(e=>{const p=path.join(w.root,e.name);if(canonical(p)!==p)throw Error('File location changed');const st=fs.lstatSync(p);if(!st.isFile())throw Error('File type changed');
 if(w.action==='inventory')return e.name+' · '+st.size+' bytes';
 if(!/\.(txt|md|csv|json|js|ts|py|log)$/i.test(e.name)||st.size>4e6)return e.name+' · skipped (format or size)';
 const t=fs.readFileSync(p,'utf8');return e.name+' · '+(w.action==='words'?(t.trim()?t.trim().split(/\s+/).length:0):(t?t.split(/\r\n|\r|\n/).length:0))+' '+w.action}).join('\n')||'No regular files found.';
 if(w.report){dest=path.join(w.root,'deskwork-report-'+id+'.txt');status='Awaiting approval'}
 }catch(e){result=e.message;status='Failed'}
 db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run(id,w.id,time,trigger,status,result,dest,day);runTrace(id);return id
}
function state(){const runs=rows();return all().map(w=>{const history=runs.filter(r=>r.wid===w.id),r=history[0];return {...w,sources:[{name:w.root}],history,runs:history.length,lastMs:r?.time,last:r?new Date(r.time).toLocaleString():'',result:r?.result}})}
async function decide(id,approve){
 const r=db.prepare('SELECT * FROM runs WHERE id=?').get(id);if(!r||r.status!=='Awaiting approval')throw Error('This decision has already been resolved.');
 const saved=all().find(w=>w.id===r.wid);
 if(r.dest?.startsWith('mcp:') && approve){
   if(saved?.action!=='mcp'||saved.toolId!==r.dest)throw Error('Workflow changed. Reject and run again.');
   const tool=verifyMcp(saved);
   const preview=JSON.stringify({server:tool.server,tool:tool.name,arguments:saved.toolArgs,revision:tool.revision},null,2);
   if(preview!==r.result)throw Error('Tool arguments changed. Reject and run again.');
   db.prepare("UPDATE runs SET status='MCP executing' WHERE id=?").run(id);
   await callMcp(id,saved,tool,true);
   return;
 }
 let status='Rejected';if(approve){const w=all().find(w=>w.id===r.wid);check(w);if(!w.report||path.dirname(r.dest)!==w.root)throw Error('Workflow permissions changed. Reject and run again.');
 // Exclusive creation leaves existing destinations untouched, even after a retry.
 fs.writeFileSync(r.dest,r.result,{flag:'wx',encoding:'utf8'});status='Approved · report created'}
 db.prepare('UPDATE runs SET status=? WHERE id=?').run(status,id);
 const trace=readTrace(id);
 if(trace){trace.tool_calls.push({tool:approve?'report.write':r.dest.startsWith('mcp:')?'mcp.reject':'report.reject',arguments:{destination:r.dest},output:status});storeTrace(trace)}
 runTrace(id);
}
for(const run of db.prepare('SELECT id FROM runs').all())if(!readTrace(run.id))runTrace(run.id);
function parseRequestObject(raw){
 let value;
 try{value=JSON.parse(raw)}catch{throw Error('Invalid JSON request')}
 if(value===null || typeof value!=='object' || Array.isArray(value))
   throw Error('Request body must be a JSON object.');
 return value;
}
http.createServer(async(req,res)=>{try{
 if(req.headers.host!==host)throw Error('Invalid host');const send=(type,body)=>{res.setHeader('Content-Type',type);res.setHeader('Cache-Control','no-store');res.end(body)};
 if(req.method==='GET'&&req.url.startsWith('/preview/')){
   try{
     const {slug,type,body}=workers.preview(req.url);
     // Opaque document origin: generated JS cannot read the dashboard or use its permissions.
     const assets='http://'+host+'/preview/'+slug+'/';
     res.setHeader('Content-Security-Policy',[
       "sandbox allow-scripts","default-src 'none'","base-uri 'none'","form-action 'none'",
       "frame-ancestors 'none'",'style-src '+assets,'script-src '+assets,'img-src '+assets
     ].join('; '));
     res.setHeader('X-Content-Type-Options','nosniff');
     res.setHeader('Referrer-Policy','no-referrer');
     res.setHeader('Cross-Origin-Opener-Policy','same-origin');
     return send(type,body);
   }catch{
     res.statusCode=404;
     return send('text/plain','Preview unavailable');
   }
 }
 if(/^\/api\/(advisor\/|personal\/|calendar(?:[/?]|$)|backup(?:[/?]|$))/.test(req.url)){
   let body={}
   if(req.method!=='GET'){
     if(req.headers.origin!=='http://'+host||req.headers['content-type']?.split(';')[0]!=='application/json')throw Error('Invalid request')
     let raw='';req.setEncoding('utf8')
     for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw Error('Request too large')}
     body=parseRequestObject(raw)
   }
   if(req.url.startsWith('/api/advisor/'))
     return send('application/json',JSON.stringify(await advisor.request(req.url,req.method,body)))
   return send('application/json',JSON.stringify(await personal.request(req.url,req.method,body)))
 }
 if(req.method==='GET'&&req.url==='/api/clients')return send('application/json',JSON.stringify(listClientWorkspaces(clientsRoot)))
 const pitch=req.url.match(/^\/api\/clients\/([a-zA-Z0-9_-]+)\/pitch$/)
 if(req.method==='GET'&&pitch)return send('application/json',JSON.stringify(readClientPitch(clientsRoot,pitch[1])))
 if(req.method==='GET'&&req.url==='/'){let html=fs.readFileSync(path.join(here,'dashboard.html'),'utf8');return send('text/html; charset=utf-8',html.replace(/setInterval\(\(\)=>\{let n=new Date\(\)[\s\S]*?<\/script>/,'</script><script src="/live.js"></script>'))}
 if(req.method==='GET'&&req.url==='/api/sprints/presets')return send('application/json',JSON.stringify(SPRINT_PRESETS));
 if(req.method==='GET'&&req.url==='/api/daily-brief')return send('application/json',JSON.stringify(dailyBrief()));
 if(req.method==='GET'&&req.url==='/api/sprints'){
   sprintDay();
   return send('application/json',JSON.stringify(listSprints(db)));
 }
 if(req.method==='GET'&&req.url==='/api/backup-status'){
   const file=path.join(here,'data','backup-private','status.json');
   try{
     const {ok,lastSuccess,retained}=JSON.parse(fs.readFileSync(file,'utf8'));
     return send('application/json',JSON.stringify({ok,lastSuccess,retained}));
   }catch(error){return send('application/json',error.code==='ENOENT'?'{}':'{"ok":false}')}
 }
 if(req.method==='GET'&&['/bloom.css','/bloom.js','/advisor.js','/wreath.png'].includes(req.url)){
   const type=req.url.endsWith('.png')?'image/png':req.url.endsWith('.css')?'text/css; charset=utf-8':'application/javascript; charset=utf-8';
   return send(type,fs.readFileSync(path.join(here,req.url.slice(1))));
 }
 if(req.method==='GET'&&req.url==='/live.js')return send('application/javascript',fs.readFileSync(path.join(here,'live.js')));
 if(req.method==='GET'&&req.url==='/api/digest/latest')return send('application/json',JSON.stringify(night.latest()));
 if(req.method==='GET'&&req.url==='/api/opportunities')return send('application/json',JSON.stringify(night.opportunities()));
 if(req.method==='GET'&&req.url==='/api/automations/stats')return send('application/json',JSON.stringify(night.stats()));
 if(req.method==='GET'&&req.url==='/api/mcp')return send('application/json',JSON.stringify(mcpState()));
 if(req.method==='GET'&&req.url==='/api/settings/ai-boost')return send('application/json',JSON.stringify(boost.settings()));
 if(req.method==='GET'&&req.url==='/api/ai')return send('application/json',JSON.stringify(await localStatus()));
 if(req.method==='GET'&&req.url==='/api/traces')return send('application/json',JSON.stringify(traceList()));
 if(req.method==='GET'&&req.url.startsWith('/api/traces/')){
   const trace=readTrace(req.url.slice('/api/traces/'.length));
   if(!trace){res.statusCode=404;return send('application/json',JSON.stringify({error:'Trace unavailable for this run.'}))}
   return send('application/json',JSON.stringify(trace));
 }
 if(req.method==='GET'&&req.url==='/widget')return send('text/html; charset=utf-8',fs.readFileSync(path.join(here,'widget','index.html')));
 if(req.method==='GET'&&req.url==='/widget/icon.png')return send('image/png',fs.readFileSync(path.join(here,'widget','deskwork.png')));
 if(req.method==='GET'&&req.url==='/widget/renderer.js')return send('application/javascript; charset=utf-8',fs.readFileSync(path.join(here,'widget','renderer.js')));
 if(req.method==='GET'&&req.url==='/api/agents')return send('application/json',JSON.stringify(teamState()));
 if(req.method==='GET'&&req.url==='/api/home'){
   const now=new Date();
   const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
   const clock=now.toTimeString().slice(0,5);
   const enabled=all().filter(w=>w.is_enabled);
   const scheduled=enabled.filter(w=>w.freq==='daily').sort((a,b)=>a.at.localeCompare(b.at));
   const today=scheduled.find(w=>w.at>=clock && !db.prepare('SELECT 1 FROM runs WHERE wid=? AND day=?').get(w.id,now.toDateString()));
   const next=today||scheduled[0];
   return send('application/json',JSON.stringify({service:'Deskwork',pid:process.pid,
     active:enabled.length,runs_today:db.prepare('SELECT count(*) AS n FROM runs WHERE time>=?').get(midnight).n,
     next:next?{name:next.name,time:next.at,day:today?'Today':'Tomorrow'}:null,
     approvals:db.prepare(`SELECT p.run_id,p.destination,p.preview,
       json_extract(w.config,'$.name') AS workflow FROM pending_approval p
       JOIN runs r ON p.run_id=r.id JOIN workflows w ON w.id=r.wid
       WHERE p.status='pending' ORDER BY r.time DESC`).all().concat(team.pending(),workers.pending())}));
 }
 if(req.method==='GET'&&req.url==='/api/state')return send('application/json',JSON.stringify(state()));
 if(req.method!=='POST'){
   res.statusCode=404;
   return send('application/json',JSON.stringify({error:'Unknown endpoint'}));
 }
 const mediaType=req.headers['content-type']?.split(';',1)[0].trim().toLowerCase();
 if(req.headers.origin!=='http://'+host||mediaType!=='application/json')throw Error('Invalid request');
 const workerType=({'/api/workers/create':'create_worker','/api/workers/run':'run_worker'})[req.url];
 req.setEncoding('utf8');
 let raw='';for await(const part of req){raw+=part;if(raw.length>(workerType==='create_worker'?140000:16384))throw Error('Request too large')}
 const b=parseRequestObject(raw);
 if(req.url==='/api/sprints'){
   if(typeof b?.title!=='string'||b.title.length>120)throw Error('Enter a title up to 120 characters.');
   return send('application/json',JSON.stringify(createSprint(db,{agent_id:'personal',...b})));
 }
 const sprintMatch=req.url.match(/^\/api\/sprints\/([a-f0-9-]+)\/checkin$/);
 if(sprintMatch)return send('application/json',JSON.stringify(checkinSprint(db,sprintMatch[1],sprintDay())));
 if(workerType)return send('application/json',JSON.stringify(await workers.propose(workerType,b)));
 if(req.url==='/api/settings/ai-boost')return send('application/json',JSON.stringify(boost.save(b)));
 if(req.url==='/api/digest/generate')return send('application/json',JSON.stringify(await night.generate()));
 if(req.url==='/api/opportunities/scan')return send('application/json',JSON.stringify(night.scan()));
 const opportunityRoute=req.url.match(/^\/api\/opportunities\/([a-f0-9]+)\/action$/);
 if(opportunityRoute)return send('application/json',JSON.stringify(night.action(opportunityRoute[1],b.action)));
 if(req.url==='/api/automations/enabled'){
   if(typeof b.enabled!=='boolean'||!db.prepare(`UPDATE workflows SET is_enabled=?,
     config=json_set(config,'$.scheduleChangedAt',?) WHERE id=?`).run(Number(b.enabled),Date.now(),b.id).changes)
     throw Error('Invalid workflow or status.');
   return send('application/json',JSON.stringify({enabled:b.enabled}));
 }
 if(req.url==='/api/mcp/reload')return send('application/json',JSON.stringify(await reloadMcp()));
 if(req.url==='/api/agents/enabled')return send('application/json',JSON.stringify(team.toggle(b)));
 if(req.url==='/api/agents/draft'){
   if(typeof b.name!=='string'||!b.name.trim()||typeof b.role!=='string'||!b.role.trim())throw Error('Name and role required.');
   return send('application/json',JSON.stringify(await command(b.role.trim(),{name:b.name.trim(),role:b.role.trim()})));
 }
 if(req.url==='/api/jerry/command')return send('application/json',JSON.stringify(await command(b.message)));
 if(req.url==='/api/workflows/draft'){
   const saved=state().reverse().sort((a,b)=>(b.lastMs||0)-(a.lastMs||0));
   return send('application/json',JSON.stringify(await draftWorkflow(b,saved)));
 }
 if(req.url==='/api/ask')return send('application/json',JSON.stringify(await askLocal(b.message)));
 let id=b.id;
 if(req.url==='/api/save'&&id&&db.prepare("SELECT id FROM runs WHERE wid=? AND status IN ('Researching','Queued','Stopping')").get(id))throw Error('Wait for the current run to finish before editing.');
 if(req.url==='/api/save'){const w={id:id||randomUUID(),name:String(b.name||'').trim().slice(0,80),root:b.action==='mcp'?'':folder(b.root),...mcpConfig(b),lookup:b.action==="reels"&&b.lookup===true,report:b.report===true,action:b.action,freq:b.freq,at:b.at};if(!w.name||!['inventory','words','lines','reels','mcp'].includes(w.action)||!['daily','manual'].includes(w.freq)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(w.at))throw Error('Invalid workflow settings');const previous=all().find(item=>item.id===w.id);
 const minutes=b.minutes_saved_per_run??previous?.minutes_saved_per_run??10;
 if(!Number.isInteger(minutes)||minutes<0||minutes>1440)throw Error('Enter an estimate from 0 to 1440 minutes.');
 w.scheduleChangedAt=Date.now();
 db.prepare('INSERT INTO workflows(id,config,minutes_saved_per_run) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,minutes_saved_per_run=excluded.minutes_saved_per_run').run(w.id,JSON.stringify(w),minutes);id=w.id}
 else if(req.url==='/api/delete')deleteWorkflow(id);
 else if(req.url==='/api/end-task')endTask(id,b.runId);
 else if(req.url==='/api/run'){const w=all().find(w=>w.id===id);if(!w)throw Error('Unknown workflow');execute(w,'Manual')}
 else if(req.url==='/api/approve'||req.url==='/api/reject'){
   if(b.type==='create_worker'||b.type==='run_worker'){
     if(Object.keys(b).some(k=>!['type','id'].includes(k)))throw Error('Worker requests are immutable.');
     return send('application/json',JSON.stringify(await workers.decide(b,req.url.endsWith('approve'))));
   }
   if(b.type==='agent_plan'){
     if(Object.keys(b).some(k=>!['type','id'].includes(k)))throw Error('Agent plans are immutable.');
     return send('application/json',JSON.stringify(team.decide(id,req.url.endsWith('approve'))));
   }
   if(b.type!==undefined)throw Error('Unknown approval type.');
   await decide(id,req.url.endsWith('approve'));
 }else throw Error('Unknown endpoint');
 send('application/json',JSON.stringify({id}))
 }catch(e){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}))}
}).listen(port,'127.0.0.1',()=>{process.send?.({ready:true});void localStatus();void reloadMcp().then(()=>{registryReady=true; runDaily(new Date())});console.log('Deskwork: http://'+host)});
let registryReady=false;
const alreadyScheduled=db.prepare('SELECT 1 FROM runs WHERE wid=? AND day=?');
function runDaily(now){
 const day=now.toDateString(), clock=now.toTimeString().slice(0,5);
 for(const w of all()){
   if(!w.is_enabled || w.freq!=='daily' || w.at>clock)continue;
   if(w.action==='mcp' && !registryReady)continue;
   // Legacy workflows predate the edit timestamp. Only consider today's local slot.
   const [hour,minute]=w.at.split(':').map(Number);
   const due=new Date(now).setHours(hour,minute,0,0);
   if(w.at<clock && w.scheduleChangedAt>due)continue;
   if(alreadyScheduled.get(w.id,day))continue;
   try{execute(w,'Scheduled',day)}
   catch(e){
     const failedId=randomUUID();
     const result=db.prepare('INSERT OR IGNORE INTO runs VALUES(?,?,?,?,?,?,?,?)')
       .run(failedId,w.id,Date.now(),'Scheduled','Failed',e.message,null,day);
     if(result.changes)runTrace(failedId);
   }
 }
}
setInterval(()=>{
 const now=new Date();
 night.tick(now);
 runDaily(now);
},2000);
