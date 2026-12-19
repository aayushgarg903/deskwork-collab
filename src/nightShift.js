const fs=require('node:fs');
const {randomUUID,createHash}=require('node:crypto');
const path=require('node:path');
const localDate=date=>[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');

module.exports=function nightShift(db,{summarize,workflows,execute,unprocessed}){
  const columns=db.prepare('PRAGMA table_info(workflows)').all().map(column=>column.name);
  if(!columns.includes('minutes_saved_per_run'))db.exec('ALTER TABLE workflows ADD COLUMN minutes_saved_per_run INTEGER NOT NULL DEFAULT 10');
  if(!columns.includes('is_enabled'))db.exec('ALTER TABLE workflows ADD COLUMN is_enabled INTEGER NOT NULL DEFAULT 1');
  db.exec(
    'CREATE TABLE IF NOT EXISTS overnight_digests(id TEXT PRIMARY KEY,digest_date TEXT UNIQUE,summary_bullets_json TEXT NOT NULL,runs_count INTEGER,approvals_pending_count INTEGER,created_at INTEGER);'+
    "CREATE TABLE IF NOT EXISTS opportunities(id TEXT PRIMARY KEY,title TEXT,reason TEXT,suggested_workflow_id TEXT,draft_payload_json TEXT,estimated_minutes_saved INTEGER,status TEXT CHECK(status IN ('pending','executed','dismissed')),created_at INTEGER,resolved_at INTEGER);"+
    'CREATE TABLE IF NOT EXISTS night_shift_days(day TEXT PRIMARY KEY);'
  );
  const pending=()=>db.prepare("SELECT count(*) + (SELECT count(*) FROM worker_approvals WHERE status='pending') + (SELECT count(*) FROM agent_plans WHERE status='pending') AS count FROM pending_approval WHERE status='pending'").get().count;
  const latest=()=>{
    const row=db.prepare('SELECT * FROM overnight_digests ORDER BY created_at DESC LIMIT 1').get();
    return {digest:row?{...row,bullets:JSON.parse(row.summary_bullets_json)}:null,pending:pending()};
  };
  let generating;
  function generate(){
    if(!generating)generating=generateOnce().finally(()=>{generating=null});
    return generating;
  }
  async function generateOnce(){
    const now=new Date(),since=now.getTime()-86400000;
    const statuses=db.prepare('SELECT status,count(*) AS count FROM runs WHERE time>=? GROUP BY status').all(since);
    const runs=statuses.reduce((total,row)=>total+row.count,0);
    const approvals=pending();
    const traces=db.prepare("SELECT substr(json_extract(payload,'$.result.summary'),1,100) AS summary FROM activity_traces WHERE time>=? ORDER BY time DESC LIMIT 6").all(since);
    let bullets;
    try{
      bullets=await summarize({runs,statuses,approvals_pending:approvals,recent:traces.map(row=>row.summary)});
      if(!Array.isArray(bullets)||bullets.length<2||bullets.length>4||bullets.some(b=>typeof b!=='string'||!b.trim()||b.length>250))
        throw Error('Invalid digest format');
    }catch{
      bullets=[runs+' workflow runs in the past 24 hours.', approvals+' approvals awaiting a decision.'];
      if(statuses.length)bullets.push(statuses.map(row=>row.status+' '+row.count).join(' · '));
    }
    db.prepare('INSERT INTO overnight_digests VALUES(?,?,?,?,?,?) ON CONFLICT(digest_date) DO UPDATE SET summary_bullets_json=excluded.summary_bullets_json,runs_count=excluded.runs_count,approvals_pending_count=excluded.approvals_pending_count,created_at=excluded.created_at')
      .run(randomUUID(),localDate(now),JSON.stringify(bullets),runs,approvals,now.getTime());
    return latest();
  }
  const opportunities=()=>db.prepare("SELECT * FROM opportunities WHERE status='pending' ORDER BY created_at DESC").all();
  function scan(){
    const insert=db.prepare("INSERT OR IGNORE INTO opportunities VALUES(?,?,?,?,?,?,'pending',?,NULL)");
    for(const w of workflows()){
      if(!w.is_enabled)continue;
      const last=db.prepare('SELECT id,status FROM runs WHERE wid=? ORDER BY time DESC,rowid DESC LIMIT 1').get(w.id);
      if(last && ['Queued','Researching','Stopping','MCP executing','Awaiting approval'].includes(last.status))continue;
      let kind,token,title,reason;
      const local=w.action!=='mcp';
      let files;
      if(local){
        try{
          if(fs.realpathSync.native(w.root)!==w.root)throw Error('Folder moved');
          files=fs.readdirSync(w.root,{withFileTypes:true}).filter(entry=>entry.isFile());
        }catch{files=null}
      }
      if(local&&!files?.length){
        kind='missing';token=w.root;title='Check inputs for '+w.name;
        reason='The approved folder is missing, unavailable, or empty.';
      }else if(last&&['Failed','Partial'].includes(last.status)){
        kind='retry';token=last.id;title='Review and retry '+w.name;
        reason='The latest run failed or completed with errors.';
      }else if(w.action==='reels'){
        let fresh;
        try{fresh=unprocessed(w.root)}catch{continue}
        if(!fresh.length)continue;
        kind='new';token=JSON.stringify(fresh.sort()); title='Process new inputs for '+w.name;
        reason=fresh.length+' video or reel inputs still need reports.';
      }else if(local&&!last){
        kind='first';token=w.root;title='Run '+w.name;
        reason='The saved folder has files and this workflow has no runs yet.';
      }else continue;
      const id=createHash('sha256').update(JSON.stringify([w.id,kind,token])).digest('hex');
      insert.run(id,title,reason,w.id,JSON.stringify({kind,token}),w.minutes_saved_per_run,Date.now());
    }
    return opportunities();
  }
  function action(id,choice){
    const row=db.prepare("SELECT * FROM opportunities WHERE id=? AND status='pending'").get(id);
    if(!row)throw Error('This opportunity has already been resolved.');
    if(choice!=='execute'&&choice!=='dismiss')throw Error('Invalid opportunity action.');
    let runId=null;
    if(choice==='execute'){
      const w=workflows().find(item=>item.id===row.suggested_workflow_id);
      if(!w?.is_enabled)throw Error('This workflow is missing or turned off.');
      if(JSON.parse(row.draft_payload_json).kind==='missing')throw Error('Update the workflow inputs before running.');
      runId=execute(w,'Manual');
    }
    db.prepare('UPDATE opportunities SET status=?,resolved_at=? WHERE id=?')
      .run(choice==='execute'?'executed':'dismissed',Date.now(),id);
    return {run_id:runId,pending_approval:runId?db.prepare("SELECT * FROM pending_approval WHERE run_id=? AND status='pending'").get(runId)||null:null};
  }
  function tick(now){
    if(now.getHours()!==0||now.getMinutes()!==1)return;
    if(db.prepare('INSERT OR IGNORE INTO night_shift_days VALUES(?)').run(localDate(now)).changes){
      void generate().catch(console.error);
      try{scan()}catch(error){console.error(error.message)}
    }
  }
  function stats(now=new Date()){
    const start=new Date(now.getFullYear(),now.getMonth(),1).getTime();
    return db.prepare("SELECT count(*) AS runs,coalesce(sum(CASE WHEN r.status='Completed' OR r.status IN ('Approved · report created','Approved · MCP action completed') THEN CASE WHEN r.result LIKE 'Already filed · %' AND instr(r.result,'Saved · ')=0 THEN 0 ELSE w.minutes_saved_per_run END ELSE 0 END),0) AS minutes FROM runs r JOIN workflows w ON w.id=r.wid WHERE r.time>=?").get(start);
  }
  return {latest,generate,opportunities,scan,action,tick,stats};
};
