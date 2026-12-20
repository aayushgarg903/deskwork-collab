import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {runIsolated,renderIsolated,deadline} from './sandbox.mjs';

const site='workers/custom/site_builder.py';
const pitch='workers/custom/pitch_generator.py';
const renders=script=>script===site||script===pitch;
const outputName=script=>script===site?'site':script===pitch?'pitch.md':'result.txt';
const maps='workers/custom/gmaps_scraper.py';
const digest=text=>createHash('sha256').update(text).digest('hex');
const reserved=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});

function validateScript(script){
  if(typeof script!=='string'||!/^workers\/custom\/[a-z][a-z0-9_-]{0,62}\.(?:py|js)$/.test(script)
    ||reserved.test(path.basename(script)))throw Error('Invalid worker path. Use workers/custom/name.py or .js');
}
function validateOutput(output){
  if(typeof output!=='string'||!/^clients\/[a-z0-9][a-z0-9_-]{0,62}$/.test(output)
    ||reserved.test(path.basename(output)))throw Error('Invalid output. Use clients/<slug>.');
}
function validateArgs(script,args,output){
  if(!Array.isArray(args)||args.some(a=>typeof a!=='string'))throw Error('Invalid worker arguments.');
  if(renders(script)){
    const target=output+'/'+outputName(script);
    const input=args.includes('--sample')?['--sample']:['--profile',output+'/profile.json'];
    const out=['--out',target];
    if(![[...input,...out],[...out,...input]].some(list=>JSON.stringify(list)===JSON.stringify(args)))
      throw Error('Expected --sample or this client’s --profile and the exact --out path.');
  }else if(script===maps){
    if(args.length!==3||args[1]!==output||args[2]!=='--dry-run'||
      !/^https:\/\/(?:www\.)?google\.com\/maps\/place\/[A-Za-z0-9+_%-]{1,160}$/.test(args[0]))
      throw Error('Expected a Maps place URL, matching client folder and --dry-run.');
  }else{
    const values=args.at(-1)==='--dry-run'?args.slice(0,-1):args;
    if(values.length && !(values.length===2 && values[0]==='--label' && /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,79}$/.test(values[1])))
      throw Error('Invalid worker arguments. Use optional --label value and --dry-run.');
  }
}

// Walk each component separately. Never recursively create through an alias.
function directory(root,relative,create=false){
  let current=root;
  for(const part of relative.split('/')){
    current=path.join(current,part);
    if(!stat(current)&&create)fs.mkdirSync(current,{mode:0o700});
    const info=stat(current);
    if(!info?.isDirectory()||info.isSymbolicLink()||fs.realpathSync.native(current)!==current)
      throw Error('Unsafe or missing worker/output directory.');
  }
  return current;
}
function fresh(file){
  if(stat(file))throw Error('Destination already exists. Overwrite refused.');
}
function writeNew(root,folder,name,contents){
  const parent=directory(root,folder,true);
  const fd=process.platform==='linux'?fs.openSync(parent,fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW):null;
  try{
    const base=fd===null?parent:'/proc/self/fd/'+fd;
    if(fs.realpathSync.native(base)!==parent)throw Error('Directory changed.');
    fs.writeFileSync(path.join(base,name),contents,{flag:'wx',mode:0o600});
  }finally{if(fd!==null)fs.closeSync(fd)}
}
function readSafe(file,limit){
  const info=stat(file);
  if(!info?.isFile()||info.nlink!==1||info.size>limit||fs.realpathSync.native(file)!==file)
    throw Error('Unsafe or missing worker file.');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const current=fs.fstatSync(fd);
    if(current.ino!==info.ino||current.dev!==info.dev)throw Error('Worker file changed.');
    return fs.readFileSync(fd);
  }finally{fs.closeSync(fd)}
}

function readSource(file,limit=65536){
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readSafe(file,limit));
}
function profileFor(root,p){
  if(!p.args.includes('--profile'))return null;
  return readSource(path.join(directory(root,p.output),'profile.json'),2*1024*1024);
}
function publish(root,p,result){
  const files=JSON.parse(result.stdout);
  const names=p.script===site?['styles.css','script.js','index.html']:['pitch.md'];
  if(!files||Object.keys(files).length!==names.length||names.some(n=>typeof files[n]!=='string'||!files[n].trim()))
    throw Error('Unexpected build artifacts.');
  const folder=p.script===site?p.output+'/site':p.output;
  if(p.script===site){
    directory(root,p.output,true);
    fs.mkdirSync(p.destination,{mode:0o700});
  }
  // The broker supplies all names, and publishes the HTML entry point last.
  for(const name of names)writeNew(root,folder,name,files[name]);
  result.stdout=JSON.stringify({status:'completed',files:names});
  if(p.script===site)result.preview='/preview/'+p.output.slice('clients/'.length)+'/';
}

const types=new Map(Object.entries({
  html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml'
}));
function preview(root,url){
  const [, ,slug,...parts]=url.split('?')[0].split('/');
  if(!slug||!parts.length)throw Error('Missing preview');
  validateOutput('clients/'+slug);
  const name=parts.pop()||'index.html';
  const type=types.get(path.extname(name).slice(1).toLowerCase());
  if(!type||[...parts,name].some(part=>!(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/).test(part)||reserved.test(part)))
    throw Error('Invalid preview path');
  const parent=directory(root,['clients',slug,'site',...parts].join('/'));
  return {type,slug,body:readSafe(path.join(parent,name),16*1024*1024)};
}

export function createWorkers(db,{workspace,storeTrace,readTrace,generate}){
  const root=fs.realpathSync.native(workspace);
  db.exec(`
    CREATE TABLE IF NOT EXISTS worker_approvals(
      id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('create_worker','run_worker')),
      payload TEXT NOT NULL, created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','rejected','completed','failed'))
    );
    CREATE TRIGGER IF NOT EXISTS freeze_worker BEFORE UPDATE ON worker_approvals
    WHEN OLD.payload!=NEW.payload OR OLD.type!=NEW.type OR OLD.id!=NEW.id OR OLD.created_at!=NEW.created_at
      OR NOT ((OLD.status='pending' AND NEW.status IN ('running','rejected'))
        OR (OLD.status='running' AND NEW.status IN ('completed','failed')))
    BEGIN SELECT RAISE(ABORT,'Immutable worker approval'); END;
  `);
  const enabled=db.prepare("SELECT name FROM agents WHERE id=? AND status='enabled'");
  function checkAgent(id,create,script){
    if(typeof id!=='string'||(id==='agent_builder'&&(create||!renders(script)))||!enabled.get(id))throw Error('Choose an enabled specialist.');
    if(create&&!enabled.get('agent_builder'))throw Error('Builder Agent is disabled.');
  }
  function validate(type,p){
    const create=type==='create_worker';
    checkAgent(p.agent_id,create,p.script);
    validateScript(p.script);
    const file=path.join(directory(root,'workers/custom'),path.basename(p.script));
    if(file!==p.target)throw Error('Worker target changed.');
    if(create){
      if(p.script===maps||renders(p.script))throw Error('Bundled worker path is reserved.');
      fresh(file);
      return;
    }
    validateOutput(p.output);
    validateArgs(p.script,p.args,p.output);
    if(readSource(file)!==p.source)throw Error('Worker contents changed. Request new approval.');
    if(!renders(p.script)&&p.script!==maps&&!db.prepare(`SELECT 1 FROM worker_approvals WHERE type='create_worker'
        AND status='completed' AND json_extract(payload,'$.agent_id')=?
        AND json_extract(payload,'$.script')=? AND json_extract(payload,'$.sha256')=?`).get(p.agent_id,p.script,p.sha256))
      throw Error('Only approved worker files belonging to this specialist can run.');
    if(stat(path.join(root,'clients'))){
      directory(root,'clients');
      if(stat(path.join(root,p.output)))directory(root,p.output);
    }
    if(renders(p.script)){
      if(!p.destination)throw Error('Missing build destination.');
      const profile=profileFor(root,p);
      if((profile===null?null:digest(profile))!==p.profile_sha256)throw Error('Client profile changed. Request new approval.');
    }
    if(p.destination){
      if(p.destination!==path.join(root,p.output,outputName(p.script)))throw Error('Output location changed.');
      fresh(p.destination);
    }
  }
  function card(row){
    const p=JSON.parse(row.payload);
    return {type:row.type,id:row.id,status:row.status,
      workflow:(row.type==='create_worker'?'Create worker · ':'Run worker · ')+p.name,
      destination:p.target,preview:JSON.stringify({...p,source:undefined},null,2)+'\n\nFull script\n'+p.source};
  }
  const pending=()=>db.prepare("SELECT * FROM worker_approvals WHERE status='pending' ORDER BY created_at DESC").all().map(card);
  function history(){
    return db.prepare(`SELECT id,created_at,status,type||' · '||json_extract(payload,'$.script') AS name
      FROM worker_approvals ORDER BY created_at DESC LIMIT 20`).all();
  }
  async function propose(type,body){
    const {script,agent_id}=body,create=type==='create_worker';
    const keys=create?['agent_id','script','source','goal']:['agent_id','script','args','output'];
    if(Object.keys(body).some(k=>!keys.includes(k)))throw Error('Unexpected worker field.');
    validateScript(script);
    checkAgent(agent_id,create,script);
    const p={agent_id,name:enabled.get(agent_id).name,script,target:path.join(root,script)};
    if(create){
      validate(type,p);
      if(body.goal!==undefined && (body.source!==undefined||typeof body.goal!=='string'||!body.goal.trim()||body.goal.length>800))
        throw Error('Supply one short goal or an exact source draft.');
      p.source=body.goal?await generate(script,body.goal):body.source;
    }else{
      p.args=body.args;
      p.output=body.output;
      validateOutput(p.output);
      validateArgs(script,p.args,p.output);
      directory(root,'workers/custom');
      p.source=readSource(p.target);
      p.destination=p.args.includes('--dry-run')?null:path.join(root,p.output,outputName(p.script));
      if(renders(script)){
        const profile=profileFor(root,p);
        p.profile_sha256=profile===null?null:digest(profile);
        p.files=script===site?['index.html','styles.css','script.js']:['pitch.md'];
      }
      p.timeout_ms=deadline;
      p.network=false;
    }
    if(typeof p.source!=='string'||!p.source.trim()||!p.source.isWellFormed()||
       /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/u.test(p.source)||Buffer.byteLength(p.source)>65536)
      throw Error('Invalid source. Use up to 64 KiB of plain UTF-8 code.');
    p.sha256=digest(p.source);
    validate(type,p);
    const id=randomUUID(),time=Date.now(),payload=JSON.stringify(p);
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('INSERT INTO worker_approvals(id,type,payload,created_at) VALUES(?,?,?,?)').run(id,type,payload,time);
      storeTrace({id,trigger:{type:'worker_request',timestamp:time},
        boss_decision:{intent:type,agent_id:create?'agent_builder':agent_id,specialist:agent_id,script,sha256:p.sha256},
        tool_calls:[],permission_check:'paused_for_approval',result:{status:'Awaiting approval'}});
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    return {trace_id:id,pending_approval:card({id,type,payload,status:'pending'})};
  }
  function finish(trace,status,output){
    trace.result={status,duration_ms:Date.now()-trace.trigger.timestamp,summary:output.error||status};
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('UPDATE worker_approvals SET status=? WHERE id=?').run(status,trace.id);
      storeTrace(trace);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  for(const row of db.prepare("SELECT id FROM worker_approvals WHERE status='running'").all()){
    finish(readTrace(row.id),'failed',{error:'Interrupted. Inspect output before requesting another run.'});
  }
  async function decide({id,type},approve){
    const row=db.prepare("SELECT * FROM worker_approvals WHERE id=? AND type=? AND status='pending'").get(id,type);
    if(!row)throw Error('Unknown or already resolved worker request.');
    const p=JSON.parse(row.payload),trace=readTrace(id);
    if(!approve){
      trace.permission_check='rejected_by_user';
      finish(trace,'rejected',{});
      return {id,status:'rejected'};
    }
    validate(type,p);
    // Claim durably before any side effect. Never retry interrupted actions.
    if(!db.prepare("UPDATE worker_approvals SET status='running' WHERE id=? AND status='pending'").run(id).changes)
      throw Error('Already resolved.');
    trace.permission_check='approved_by_user';
    trace.result={status:'running'};
    const call={tool:type,arguments:{script:p.script,args:p.args,destination:p.destination,sha256:p.sha256}};
    trace.tool_calls.push(call);
    storeTrace(trace);
    try{
      if(type==='create_worker'){
        writeNew(root,'workers/custom',path.basename(p.script),p.source);
        call.output={created:p.target};
      }else{
        if(renders(p.script)){
          const profile=profileFor(root,p);
          if(profile!==null&&digest(profile)!==p.profile_sha256)throw Error('Client profile changed.');
          call.output=await renderIsolated(p,profile);
        }else call.output=await runIsolated(p);
        call.sandbox=call.output.sandbox;
        if(!call.output.error&&p.destination){
          validate(type,p);
          if(renders(p.script))publish(root,p,call.output);
          else writeNew(root,p.output,'result.txt',call.output.stdout);
        }
      }
    }catch(error){call.output={...call.output,error:error.message}}
    const status=call.output.error?'failed':'completed';
    finish(trace,status,call.output);
    return {id,status,error:call.output.error,preview:call.output.preview};
  }
  return {pending,history,propose,decide,preview:url=>preview(root,url)};
}
