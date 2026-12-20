import {windowsWorker} from './windowsSandbox.mjs';
import {spawn,spawnSync} from 'node:child_process';
import path from 'node:path';

export const deadline=60000;
const limit=64*1024;

// Only reviewed bytes cross into the sandbox. No project, home, output directory,
// client data, credentials, shell or host process tree is mounted there.
export function runIsolated({script,source,args}){
  const windows=process.platform==='win32';
  if(!windows && process.platform!=='linux')throw Error('Worker sandbox requires Linux or WSL 2.');
  if(windows){
    const wsl=path.join(process.env.SystemRoot,'System32','wsl.exe');
    const probe=spawnSync(wsl,['--exec','/usr/bin/test','-x','/usr/bin/bwrap'],
      {timeout:3000,windowsHide:true,shell:false,stdio:'ignore'});
    if(probe.status!==0)return windowsWorker({script,source,args},deadline);
  }
  const sandbox=windows?'wsl-bubblewrap':'linux-bubblewrap';
  const python=script.endsWith('.py');
  const runtime=python?'/usr/bin/python3':windows?'/usr/bin/node':process.execPath;
  const binary=python?'/usr/bin/python3':'/usr/bin/node';
  const entry='/'+script;
  const command=[
    ...(windows?['/usr/bin/timeout','--signal=KILL',String(deadline/1000)]:[]),
    '/usr/bin/prlimit',python?'--as=402653184':'--as=1073741824','--nproc=128','--core=0','--nofile=128','--fsize=1048576','--cpu=55','--',
    '/usr/bin/unshare','--user','--map-root-user','--net','--',
    '/usr/bin/bwrap','--unshare-user','--unshare-pid','--disable-userns',
    '--die-with-parent','--new-session','--unshare-ipc','--unshare-uts','--cap-drop','ALL',
    '--clearenv','--setenv','LANG','C.UTF-8',
    '--ro-bind','/usr/lib','/usr/lib','--symlink','usr/lib','lib',
    '--ro-bind-try','/usr/lib64','/usr/lib64','--symlink','usr/lib64','lib64',
    ...(python?[]:['--ro-bind-try','/usr/share/nodejs','/usr/share/nodejs']),
    '--ro-bind',runtime,binary,'--dev-bind','/dev/null','/dev/null',
    '--ro-bind','/dev/urandom','/dev/urandom',
    '--dir','/clients','--dir','/workers/custom','--ro-bind-data','0',entry,
    '--remount-ro','/','--',binary,
    ...(python?['-I','-B','-S']:['--jitless','--max-old-space-size=128']),entry,...args
  ];
  // WSL --exec bypasses the login shell. The in-guest timeout also survives
  // a disconnected Windows client. Missing tools must fail closed.
  const exe=windows?path.join(process.env.SystemRoot,'System32','wsl.exe'):command.shift();
  const argv=windows?['--cd','/','--exec',...command]:command;
  const env=windows?{SystemRoot:process.env.SystemRoot,USERPROFILE:process.env.USERPROFILE}:{};
  return new Promise(resolve=>{
    const child=spawn(exe,argv,{env,detached:!windows,windowsHide:true,shell:false,stdio:'pipe',cwd:path.parse(process.cwd()).root});
    let failure='',size=0;
    const buffers={stdout:[],stderr:[]};
    function stop(reason){
      if(failure)return;
      failure=reason;
      if(!windows && child.pid){
        try{process.kill(-child.pid,'SIGKILL')}catch{child.kill('SIGKILL')}
      }else child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
    }
    const timer=setTimeout(()=>stop('Worker timed out'),deadline);
    for(const channel of Object.keys(buffers)){
      child[channel].on('data',chunk=>{
        if(failure)return;
        buffers[channel].push(chunk.subarray(0,limit-size));
        size+=chunk.length;
        if(size>limit)stop('Worker output limit exceeded');
      });
    }
    child.on('error',error=>{failure=error.message});
    child.stdin.on('error',error=>stop(error.message));
    child.stdin.end(source);
    child.once('close',(code,signal)=>{
      clearTimeout(timer);
      resolve({sandbox,code,signal,stdout:Buffer.concat(buffers.stdout).toString(),
        stderr:Buffer.concat(buffers.stderr).toString(),error:failure||(code===0?'':'Sandbox or worker failed')});
    });
  });
}

// Pass immutable bytes through the existing read-only entry channel on both
// platforms. No profile data on the command line or writable directory mount.
export async function renderIsolated(request,profile){
  const encoded=Buffer.from(request.source).toString('base64');
  const input=profile===null?'None':"b64decode('"+Buffer.from(profile).toString('base64')+"')";
  const source=[
    'from base64 import b64decode',
    'worker = {"__name__": "deskwork_bundle", "__file__": __file__}',
    "exec(compile(b64decode('"+encoded+"'), __file__, 'exec'), worker)",
    "raise SystemExit(worker['main'](bundle=True, profile_bytes="+input+"))"
  ].join('\n');
  return runIsolated({...request,source});
}
