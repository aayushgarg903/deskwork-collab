import {randomUUID,createHash} from 'node:crypto';

const builder='agent_builder';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clean=(text,max)=>typeof text==='string' && text.trim() && text.length<=max && !/[\x00-\x1f]/.test(text);

export function specialistTitle(goal){
  const subject=goal.toLowerCase().replace(/https?:\/\/\S+/g,'')
    .split(/\s+(?:from|using|via|and|with|based on)\s+/)[0]
    .replace(/\b(?:please|plan|build|create|make|design|develop|hire|draft|specialist|agent|an?|the|my|me|to)\b/g,' ')
    .replace(/[^a-z0-9 ]+/g,' ').trim();
  const [task,client]=subject.split(/\s+for\s+/);
  const words=[client,task].filter(Boolean).join(' ').split(/\s+/).filter(w=>w&&w.length<=24);
  const title=[];
  for(const word of words){
    if(title.length>=5||title.join(' ').length+word.length>50)break;
    title.push(word[0].toUpperCase()+word.slice(1));
  }
  return (title.join(' ')||'Project')+' Specialist';
}

export function createTeam(db,{mcp,storeTrace,readTrace,generate}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, system_prompt TEXT NOT NULL,
      allowed_tools_json TEXT NOT NULL, script_path TEXT CHECK(script_path IS NULL),
      status TEXT NOT NULL CHECK(status IN ('enabled','disabled')), created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_plans(
      id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type='agent_plan'),
      payload TEXT NOT NULL, created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      resolved_at INTEGER
    );
    CREATE TRIGGER IF NOT EXISTS freeze_agent_plan BEFORE UPDATE ON agent_plans
    WHEN OLD.status!='pending' OR NEW.payload!=OLD.payload OR NEW.id!=OLD.id
      OR NEW.created_at!=OLD.created_at OR NEW.type!=OLD.type OR NEW.status='pending'
    BEGIN SELECT RAISE(ABORT,'Immutable agent plan'); END;
  `);
  const insert=db.prepare(`INSERT INTO agents
    (id,name,role,system_prompt,allowed_tools_json,script_path,status,created_at)
    VALUES(?,?,?,?,?,NULL,'enabled',?) ON CONFLICT(id) DO NOTHING`);
  insert.run(builder,'Builder Agent','Plan specialist roles and draft steps',
    'Draft plans and worker proposals only. Never execute or write scripts.','[]',Date.now());

  db.prepare(`UPDATE agents SET system_prompt=? WHERE id=? AND system_prompt=?`).run(
    'Draft plans and worker proposals only. Never execute or write scripts.',builder,
    'Draft plans only. Never run commands, create scripts or invoke tools.');

  function catalog(){
    const entries=[];
    for(const a of db.prepare("SELECT * FROM agents WHERE status='enabled' ORDER BY id").all()){
      entries.push({kind:'agent',id:a.id,name:a.name,role:a.role,revision:hash(a)});
    }
    for(const row of db.prepare('SELECT id,config FROM workflows WHERE is_enabled=1 ORDER BY id').all()){
      const w=JSON.parse(row.config);
      if(w.action==='mcp' && (!mcp.tools.has(w.toolId)||mcp.tools.get(w.toolId).revision!==w.toolRevision))continue;
      entries.push({kind:'workflow',id:row.id,name:w.name,role:w.action,revision:hash(row.config)});
    }
    for(const t of mcp.tools.values()){
      if(mcp.servers.get(t.server)?.status==='Connected')
        entries.push({kind:'tool',id:t.id,name:t.name,role:t.server,revision:t.revision});
    }
    return entries;
  }
  function validate(plan){
    const available=catalog();
    for(const ref of [plan.builder,...plan.steps.map(s=>s.resource).filter(Boolean)]){
      if(!available.some(r=>r.kind===ref.kind && r.id===ref.id && r.revision===ref.revision))
        throw Error('Agent, workflow or tool disabled or changed. Request a fresh plan.');
    }
  }
  function card(row){
    const plan=JSON.parse(row.payload);
    return {id:row.id,type:row.type,status:row.status,workflow:'Hire · '+plan.specialist.name,
      destination:'Register this specialist only. No files, commands or tool access.',
      preview:JSON.stringify(plan,null,2)};
  }
  const pending=()=>db.prepare("SELECT * FROM agent_plans WHERE status='pending' ORDER BY created_at DESC").all().map(card);
  function state(){
    const agents=db.prepare(`SELECT id,name,role,status,allowed_tools_json,
      (SELECT count(*) FROM agent_plans p WHERE json_extract(p.payload,'$.builder.id')=a.id) AS runs
      FROM agents a ORDER BY created_at`).all().map(({allowed_tools_json,...a})=>({...a,tools:JSON.parse(allowed_tools_json)}));
    const counts=db.prepare(`SELECT json_extract(payload,'$.agent_id') AS agent,count(*) AS runs
      FROM worker_approvals WHERE type='run_worker' AND status IN ('running','completed','failed') GROUP BY agent`).all();
    for(const agent of agents)agent.workerRuns=counts.find(c=>c.agent===agent.id)?.runs||0;
    const history=db.prepare(`SELECT id,status,created_at,json_extract(payload,'$.specialist.name') AS name
      FROM agent_plans ORDER BY created_at DESC LIMIT 20`).all();
    return {agents,pending:pending(),history};
  }
  function toggle({id,enabled}){
    if(typeof enabled!=='boolean'||!db.prepare('UPDATE agents SET status=? WHERE id=?').run(enabled?'enabled':'disabled',id).changes)
      throw Error('Invalid agent or status.');
    return {id,enabled};
  }
  async function draft(goal,trace,manual,{deterministic=false}={}){
    const available=catalog();
    const author=available.find(r=>r.kind==='agent'&&r.id===builder);
    if(!author)throw Error('Turn on Builder Agent before planning.');
    const words=goal.toLowerCase().match(/[a-z0-9]{4,}/g)||[];
    function score(r){
      const label=(r.name+' '+r.role).toLowerCase();
      return words.filter(w=>label.includes(w)).length;
    }
    const choices=available.filter(r=>r!==author).sort((a,b)=>score(b)-score(a)).slice(0,10);
    let suggestion;
    if(!manual&&!deterministic){
      try{
        const reply=await generate(goal,choices.map(r=>[r.kind,r.name.slice(0,48),r.role.slice(0,48)]));
        if(clean(reply?.name,64)&&clean(reply.role,180)&&Array.isArray(reply.steps)&&
          reply.steps.length>=2&&reply.steps.length<=6&&reply.steps.every(s=>clean(s?.task,180)&&
            Number.isInteger(s.index)&&s.index>=-1&&s.index<choices.length))suggestion=reply;
      }catch{/* Local model unavailable or incomplete. Use only known records below. */}
      trace.tool_calls.push({tool:'ollama.plan',arguments:{choices:choices.length},output:suggestion?'Draft ready':'Local catalog fallback'});
    }
    const name=manual?.name||suggestion?.name||specialistTitle(goal);
    const role=manual?.role||suggestion?.role||goal.replace(/\s+/g,' ').trim().slice(0,180);
    if(!clean(name,64)||!clean(role,180))throw Error('Enter a specialist name and role.');
    const tasks=goal.split(/\s+(?:and then|then|and)\s+|[;\n]+/i).map(t=>t.trim()).filter(Boolean).slice(0,4);
    const steps=suggestion?suggestion.steps.map(s=>({task:s.task,resource:choices[s.index]??null})):[
      {task:'Review the goal and confirm the required inputs.',resource:author},
      ...choices.filter(score).slice(0,3).map(resource=>({task:'Review applicability of '+resource.name,resource})),
      ...tasks.map(task=>({task:'Define requirements for '+task.slice(0,180),resource:null})),
      {task:'Review missing capabilities and request separate authorization.',resource:null}
    ];
    const specialist={id:'agent_'+randomUUID(),name,role,system_prompt:'Plan only. Scope: '+role,
      allowed_tools:[],script_path:null,status:'enabled'};
    const plan={goal,specialist,steps,builder:author,files:[],commands:[],permissions:'Registration only. Unmapped steps require review.'};
    validate(plan);
    const row={id:trace.id,type:'agent_plan',payload:JSON.stringify(plan),status:'pending'};
    trace.boss_decision={intent:'draft_plan',agent_id:builder,reason:deterministic?'Use the local catalog after an invalid model reply.':'Delegate planning only.'};
    trace.tool_calls.push({tool:'agent.draft',arguments:{agent_id:builder},output:steps});
    trace.permission_check='paused_for_approval';
    trace.result={status:'Awaiting approval',summary:name,duration_ms:Date.now()-trace.trigger.timestamp};
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('INSERT INTO agent_plans(id,type,payload,created_at) VALUES(?,?,?,?)').run(row.id,row.type,row.payload,Date.now());
      storeTrace(trace);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    return {intent:'draft_plan',text:'Review the plan. Approval registers '+name+' only.',trace_id:row.id,pending_approval:card(row)};
  }
  function decide(id,approve){
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=db.prepare("SELECT * FROM agent_plans WHERE id=? AND status='pending'").get(id);
      if(!row)throw Error('Unknown or already resolved agent plan.');
      const plan=JSON.parse(row.payload),a=plan.specialist;
      if(approve){
        validate(plan);
        if(!insert.run(a.id,a.name,a.role,a.system_prompt,JSON.stringify(a.allowed_tools),Date.now()).changes)
          throw Error('Specialist already exists.');
      }
      const status=approve?'approved':'rejected';
      db.prepare('UPDATE agent_plans SET status=?,resolved_at=? WHERE id=?').run(status,Date.now(),id);
      const trace=readTrace(id);
      trace.permission_check=status+'_by_user';
      trace.tool_calls.push({tool:approve?'agent.register':'agent.reject',arguments:{id:a.id},output:status});
      trace.result={...trace.result,status:approve?'Registered':'Rejected'};
      storeTrace(trace);
      db.exec('COMMIT');
      return {id,status};
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  return {state,pending,toggle,draft,decide};
}

// Only direct build requests enter the approval queue. Leave planning and
// named workflow commands to the existing router.
export function clientBuildIntent(message){
  const input=message.trim().toLowerCase().replace(/^(?:please |can you |could you )+/,'');
  if(!/^(build|create|generate|make|draft|write)\s/.test(input))return null;
  const site=/\b(?:website|web site|site)\b/.test(input);
  const pitch=/\bpitch\b/.test(input);
  if(!site&&!pitch)return null;
  const sample=/\b(sample|demo|fictional)\b/.test(input.split('clients/')[0]);
  const explicit=input.match(/(?:^|\s)clients\/([a-z0-9][a-z0-9_-]{0,62})(?:\/profile\.json)?[.!]?$/);
  const named=input.match(/\b(?:for|slug)\s+(?:client\s+)?([a-z0-9][a-z0-9_-]{0,62})[.!]?$/);
  if(input.includes('/')&&!explicit)throw Error('Use clients/<slug> or clients/<slug>/profile.json.');
  const slug=explicit?.[1]||named?.[1]||(sample?'sample-dental-clinic':null);
  if(!slug)throw Error('Specify the client folder, for example clients/fern-dental, or request a sample.');
  const output='clients/'+slug;
  const script='workers/custom/'+(pitch?'pitch_generator.py':'site_builder.py');
  const args=[...(sample?['--sample']:['--profile',output+'/profile.json']),'--out',output+(pitch?'/pitch.md':'/site')];
  return {script,args,output,agent_id:'agent_builder'};
}
