import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { listClientWorkspaces } from './clientWorkspace.mjs';
import { createSprint } from './sprints.mjs';
import { plus, today } from './personalOs.mjs';
import { migrationBackup } from './focus.mjs';

const exec = promisify(execFile);
const check = (condition, message = 'Invalid advisor request') => {
  if (!condition) throw Error(message);
};
export const horizons = ['this_week','days_30','days_90','months_6','year_1','long_term'];
export const horizonGroup = (h) => horizons.indexOf(h) < 3 ? 'short' : 'long';
const pillars = ['business','career','coding','health','finance','personal'];
const routes = ['','clients','calendar','life','sprints','goals','overview','workflows','code'];
const modes = ['auto','short','long','balanced'];
const daysBetween = (a,b) => Math.round((Date.parse(a)-Date.parse(b))/86400000);
const clean = (s, max=160) => {
  check(typeof s === 'string' && s.length <= max);
  return s.trim();
};
const scrub = (s) => /secret|credential|password|token|api[ _-]?key|private key|bearer |[A-Za-z0-9_\-]{32,}/i.test(s)
  ? '[redacted]' : s.replace(/[\x00-\x1f]/g,' ').slice(0,180);
const skip = /^(\.|node_modules$|vendor$|dist$|build$|target$|coverage$|clients$|data$|backups?$|snapshots?$)|secret|credential|password|token|private|keyfile|api[_-]?key|\.env/i;
function rootPath(input) {
  check(typeof input === 'string' && input.length < 1024 && path.isAbsolute(input) &&
    !/^(?:\\\\|\/\/)|[\0\r\n]/.test(input) && !input.split(/[\\/]/).includes('..'), 'Choose an absolute local project folder');
  const dir = path.resolve(input);
  let part = path.parse(dir).root;
  check(dir !== part, 'Choose a project, not a drive');
  for (const name of dir.slice(part.length).split(path.sep)) {
    check(!['.git','.ssh','.aws','.gnupg','node_modules'].includes(name.toLowerCase()), 'Protected directory');
    part = path.join(part,name);
    const stat = fs.lstatSync(part);
    check(stat.isDirectory() && !stat.isSymbolicLink(), 'Linked or non-directory path');
  }
  return dir;
}
function boundedText(file, limit=32768) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512000) return '';
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const actual = fs.fstatSync(fd);
    if (actual.ino !== stat.ino || actual.dev !== stat.dev || !actual.isFile()) return '';
    const buf = Buffer.alloc(Math.min(limit,actual.size));
    const count = fs.readSync(fd,buf);
    return buf.subarray(0,count).includes(0) ? '' : buf.toString('utf8',0,count);
  } finally { fs.closeSync(fd); }
}
async function pulse(repo, now) {
  const result = { ...repo, branch:null, commits:[], dirty:null, weekCommits:null,
    todo:0, files:0, capped:false, docs:[], testStatus:repo.test_status || null };
  let dir;
  try { dir = rootPath(repo.path); } catch { return {...result, error:'Folder unavailable'}; }
  try {
    const recorded=JSON.parse(boundedText(path.join(dir,'test-results.json'),16384));
    if (['passed','failed','skipped'].includes(recorded.status)) result.testStatus=recorded.status;
    else if (typeof recorded.success==='boolean') result.testStatus=recorded.success?'passed':'failed';
  } catch { /* A missing or unrecognized report is unknown, never a pass. */ }
  const queue = [dir], deadline = Date.now()+180;
  let visited = 0, bytes = 0;
  for (const name of ['README.md','AGENTS.md','DESKWORK.md']) {
    try {
      const snippet = boundedText(path.join(dir,name),2048).split(/\r?\n/).filter(Boolean).slice(0,3).join(' ');
      if (snippet) result.docs.push({file:name, snippet:scrub(snippet)});
    } catch {}
  }
  scan: while (queue.length) {
    let handle;
    try {
      const folder = queue.shift();
      handle = fs.opendirSync(folder);
      for (let entry; (entry = handle.readSync());) {
        if (++visited>700 || result.files>=120 || bytes>=1500000 || Date.now()>deadline) {
          result.capped=true; break scan;
        }
        if (entry.isSymbolicLink() || skip.test(entry.name)) continue;
        const file=path.join(folder,entry.name);
        if (entry.isDirectory()) { queue.push(file); continue; }
        if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|py|rs|go|java|css|html|md|sql|cs|cpp)$/i.test(entry.name)) continue;
        const source=boundedText(file);
        if (!source) continue;
        bytes+=Buffer.byteLength(source);
        result.files++;
        const count=(source.match(/\b(?:TODO|FIXME)\b/g)||[]).length;
        if (count && !result.firstTodo) result.firstTodo=path.relative(dir,file);
        result.todo+=count;
      }
    } catch { result.capped=true; } finally { handle?.closeSync(); }
  }
  // No shell, index refresh, hooks, network, external filters or submodule traversal.
  const gitDir=path.join(dir,'.git');
  try {
    if (!fs.lstatSync(gitDir).isDirectory()) return result;
    const config=boundedText(path.join(gitDir,'config'),65536);
    if (!config || fs.statSync(path.join(gitDir,'config')).size>65536 ||
        /\[\s*(?:filter|include|includeIf)|worktree\s*=|worktreeConfig|promisor|partialclone/i.test(config))
      return {...result,error:'Git inspection skipped for custom configuration'};
    const env = { PATH:process.env.PATH, GIT_OPTIONAL_LOCKS:'0', GIT_TERMINAL_PROMPT:'0',
      GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
      GIT_ALLOW_PROTOCOL:'', GIT_NO_LAZY_FETCH:'1', GIT_NO_REPLACE_OBJECTS:'1' };
    if (process.env.SystemRoot) env.SystemRoot=process.env.SystemRoot;
    const git = async (...args) => (await exec('git', ['--no-pager','-c','core.fsmonitor=false',
      '-c','core.hooksPath=disabled-hooks','--git-dir='+gitDir,'--work-tree='+dir,...args],
      {cwd:dir,env,timeout:1500,maxBuffer:65536,windowsHide:true})).stdout;
    const [branch,log,status,total] = await Promise.allSettled([
      git('rev-parse','--abbrev-ref','HEAD'),
      git('log','-10','--format=%h%x09%cI%x09%s','--no-show-signature'),
      git('status','--short','-z','--no-renames','--ignore-submodules=all','--untracked-files=normal'),
      git('rev-list','--count','--since='+new Date(now-7*86400000).toISOString(),'HEAD'),
    ]);
    result.branch=branch.value?.trim() || null;
    result.dirty=status.value == null ? null : status.value.split('\0').filter(Boolean).length;
    if (total.value) result.weekCommits=Number(total.value);
    result.commits=(log.value||'').trim().split('\n').filter(Boolean).map((line)=>{
      const [sha,at,...subject]=line.split('\t');
      return {sha,at,subject:scrub(subject.join(' '))};
    });
    if (result.commits.length) result.idleDays=Math.max(0,Math.floor((now-Date.parse(result.commits[0].at))/86400000));
    if (status.status==='rejected') result.error='Git status unavailable';
  } catch { result.gitUnavailable=true; }
  return result;
}

export function alignment(goal,e) {
  const daysLeft=goal.target_date ? daysBetween(goal.target_date,e.date) : null;
  const repo=e.repos.find((x)=>x.id===goal.linked_repo);
  let status='no_linked_data', cue='No linked activity recorded';
  if (repo) {
    cue=repo.name+' · '+(repo.weekCommits ?? 'unknown')+' commits in 7 days';
    if (repo.error || repo.testStatus==='failed') {
      status='blocked';
      cue+=' · '+(repo.error||'recorded tests failed');
    }
    else if (repo.weekCommits>0) status='on_track';
    else if (repo.idleDays!=null) status=repo.idleDays>=14?'neglected':'stalled';
  } else if (!goal.linked_repo) {
    const x=e.execution;
    const signal={
      clients:[e.clients.total,e.clients.recent,'recent workspace updates'],
      calendar:[x.tasks.total,x.tasks.done,'tasks completed today'],
      overview:[x.top.total,x.top.done,'priorities completed today'],
      life:[x.workouts,x.workouts,'workouts in 7 days'],
      sprints:[x.sprints.length,x.sprints.filter((s)=>s.last_checkin_date===e.date).length,'sprint check-ins today'],
    }[goal.linked_route];
    if (signal?.[0]) {
      status=signal[1]?'on_track':'stalled';
      cue=signal[1]+' '+signal[2];
    }
  }
  if (daysLeft<0 && status!=='blocked') { status='neglected'; cue+=' · target date passed'; }
  return {...goal, group:horizonGroup(goal.horizon), status_cue:status, days_left:daysLeft, cue};
}

export async function buildWorkEvidence({db, personal, clientsRoot, repos, goals, now=Date.now()}) {
  const date=today(), s=personal.summary(date), w=s.workSummary;
  const clients=listClientWorkspaces(clientsRoot);
  const recent=(x)=>now-Date.parse(x.updatedAt)<7*86400000;
  const done=(items)=>({total:items.length,done:items.filter((x)=>x.is_completed).length});
  const average=(rows,key)=>{
    const values=s.nights.map((d)=>rows.filter((x)=>x.date_key===d && x[key]!=null))
      .filter((day)=>day.length).map((day)=>day.reduce((a,x)=>a+x[key],0));
    return {days:values.length,average:values.length ? Math.round(10*values.reduce((a,x)=>a+x,0)/values.length)/10 : null};
  };
  const wheel=s['life-wheel'].filter((x)=>x.date_key<=date).sort((a,b)=>b.date_key.localeCompare(a.date_key));
  const scores=wheel.filter((x)=>x.date_key===wheel[0]?.date_key).sort((a,b)=>a.score-b.score);
  const daily=s.nights.map((_,i)=>personal.calendar(plus(date,i)));
  const minutes=(v)=>+v.slice(0,2)*60 + +v.slice(3);
  const execution={
    tasks:done(daily[0].filter((x)=>x.item_type==='task')),overdue:w.overdue.length,
    top:done(w.top3.filter((x)=>x.text?.trim())),sprints:w.sprints||[],
    atRisk:(w.sprints||[]).filter((x)=>x.last_checkin_date!==date && !x.jokers_remaining).map((x)=>x.title),
    load:daily.map((items,i)=>({day:plus(date,i),minutes:items.reduce((n,x)=>n+(!x.start_time?0:
      x.end_time?minutes(x.end_time)-minutes(x.start_time):30),0)})),
    sleep:average(s.recovery,'sleep_hours'),water:average(s.water,'amount_ml'),
    calories:average(s.meals,'calories'),protein:average(s.meals,'protein_g'),
    workouts:s.workouts.filter((x)=>s.nights.includes(x.date_key)).length, workoutTarget:s.profile.workouts_per_week,
    wheel:scores.length?{low:scores[0],high:scores.at(-1)}:null, focus:s.focus.totals,
  };
  const failed=db.prepare("SELECT 1 FROM sqlite_master WHERE name='worker_approvals'").get() ?
    db.prepare("SELECT count(*) n FROM worker_approvals WHERE status='failed' AND created_at>=?").get(now-604800000).n:0;
  const evidence={date,execution,approvals:w.approvals||0,failedWorkers:failed,
    clients:{total:clients.length,recent:clients.filter(recent).length,
      needPitch:clients.filter((x)=>x.hasSite&&!x.hasPitch).map((x)=>x.slug),
      pitches:clients.filter((x)=>x.hasPitch).map((x)=>x.slug),delivery:'Unknown unless verified separately',
      stale:clients.filter((x)=>now-Date.parse(x.updatedAt)>14*86400000).map((x)=>x.slug)},
    repos:[]};
  for (let i=0;i<repos.length;i+=2)
    evidence.repos.push(...await Promise.all(repos.slice(i,i+2).map((r)=>pulse(r,now))));
  evidence.goals=goals.filter((g)=>g.status==='active').map((g)=>alignment(g,evidence));
  const stats=(side)=>{
    const items=evidence.goals.filter((g)=>g.group===side);
    return {active:items.length,moving:items.filter((g)=>g.status_cue==='on_track').length};
  };
  const short=stats('short'),long=stats('long');
  evidence.balance={short,long,imbalance:short.active && !long.active?'missing_long':
    long.active && !short.active?'missing_short':short.moving && !long.moving?'long_at_risk':
    long.moving && !short.moving?'short_at_risk':'no_clear_gap'};
  return evidence;
}

export function declaredGoals(text) {
  const out=[];
  const pattern=/(?:^|[;,\n]|\band\s+)\s*(?:my\s+)?(this week|30[- ]days?|90[- ]days?|6[- ]months?|1[- ]year|long[- ]term)\s+goal\s*(?:is|:|=)\s*([^;\n]+?)(?=;|\n|,?\s+and\s+(?:my\s+)?(?:this week|30|90|6|1|long)|$)/gi;
  for (const m of text.matchAll(pattern)) {
    const horizon=horizons[['this','30','90','6','1','long'].findIndex((x)=>m[1].toLowerCase().startsWith(x))];
    out.push({horizon,title:m[2].trim(),pillar:inferPillar(m[2])});
  }
  if (!out.length && /^I (?:want to achieve|aim to) /i.test(text) && !text.includes('?'))
    out.push({title:text.replace(/^I (?:want to achieve|aim to) /i,''),horizon:'long_term',pillar:inferPillar(text)});
  return out.slice(0,6);
}
function inferPillar(s) {
  return /client|saas|revenue|business|paying/i.test(s)?'business':
    /job|intern|career/i.test(s)?'career':/code|coding|dsa/i.test(s)?'coding':
    /sleep|health|gym|workout/i.test(s)?'health':/saving|finance|budget/i.test(s)?'finance':'personal';
}
export const strategyIntent=(s)=>/what (?:should|can|do) i (?:do|work on|focus on|drop|stop|prioriti[sz]e)|what(?:'s| is) next|next best move|review my work|look at my work|plan my (?:next |week)|audit my repos|short[- ](?:run|term)|long[- ](?:run|term)|horizon|i want to achieve|strategic review/i.test(s);

const priorities=['do_now','this_week','defer','stop_doing'];
const efforts=['15m','45m','2h','multi_day'];
const actions=['add_top3','schedule_calendar','create_sprint','save_goal','open_client','open_code','copy_prompt','dismiss','snooze','complete'];
export function validatePlan(plan) {
  check(typeof plan.headline==='string' && Array.isArray(plan.reality_check) &&
    plan.reality_check.length<=3 && plan.reality_check.every((x)=>typeof x==='string') &&
    typeof plan.short_vs_long_split==='string' && Array.isArray(plan.stop_or_defer) &&
    plan.stop_or_defer.length>=1 && plan.stop_or_defer.length<=2);
  check(Array.isArray(plan.recommendations) && plan.recommendations.length<=5);
  for (const r of plan.recommendations) {
    check(['short_run','long_run','both'].includes(r.horizon) && priorities.includes(r.priority) &&
      efforts.includes(r.effort) && ['key','title','why','expected_impact','ready_prompt'].every((k)=>
        typeof r[k]==='string' && r[k].trim()) && Array.isArray(r.actions) && r.actions.every((a)=>actions.includes(a)));
  }
  return plan;
}
export async function generateAdvisorPlan(e,{prompt='',horizon_focus='auto',hidden=[],rank}={}) {
  check(modes.includes(horizon_focus));
  const x=e.execution, c=e.clients, {short,long,imbalance}=e.balance;
  const named=e.goals.filter((g)=>prompt.toLowerCase().includes(g.title.toLowerCase()));
  const revenue=/paying|revenue|client|saas|outreach|₹/i.test(prompt);
  const matchRepo=e.repos.find((r)=>prompt.toLowerCase().includes(r.name.toLowerCase()));
  const focus=horizon_focus==='auto'?(/long[- ](term|run)|year/i.test(prompt)&&!/days?|week/i.test(prompt)?'long':
    /week|days?|today/i.test(prompt)?'short':'balanced'):horizon_focus;
  const ideas=[];
  function add(key,title,why,impact,effort,side,weight,context={}) {
    if (hidden.includes(key)) return;
    const goal=context.goal || e.goals.find((g)=>g.linked_repo && g.linked_repo===context.repo?.id) ||
      e.goals.find((g)=>g.linked_route && g.linked_route===context.route) ||
      e.goals.find((g)=>g.pillar===context.pillar);
    const repo=context.repo || e.repos.find((r)=>r.id===goal?.linked_repo);
    const horizon=goal?.group || side;
    const link=goal?' Goal: '+goal.title+'.':'';
    const source=repo ? repo.path+' @ '+(repo.commits[0]?.sha || 'working tree') :
      context.client?'clients/'+context.client:context.route?'Deskwork #/'+context.route:'Deskwork';
    const rec={key,title,horizon:horizon==='both'?'both':horizon+'_run',effort,why:why+link,
      expected_impact:impact,repo_id:repo?.id||null,client:context.client||null,
      ready_prompt:'Review '+source+' read-only. '+title+'. '+why+link+' Deliver: '+impact+
        ' Cite evidence and propose the smallest next step. Do not edit, publish or send anything.',
      actions:actions.filter((a)=>a!=='open_client'||context.client)};
    const score=weight+(matchRepo && repo?.id===matchRepo.id?55:0)+(horizon===focus?35:0)+(goal?.priority||0)*3+
      (named.includes(goal)?30:0)+(revenue&&context.pillar==='business'?25:0);
    ideas.push({score,rec});
  }
  for (const g of e.goals) {
    const due=g.days_left==null?'':g.days_left<0?' · overdue': ' · '+g.days_left+' days left';
    const verb={blocked:'Unblock',stalled:'Restart',neglected:'Replan',no_linked_data:'Define a checkpoint for',on_track:'Verify progress on'}[g.status_cue];
    add('goal-'+g.id,verb+' '+g.title,g.cue+due+'.',
      g.success_metric?'A dated progress check against '+g.success_metric:'One measurable milestone with a due date',
      g.status_cue==='no_linked_data'?'15m':'45m',g.group,
      (g.status_cue==='on_track'?45:70)+(g.days_left!=null&&g.days_left<=7?16:0),
      {goal:g,pillar:g.pillar,route:g.linked_route});
  }
  if (e.approvals) add('approvals','Review pending decisions',e.approvals+' pending approvals.','A decision on the oldest request','15m','short',84,{route:'team'});
  if (e.failedWorkers) add('failed','Inspect a failed worker trace',e.failedWorkers+' failed worker runs in 7 days.','A reproduction and a safe fix proposal','45m','short',83,{route:'history'});
  const clientOptions={route:'clients',pillar:'business'};
  for (const slug of c.needPitch.slice(0,2))
    add('pitch-'+slug,'Draft a pitch for '+slug,'clients/'+slug+'/site exists without pitch.md.','One tailored pitch draft for review','45m','short',94,{...clientOptions,client:slug});
  if (c.pitches.length) add('delivery-'+c.pitches[0],'Verify delivery for '+c.pitches[0],
    'clients/'+c.pitches[0]+'/pitch.md exists. Delivery is unrecorded.','A verified contact status before any follow-up','15m','short',78,{...clientOptions,client:c.pitches[0]});
  if (c.stale.length) add('stale-'+c.stale[0],'Qualify '+c.stale[0],c.stale[0]+' has no workspace updates in 14 days.',
    'One follow-up decision or a reason to archive','15m','short',68,{...clientOptions,client:c.stale[0]});
  if (!c.total || revenue) add('prospect','Define a paying customer test',c.total+' client workspaces. Revenue is not recorded.',
    'Three named prospects and one offer to validate','45m','short',revenue?85:32,clientOptions);
  if (x.atRisk.length) add('shield-'+x.atRisk[0],'Protect '+x.atRisk[0],'No Jokers left and no check-in today.',
    'One genuine practice session before check-in','45m','short',98,{route:'sprints'});
  if (x.overdue) add('overdue','Triage overdue tasks',x.overdue+' unfinished one-off tasks before today.',
    'A new slot or a deliberate cancellation for the oldest task','15m','short',81,{route:'calendar'});
  for (const r of e.repos) {
    const ref=r.commits[0]?.sha||'no commit available';
    const issue=r.testStatus==='failed'?'Reproduce the failing check in ':r.dirty?'Review open changes in ':
      r.idleDays>=7?'Restart one deliverable in ':'Verify the next release of ';
    add('repo-'+r.id,issue+r.name,r.name+' · '+ref+' · '+(r.dirty??'unknown')+' changed files · '+r.todo+' scanned TODO/FIXME markers.',
      r.firstTodo?'A tested resolution plan for '+r.firstTodo:'A test result and one shippable change',
      '45m','long',(/repo|audit/i.test(prompt)?86:54)+(r.testStatus==='failed'?35:0),{repo:r,route:'code',pillar:'coding'});
  }
  const free=[...x.load].sort((a,b)=>a.minutes-b.minutes)[0];
  add('deep','Reserve a project block on '+free.day,free.minutes+' scheduled minutes on the lightest of seven days.',
    'A protected work block for one deliverable','2h','long',long.moving?40:60,{route:'calendar',pillar:'coding'});
  add('top','Choose one daily outcome',x.top.done+' of '+x.top.total+' priorities complete today.',
    'One specific finish line for today','15m','short',x.top.total?34:58,{route:'overview'});
  add('health','Review recovery before training',x.workouts+' of '+x.workoutTarget+' weekly workouts logged. Sleep: '+
    (x.sleep.days?x.sleep.average+' h over '+x.sleep.days+' nights.':'not logged yet.'),
    'A training or rest decision based on your own logs','15m','both',45,{route:'life',pillar:'health'});
  add('long','Set a measurable 12-month checkpoint',long.active+' active long-run goals.',
    'A milestone with a metric and a target date','45m','long',long.active?20:61,{route:'goals'});
  add('week','Review the week’s open commitments',x.tasks.total-x.tasks.done+' open tasks today.',
    'A shortlist of work to finish or defer','15m','short',38,{route:'calendar'});
  add('focus','Review actual focus time',x.focus.length+' focus categories logged this week.',
    'One schedule adjustment based on measured time','15m','both',35,{route:'calendar'});
  ideas.sort((a,b)=>b.score-a.score);
  let ranked=ideas.slice(0,10).map((a)=>a.rec), backend='local rules';
  if (rank && ranked.length>=3) {
    try {
      const input=ranked.map((r,i)=>({i,topic:r.key.split('-')[0],horizon:r.horizon,effort:r.effort,score:ideas[i].score}));
      const reply=await rank({focus,topics:{revenue,audit:/repo|audit/i.test(prompt)},short,long,options:input});
      check(Array.isArray(reply.order) && reply.order.length===ranked.length &&
        new Set(reply.order).size===ranked.length && reply.order.every((i)=>Number.isInteger(i)&&ranked[i]));
      ranked=reply.order.map((i)=>ranked[i]);
      backend=reply.backend;
    } catch { /* Offline or malformed output keeps the local ranking. */ }
  }
  if (focus==='balanced' && ranked.length>4) {
    for (const side of ['short_run','long_run']) {
      if (!ranked.slice(0,4).some((r)=>r.horizon===side)) {
        const i=ranked.findIndex((r)=>r.horizon===side);
        if (i>=4) ranked.splice(3,0,...ranked.splice(i,1));
      }
    }
  }
  const recommendations=ranked.slice(0,5).map((r,i)=>({...r,priority:i===0?'do_now':i<3?'this_week':'defer'}));
  const repo=e.repos[0];
  const split=short.moving+'/'+short.active+' short and '+long.moving+'/'+long.active+' long goals show activity. '+
    ({missing_long:'Set a longer milestone.',missing_short:'Define a step for this week.',long_at_risk:'Protect longer-term work.',
      short_at_risk:'Protect near-term delivery.',no_clear_gap:'No clear imbalance in linked signals.'}[imbalance]);
  const stop=['Defer new commitments until '+(recommendations[0]?.expected_impact||'the next review')+'.'];
  if (x.overdue || c.needPitch.length) stop.push('Pause new project setup while '+x.overdue+' overdue tasks and '+c.needPitch.length+' missing pitches remain.');
  return {backend_used:backend,...validatePlan({
    headline:/stop|drop|defer/i.test(prompt)?stop.at(-1):recommendations[0]?.title||'All current suggestions are cleared.',
    reality_check:[repo && (repo.path+' · '+(repo.commits[0]?.sha||'Git history unavailable')+' · '+(repo.weekCommits??'unknown')+' commits in 7 days'),
      c.total+' clients · '+c.needPitch.length+' previews without pitches'+(c.needPitch[0]?' · '+c.needPitch[0]:''),
      x.tasks.done+'/'+x.tasks.total+' tasks complete today · '+x.overdue+' overdue'].filter(Boolean),
    recommendations,short_vs_long_split:split,stop_or_defer:stop,
  })};
}

const hasTable=(db,name)=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
export function createAdvisor(db,{dir,root,clientsRoot,personal,rank}) {
  if (!hasTable(db,'horizon_goals')) migrationBackup(db,dir);
  db.exec(`CREATE TABLE IF NOT EXISTS horizon_goals(
    id TEXT PRIMARY KEY, horizon TEXT NOT NULL, pillar TEXT NOT NULL, title TEXT NOT NULL,
    success_metric TEXT, target_date TEXT, priority INTEGER, status TEXT, linked_repo TEXT,
    linked_route TEXT, notes TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS advisor_snapshots(
      id TEXT PRIMARY KEY,date_key TEXT,prompt TEXT,horizon_focus TEXT,backend_used TEXT,
      evidence_json TEXT,recommendations_json TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS advisor_feedback(
      id TEXT PRIMARY KEY,snapshot_id TEXT,rec_key TEXT,action TEXT,snooze_until TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS advisor_repos(
      id TEXT PRIMARY KEY,name TEXT,path TEXT UNIQUE,test_status TEXT);
    CREATE TABLE IF NOT EXISTS advisor_actions(
      snapshot TEXT,rec_key TEXT,action TEXT,PRIMARY KEY(snapshot,rec_key,action));`);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const transaction=(fn)=>{
    db.exec('BEGIN IMMEDIATE');
    try { const result=fn(); db.exec('COMMIT'); return result; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  };
  run("INSERT OR IGNORE INTO advisor_repos VALUES('deskwork','Deskwork',?,NULL)",path.resolve(root));
  const repos=()=>all("SELECT * FROM advisor_repos ORDER BY id='deskwork' DESC, name");
  const goals=()=>all('SELECT * FROM horizon_goals ORDER BY priority DESC,created_at DESC');
  function saveGoal(input,edit=false) {
    const prev=edit?get('SELECT * FROM horizon_goals WHERE id=?',input.id):null;
    check(!edit||prev,'Goal unavailable');
    const x={horizon:'this_week',pillar:'personal',priority:3,status:'active',linked_repo:'',
      linked_route:'',success_metric:'',notes:'',...prev,...input};
    const index=horizons.indexOf(x.horizon);
    check(index>=0 && pillars.includes(x.pillar) && ['active','paused','achieved'].includes(x.status));
    const priority=Number(x.priority);
    check(Number.isInteger(priority)&&priority>=1&&priority<=5);
    check(routes.includes(x.linked_route)&&(!x.linked_repo||repos().some((r)=>r.id===x.linked_repo)));
    const title=clean(x.title,180);
    check(title,'Enter a goal title');
    const d=today();
    const future = (months) => {
      const day = new Date(d);
      const target = new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth()+months+1,0));
      target.setUTCDate(Math.min(target.getUTCDate(),day.getUTCDate()));
      return target.toISOString().slice(0,10);
    };
    const date=x.target_date || [plus(d,(7-new Date(d).getUTCDay())%7),plus(d,30),
      plus(d,90),future(6),future(12),''][index];
    if (date) check(plus(date,0)===date);
    const id=prev?.id||randomUUID();
    run('INSERT OR REPLACE INTO horizon_goals VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,x.horizon,x.pillar,title,clean(x.success_metric,400),date,priority,x.status,x.linked_repo||'',
      x.linked_route,clean(x.notes,2000),prev?.created_at||Date.now(),Date.now());
    return get('SELECT * FROM horizon_goals WHERE id=?',id);
  }
  function hidden() {
    return all(`SELECT DISTINCT rec_key FROM advisor_feedback WHERE action='dismissed'
      OR (action='completed' AND created_at>?) OR (action='snoozed' AND snooze_until>?)`,
      Date.now()-604800000,today()).map((r)=>r.rec_key);
  }
  let cache, pending, changedAt=0;
  async function evidence(ids, fresh=false) {
    const registered=repos();
    if (ids) check(Array.isArray(ids)&&ids.length<=8&&ids.every((id)=>registered.some((r)=>r.id===id)));
    const selected=registered.filter((r)=>!ids||ids.includes(r.id));
    const key=JSON.stringify(selected);
    if (!fresh && cache?.key===key && Date.now()-cache.time<20000) return cache.data;
    if (pending) { await pending; if(cache?.key===key) return cache.data; }
    pending=buildWorkEvidence({db,personal,clientsRoot,repos:selected,goals:goals()});
    try {
      const data=await pending;
      cache={key,time:Date.now(),data};
      return data;
    } finally { pending=null; }
  }
  const visible=(plan)=>{
    const blocked=hidden();
    const recommendations=plan.recommendations.filter((r)=>!blocked.includes(r.key));
    return {...plan,recommendations,headline:recommendations[0]?.title||'Suggestions cleared'};
  };
  async function ask({prompt,horizon_focus='auto',repo_ids},quick=false) {
    prompt=clean(prompt,1600);
    check(prompt && modes.includes(horizon_focus));
    const e=await evidence(repo_ids,!quick);
    const plan=await generateAdvisorPlan(e,{prompt,horizon_focus,hidden:hidden(),rank:quick?null:rank});
    const id=randomUUID();
    run('INSERT INTO advisor_snapshots VALUES(?,?,?,?,?,?,?,?)',id,e.date,prompt,horizon_focus,
      plan.backend_used,JSON.stringify(e),JSON.stringify(plan),Date.now());
    return {...plan,id};
  }
  function action(b) {
    const row=get('SELECT * FROM advisor_snapshots WHERE id=?',b.snapshot_id);
    check(row,'Review unavailable');
    const r=JSON.parse(row.recommendations_json).recommendations.find((r)=>r.key===b.rec_key);
    check(r && r.actions.includes(b.action),'Unknown suggestion');
    const a=b.action;
    if (a==='copy_prompt') return {prompt:r.ready_prompt};
    if (a==='open_client') return {route:'clients',slug:r.client};
    if (a==='open_code') return {repo:repos().find((x)=>x.id===r.repo_id)||repos()[0],prompt:r.ready_prompt};
    return transaction(()=>{
      const args=[row.id,r.key,a];
      check(!get('SELECT 1 FROM advisor_actions WHERE snapshot=? AND rec_key=? AND action=?',...args),
        'Already applied');
      check(!hidden().includes(r.key),'Recommendation already cleared');
      let result={};
      if (['add_top3','schedule_calendar'].includes(a))
        result=personal.planAction(a,r.title,({ '15m':15,'45m':45,'2h':120,multi_day:120 })[r.effort]);
      if (a==='create_sprint') result=createSprint(db,{title:r.title,agent_id:'personal',target_days:7});
      if (a==='save_goal') result=saveGoal({title:r.title,success_metric:r.expected_impact,
        horizon:r.horizon==='long_run'?'months_6':'this_week',linked_repo:r.repo_id||'',pillar:inferPillar(r.title)});
      const feedback=({dismiss:'dismissed',snooze:'snoozed',complete:'completed'})[a]||'accepted';
      run('INSERT INTO advisor_actions VALUES(?,?,?)',...args);
      run('INSERT INTO advisor_feedback VALUES(?,?,?,?,?,?)',randomUUID(),row.id,r.key,feedback,
        a==='snooze'?plus(today(),1):null,Date.now());
      cache=null;
      return {result,feedback};
    });
  }
  async function request(endpoint,method,b={}) {
    const url=new URL(endpoint,'http://localhost');
    const k=url.pathname.split('/').at(-1);
    if (method==='GET') {
      if (k==='goals') return goals();
      if (k==='repos') return repos();
      if (k==='evidence') return evidence(null,true);
      if (k==='history') return all(`SELECT id,date_key,prompt,horizon_focus,backend_used,created_at,recommendations_json
        FROM advisor_snapshots WHERE prompt!='Daily suggestion' ORDER BY created_at DESC LIMIT 20`)
        .map(({recommendations_json,...r})=>({...r,...JSON.parse(recommendations_json)}));
      if (k==='next') {
        const last=get('SELECT * FROM advisor_snapshots WHERE date_key=? ORDER BY created_at DESC LIMIT 1',today());
        if (!last || last.created_at < changedAt) return null;
        return {id:last.id,...visible(JSON.parse(last.recommendations_json))};
      }
    }
    if (k==='ask' && method==='POST') return ask(b);
    if (k==='next' && method==='POST') return ask({prompt:'Daily suggestion'},true);
    if (k==='action' && method==='POST') return action(b);
    if (['goals','repos'].includes(k)) { cache=null; changedAt=Date.now(); }
    if (k==='goals') {
      if (method==='POST' && b.goals) {
        check(Array.isArray(b.goals)&&b.goals.length>0&&b.goals.length<=6);
        return transaction(()=>b.goals.map((g)=>saveGoal(g)));
      }
      if (method==='POST'||method==='PUT') return saveGoal(b,method==='PUT');
      if (method==='DELETE') return {removed:run('DELETE FROM horizon_goals WHERE id=?',b.id).changes};
    }
    if (k==='repos') {
      if (method==='POST') {
        const dir=rootPath(b.path);
        check(!skip.test(path.basename(dir)), 'Choose a project folder');
        check(repos().length<8,'Register up to eight folders');
        check(!repos().some((x)=>x.path.toLowerCase()===dir.toLowerCase()),'Folder already registered');
        const id=randomUUID();
        run('INSERT INTO advisor_repos VALUES(?,?,?,NULL)',id,clean(b.name||path.basename(dir),80),dir);
        return {id};
      }
      if (method==='DELETE') {
        check(b.id!=='deskwork','Deskwork is always registered');
        return transaction(()=>{
          run("UPDATE horizon_goals SET linked_repo='' WHERE linked_repo=?",b.id);
          return {removed:run('DELETE FROM advisor_repos WHERE id=?',b.id).changes};
        });
      }
    }
    throw Error('Invalid advisor endpoint');
  }
  return {request,ask};
}
