import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';

const sandbox='windows-restricted-process';
const helper=fileURLToPath(new URL('./windowsWorker.cs',import.meta.url));
const systemRoot=process.env.SystemRoot||'C:\\Windows';
const compiler=path.join(systemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');

async function localPython(){
  const base=path.join(process.env.LOCALAPPDATA,'Programs','Python');
  const dirs=(await fs.readdir(base)).filter(name=>/^Python3\d+$/.test(name))
    .sort((a,b)=>Number(b.slice(6))-Number(a.slice(6)));
  for(const dir of dirs){
    const candidate=path.join(base,dir);
    if(await fs.stat(path.join(candidate,'python.exe')).then(result=>result.isFile(),()=>false))return candidate;
  }
  throw Error('A standard Windows Python installation is required for isolated Python workers.');
}
function execute(file,args,cwd,timeout){
  return new Promise(resolve=>{
    const proc=spawn(file,args,{cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],
      env:{SystemRoot:systemRoot,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:process.env.APPDATA,TEMP:cwd,TMP:cwd}});
    let failure='',size=0;
    const output={stdout:[],stderr:[]};
    function stop(message){
      if(failure)return;
      failure=message;
      proc.kill();
    }
    const timer=setTimeout(()=>stop('Worker timed out'),timeout);
    proc.on('error',error=>stop(error.message));
    proc.stdin.on('error',()=>{});
    proc.stdin.end();
    for(const name of Object.keys(output))proc[name].on('data',chunk=>{
      if(failure)return;
      output[name].push(chunk.subarray(0,Math.max(0,65536-size)));
      size+=chunk.length;
      if(size>65536)stop('Worker output limit exceeded');
    });
    proc.once('close',(code,signal)=>{
      clearTimeout(timer);
      resolve({sandbox,code,signal,stdout:Buffer.concat(output.stdout).toString(),
        stderr:Buffer.concat(output.stderr).toString(),error:failure||(code===0?'':'Windows sandbox or worker failed')});
    });
  });
}

export async function windowsWorker({script,source,args},timeout){
  let staging;
  try{
    staging=await fs.mkdtemp(path.join(os.tmpdir(),'deskwork-worker-'));
    const launch=path.join(staging,'worker-host.exe');
    const compiled=await execute(compiler,['/nologo','/out:'+launch,helper],staging,15000);
    if(compiled.error)throw Error(compiled.stderr||compiled.stdout||compiled.error);
    const isPython=script.endsWith('.py');
    const runtime=isPython?'python.exe':'node.exe';
    if(isPython){
      const python=await localPython();
      for(const file of (await fs.readdir(python)).filter(name=>/\.dll$|^python\.exe$/i.test(name)))
        await fs.copyFile(path.join(python,file),path.join(staging,file));
      for(const directory of ['Lib','DLLs'])await fs.cp(path.join(python,directory),path.join(staging,directory),{
        recursive:true,filter:async sourcePath=>!['site-packages','__pycache__'].includes(path.basename(sourcePath)) && !(await fs.lstat(sourcePath)).isSymbolicLink()
      });
    }else await fs.copyFile(process.execPath,path.join(staging,runtime));
    const entry=path.basename(script);
    await fs.writeFile(path.join(staging,entry),source,{flag:'wx'});
    const result=await execute(launch,[staging,runtime,...(isPython?['-I','-B','-S']:['--jitless','--no-expose-wasm','--preserve-symlinks-main','--max-old-space-size=128','--permission','--allow-fs-read='+staging]),entry,...args],staging,timeout);
    // A killed host loses its finally block. Windows closes the job and kills the
    // worker before this exact, per-run container profile is removed.
    if(result.signal)await execute(launch,[staging,'--cleanup'],staging,5000);
    return result;
  }catch(error){
    return {sandbox,code:null,signal:null,stdout:'',stderr:'',error:error.message};
  }finally{
    if(staging)await fs.rm(staging,{recursive:true,force:true,maxRetries:5,retryDelay:100}).catch(()=>{});
  }
}
