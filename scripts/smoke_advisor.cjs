const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'advisor-smoke-'));
const port = process.env.ADVISOR_SMOKE_PORT || '4499';
const url = 'http://127.0.0.1:' + port;
const child = require('node:child_process').fork('./server.mjs', [], {
  env: { ...process.env, DESKWORK_DATA: root, DESKWORK_WORKSPACE: root,
    DESKWORK_PORT: port, DESKWORK_EXTERNAL_OLLAMA: '1' },
});
(async () => {
  await Promise.race([once(child,'message'), once(child,'exit').then(()=>{throw Error('Startup failed')})]);
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    const p = await browser.newPage({ reducedMotion:'reduce', viewport:{width:1320,height:920} });
    await p.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:url});
    p.setDefaultTimeout(18000);
    const errors=[];
    p.on('pageerror',(e)=>{errors.push(e.message);console.log(e.stack)});
    p.on('console',(m)=>{if(m.type()==='error'){errors.push(m.text());console.log(m.text())}});
    p.on('response',async(r)=>{if(r.status()>=400) console.log(r.url(),(await r.text()).slice(0,200))});
    const get=async(k)=>(await p.request.get(url+'/api/'+k)).json();
    const click=async(s)=>p.locator(s).first().click();
    const route=async(name)=>click('#rail a[href="#/'+name+'"]');
    const checkSize=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await p.goto(url);
    await p.locator('#advisorNext .ad-rec').waitFor();
    await route('goals');
    for(const [horizon,title] of [['30 days','Reach 3 cafés'],['1 year','Release my SaaS']]){
      await click('#horizons button:text-is("+ '+horizon+'")');
      await p.fill('.ad-editor [name=title]',title);
      await p.selectOption('.ad-editor [name=linked_repo]','deskwork');
      await click('.ad-editor button:text-is("Save goal")');
      await p.getByText(title,{exact:true}).first().waitFor();
    }
    assert.equal((await get('advisor/goals')).length,2);
    await click('#advisorHub button:text-is("Audit my repos & clients")');
    await p.locator('.ad-results .ad-rec').first().waitFor();
    const evidence=await get('advisor/evidence');
    assert.ok((await p.locator('.ad-results').innerText()).includes(evidence.repos[0].path));
    await click('#jerry');
    const ask=async(text)=>{
      await p.fill('#question',text);
      await click('#sendQuestion');
    };
    await ask('Look at my work and tell me what I should do next');
    const first=p.locator('dialog[open] .ad-rec').first();
    await first.waitFor();
    const key=await first.getAttribute('data-key');
    await first.getByText('Copy prompt',{exact:true}).click();
    await first.getByText('Copied',{exact:true}).waitFor();
    assert.match(await p.evaluate(()=>navigator.clipboard.readText()),/read-only/);
    await first.getByText('+ Top 3',{exact:true}).click();
    await first.getByText('Priority 1',{exact:true}).waitFor();
    await first.getByText('Dismiss',{exact:true}).click();
    await p.waitForFunction((k)=>![...document.querySelectorAll('dialog .ad-rec')].some((x)=>x.dataset.key===k),key);
    await ask('My 30-day goal is 3 paying café clients; my 1-year goal is ₹50k/mo SaaS');
    await p.getByText('Save Goals',{exact:true}).waitFor();
    assert.equal((await get('advisor/goals')).length,2);
    await click('dialog button:text-is("Save Goals")');
    await p.getByText('Goals saved',{exact:true}).waitFor();
    await p.reload();
    await p.locator('.ad-goal').first().waitFor();
    assert.equal((await get('advisor/goals')).length,4);
    assert.ok(!(await get('advisor/next')).recommendations.some((r)=>r.key===key));
    assert.equal((await get('personal/summary')).workSummary.top3.length,1);
    await checkSize();
    await route('settings');
    await click('a[href="#/settings#repos"]');
    await p.locator('#advisorRepos b').first().waitFor();
    await click('a[href="#/settings#look"]');
    await click('[data-os=theme][data-arg="Obsidian Emerald"]');
    await click('[data-save=look] button');
    await route('goals');
    await p.locator('.ad-goal').first().waitFor();
    await p.setViewportSize({width:390,height:844});
    await checkSize();
    await route('overview');
    await p.locator('#advisorNext .ad-rec').waitFor();
    await checkSize();
    assert.deepEqual(errors,[]);
    console.log('PASS advisor: goals, chat, copy, Top 3, dismissal, refresh, registry, two themes');
  } finally { await browser.close(); }
})().finally(async()=>{
  if(child.exitCode===null){const end=once(child,'exit');child.kill();await end;}
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
});
