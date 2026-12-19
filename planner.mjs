import {classify} from './engine.mjs';
const defaultTitles = {inventory:'File inventory', words:'Word counts', lines:'Line counts', reels:'Video research'};
function explicitFolder(message){
  const quoted=message.match(/["“]([a-z]:\\[^"”\r\n]+)["”]/i);
  if(quoted)return quoted[1];
  const match=message.match(/[a-z]:\\[^\r\n"<>|?*]+/i);
  return match?.[0].split(/\s+(?:daily|every|at \d|and then|on demand|with public)\b/i)[0].trim().replace(/[.,;]$/,'');
}
function schedule(message,base){
  let freq=base?.freq||'manual',at=base?.at||'09:00';
  if(/\b(manual(?:ly)?|on demand|no schedule|stop scheduling)\b/i.test(message))return {freq:'manual',at};
  const time=message.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)||message.match(/\b(\d{1,2}):(\d\d)\b/);
  if(time){
    let hour=Number(time[1]);
    if(hour>23||Number(time[2]||0)>59||(time[3]&&(hour<1||hour>12)))throw Error('Enter a valid time, such as 08:30 or 8 pm.');
    if(time[3])hour=hour%12+(time[3].toLowerCase()==='pm'?12:0);
    at=String(hour).padStart(2,'0')+':'+(time[2]||'00');
  }
  if(/\b(daily|every day|each day|every morning|every evening|every night)\b/i.test(message)){
    freq='daily';
    if(!time && /evening|night/i.test(message))at='19:00';
  }
  return {freq,at};
}


function unsupported(reason) {
  return {supported:false, action:'unsupported', reason, draft:null};
}

export async function draftWorkflow(body, saved) {
  const message = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!message || message.length > 1600) throw Error('Enter a request of up to 1,600 characters.');
  if (/\b(weekly|monthly|hourly|weekdays|every (?:\d+|hour|minute|week)|whenever|as soon as|when I add)\b/i.test(message))
    return unsupported('Choose daily or on demand. Other triggers are unavailable.');
  if (/\b(delete|upload|publish|email|send|rename|move files|post(?:ing)?|tweet|share on)\b/i.test(message))
    return unsupported('That action is unavailable. Choose reel research, file listing or text counts.');

  const form = body.form || {};
  const history = body.reference==='new' ? [] : saved;
  const chosen = history.find(f=>f.id===body.reference);
  const named = history.find(f=>message.toLowerCase().includes(f.name.toLowerCase()));
  const base = body.refining ? form : (chosen || named);
  const repeat = /\b(same|again|previous|repeat|last workflow|this process|do this|like before)\b/i.test(message);
  const video = /\b(videos?|reels?|mp4|clips?)\b/i.test(message);
  const latest = history.find(f=>!video || f.action==='reels');
  const prediction = await classify(message,history.slice(0,25).map(f=>[f.name,f.action]),base?.action);
  const memory = base || ((repeat || prediction==='reuse') ? latest : null);
  let action = prediction;
  if(video && (repeat || /analy[sz]e|research|summari[sz]e/i.test(message))) action='reels';
  else if(/\b(how many|count|number of|total)\b.*\bwords?\b|\bword count\b/i.test(message)) action='words';
  else if(/\b(how many|count|number of|total)\b.*\blines?\b|\bline count\b/i.test(message)) action='lines';
  else if(/\b(list|inventory)\b.*\bfiles?\b/i.test(message)) action='inventory';
  else if(action==='reuse'||(repeat&&action==='unsupported')) action=memory?.action;
  if(memory && /\b(daily|every day|on demand|manual|schedule|at \d)\b/i.test(message) &&
     !/\b(count|words|lines|list|files|inventory|video|videos|reel|reels)\b/i.test(message)) action=memory.action;
  if(!Object.hasOwn(defaultTitles,action))return unsupported('Choose a previous workflow or describe a supported task.');
  const draft = {
    name:(form.name || (memory?.action===action ? memory.name+' (copy)' : defaultTitles[action])).slice(0,80),
    root:explicitFolder(message)||form.root||memory?.root||'',
    action, lookup:action==='reels' && form.lookup===true,
    report:action!=='reels' && form.report===true,
    ...schedule(message,form)
  };
  return {supported:true,action,draft,basedOn:memory?.name||null};
}
