import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const categories = ['Repositories','UI-UX','Databases','Creative','Other'];
const worker = fileURLToPath(new URL('./reel.py',import.meta.url));
const real = fs.realpathSync.native;

function collect(root) {
  const sources = new Set();
  for (const item of fs.readdirSync(root,{withFileTypes:true})) {
    if (!item.isFile()) continue;
    const input = path.join(root,item.name);
    if (real(input)!==input) continue;
    if (/\.(mp4|mov|m4v)$/i.test(item.name)) sources.add(input);
    if (!/\.(md|txt|url|csv)$/i.test(item.name) || fs.statSync(input).size>4000000) continue;
    const text = fs.readFileSync(input,'utf8');
    for (const match of text.matchAll(/https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[\w.]+\/)?reels?\/([\w-]+)/gi)) {
      sources.add('https://www.instagram.com/reel/'+match[1]+'/');
    }
  }
  return sources;
}
function research(source,lookup) {
  return new Promise((resolve,reject)=>{
    const proc = spawn('py',['-3','-B',worker],{windowsHide:true,timeout:720000});
    let result='',errors='';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data',chunk=>result+=chunk);
    proc.stderr.on('data',chunk=>errors=(errors+chunk).slice(-300));
    proc.on('error',reject);
    proc.stdin.on('error',reject);
    proc.on('close',()=>{
      try {
        if (!result) throw Error(errors||'Worker timed out');
        const item=JSON.parse(result);
        if (item.error) throw Error(item.error);
        if (!categories.includes(item.category)||!item.brief) throw Error('Incomplete analysis');
        resolve(item);
      } catch(error) {reject(error)}
    });
    proc.stdin.end(JSON.stringify({source,lookup}));
  });
}
function directory(root,category,create=false) {
  const dir=path.join(root,category);
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir);
  if (fs.existsSync(dir) && (fs.lstatSync(dir).isSymbolicLink() || real(dir)!==dir || !fs.statSync(dir).isDirectory())) throw Error('Unsafe category folder: '+category);
  return dir;
}
function publish(dir,name,body) {
  const file=path.join(dir,name);
  const tmp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,body,{flag:'wx'});
  try {fs.linkSync(tmp,file)} finally {fs.unlinkSync(tmp)}
  return file;
}
export async function processReels(w,update,validate,stopped,record) {
  const sources=collect(w.root);
  if(!sources.size) throw Error('Add an Instagram reel link in a .txt, .md, .csv or .url file, or a local MP4.');
  const log=[];
  let failures=0;
  for(const source of sources) {
    if(stopped())break;
    validate();
    const label=source.startsWith('https:')?source:path.basename(source);
    try {
      const key=reelKey(source);
      const name=reportName(key);
      const saved=categories.map(c=>path.join(directory(w.root,c),name)).find(p=>fs.existsSync(p));
      if(saved){log.push('Already filed · '+saved);continue}
      update('Researching '+label+'\n'+log.join('\n'));
      record('reel.research',{source,lookup:w.lookup===true},'Started local analysis');
      const item=await research(source,w.lookup===true);
      if(stopped())break;
      validate();
      const dir=directory(w.root,item.category,true);
      const body=['# '+item.title,'Source: '+label,item.brief,'## Speech transcript',item.speech||'No speech detected.'].join('\n\n');
      const dest=publish(dir,name,body);
      record('report.create',{destination:dest},'Report saved');
      log.push('Saved · '+dest+'\n'+body);
    } catch(e){record('reel.process',{source},e.message);failures++;log.push('Could not process '+label+' · '+e.message)}
  }
  if(stopped()){
    update(['Task stopped.',...log].join('\n\n'),'Stopped');
    return;
  }
  update(log.join('\n\n'),failures===sources.size?'Failed':failures?'Partial':'Completed');
}

export function unprocessedReels(root){
  return [...collect(root)].map(source=>reelKey(source)).filter(key=>
    !categories.some(category=>fs.existsSync(path.join(directory(root,category),reportName(key)))));
}
function reelKey(source){
  return source.startsWith('https:')?source:source+fs.statSync(source).mtimeMs;
}
function reportName(key){
  return 'Reel-'+createHash('sha256').update(key).digest('hex').slice(0,16)+'.md';
}

