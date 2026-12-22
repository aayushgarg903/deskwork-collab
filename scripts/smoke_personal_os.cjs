const { chromium } = require('playwright');
const fs = require('fs'),
  path = require('path'),
  assert = require('assert');
const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'os-smoke-')),
  port = Number(process.env.DESKWORK_SMOKE_PORT || 4497),
  url = 'http://127.0.0.1:' + port;
const client = path.join(root, 'clients', 'demo');
fs.mkdirSync(path.join(client, 'site'), { recursive: true });
fs.writeFileSync(path.join(client, 'profile.json'), '{}');
fs.writeFileSync(path.join(client, 'pitch.md'), 'Local sample pitch');
fs.writeFileSync(
  path.join(client, 'site', 'index.html'),
  '<title>Offline</title>Sample',
);
const child = require('child_process').fork('./server.mjs', [], {
  env: {
    ...process.env,
    DESKWORK_DATA: root,
    DESKWORK_WORKSPACE: root,
    DESKWORK_PORT: String(port),
    DESKWORK_EXTERNAL_OLLAMA: '1',
  },
});
(async () => {
  await Promise.race([
    require('events').once(child, 'message'),
    require('events')
      .once(child, 'exit')
      .then(() => {
        throw Error('Test server exited');
      }),
  ]);
  const b = await chromium.launch({ channel: 'msedge' });
  try {
    const p = await b.newPage({
      viewport: { width: 1440, height: 940 },
      reducedMotion: 'reduce',
    });
    p.setDefaultTimeout(3100);
    const errors = [];
    p.on('pageerror', (e) => {
      console.log(e.stack.slice(0, 300));
      errors.push(e.message);
    });
    p.on('console', (m) => {
      if (m.type() === 'error') {
        console.log(m.text());
        errors.push(m.text());
      }
    });
    p.on('dialog', (m) => {
      console.log('DIALOG', m.message());
      m.accept();
    });
    p.on('response', async (r) => {
      if (r.status() >= 400)
        console.log(r.status(), r.url(), (await r.text()).slice(0, 130));
    });
    const wait = async (ms = 150) => p.waitForTimeout(ms),
      loc = (s) => p.locator(s).first(),
      click = async (s) => {
        await loc(s).click();
        await wait();
      },
      act = (a, x) =>
        click(
          '[data-os="' + a + '"]' + (x == null ? '' : '[data-arg="' + x + '"]'),
        ),
      tab = async (a) => {
        await click('#rail a[href="#/' + a + '"]');
        assert.equal(new URL(p.url()).hash, '#/' + a);
      },
      fill = (s, x) => loc(s).fill(x),
      save = () => click('#drawer form button.primary');
    const get = async (endpoint) =>
      (await p.request.get(url + '/api/' + endpoint)).json();
    await p.goto(url);
    await wait(500);
    const close = async () => {
      await p.keyboard.press('Escape');
      await wait(60);
    };
    const drag = async (s, x, y, dx, dy) => {
      let l = loc(s);
      await l.scrollIntoViewIfNeeded();
      let box = await l.boundingBox();
      let a = box.x + x * box.width,
        c = box.y + y * box.height;
      await p.mouse.move(a, c);
      await p.mouse.down();
      await p.mouse.move(a + dx, c + dy, { steps: 6 });
      await p.mouse.up();
      await wait(300);
    };
    await act('menu');
    await act('menu');
    for (const name of [
      'calendar',
      'life',
      'goals',
      'sprints',
      'clients',
      'workflows',
      'history',
      'team',
      'settings',
      'overview',
    ]) {
      await tab(name);
      console.log(name, (await p.locator('body').innerText()).slice(70, 115));
    }
    for (const name of [
      'calendar',
      'life',
      'goals',
      'sprints',
      'workflows',
      'team',
      'overview',
    ])
      await click('#top a[href="#/' + name + '"]');
    await tab('clients');
    await act('pitch', 'demo');
    assert.match(await loc('#drawer').innerText(), /Local sample pitch/);
    await close();
    const nextPage = p.waitForEvent('popup');
    await click('#os a[href="/preview/demo/"]');
    const preview = await nextPage;
    await preview.waitForLoadState();
    assert.equal(await preview.title(), 'Offline');
    await preview.close();
    await tab('sprints');
    await act('challenge');
    await click('.sprintGrid button');
    assert.equal((await get('sprints'))[0].completed_days, 1);
    await tab('settings');
    await fill('#os input[name=name]', 'Sample user');
    await click('[data-save=profile] button');
    assert.equal((await get('personal/profile')).name, 'Sample user');
    await click('a[href="#/settings#ai"]');
    await click('#settingsView summary');
    await loc('#boostSave').waitFor();
    await tab('overview');
    await p.goBack();
    await wait();
    await p.goForward();
    await p.reload();
    await wait(500);
    for (const a of ['bell', 'avatar', 'quick']) {
      await act(a);
      await close();
    }
    for (const a of [
      'task',
      'calendar',
      'water',
      'meals',
      'workouts',
      'recovery',
      'habits',
      'sprint',
      'workflow',
    ]) {
      await act('quick');
      await click('#drawer [data-arg="' + a + '"]');
      await close();
    }
    await act('customize');
    await act('layout', '0:1');
    await act('layout', '1:-1');
    await act('customize');
    await click('.dotcup');
    await act('water', 250);
    await act('water', 500);
    await act('undoWater');
    await act('shake');
    await click('.dial input');
    await click('summary:has-text("Exact times")');
    await fill('input[name=bedtime]', '23:00');
    await fill('input[name=wake_time]', '07:00');
    await click('form[data-save=times] button');
    await drag('.bars label:last-child input', 0.5, 0.6, 0, -18);
    await act('gym');
    await act('recover', 'stretch');
    await act('toggle');
    await act('quick', 'habits');
    await fill('#drawer input[name=title]', 'Walk');
    await save();
    await click('.tile:has(h2:text-is("Habits")) button');
    await fill('[data-slot="1"]', 'Focus');
    await act('priority', 1);
    await act('pages', 1);
    await act('pages', -1);
    await act('quick', 'streaks');
    await fill('#drawer input[name=title]', 'No soda');
    await save();
    await act('slip');
    await act('undoSlip');
    await fill('#reflection', 'OK');
    await wait(500);
    await fill('#dump', 'dentist tue 4pm\nbuy oats');
    await act('sort');
    await act('confirm');
    await act('confirm');
    const state = await get('personal/summary');
    assert.equal(state.waterAdvice.logged, 688);
    assert.equal(state.journal[0].one_line_text, 'OK');
    assert.equal(state.top3[0].is_completed, 1);
    assert.equal(state.essentialLogs.length, 1);
    assert.equal(state.habitLogs.length, 1);
    assert.equal(state.meals[0].protein_g, 32);
    assert.equal(state.reading[0].pages, 0);
    await fill('[data-slot="2"]', 'Read <notes>');
    await loc('[data-slot="2"]').blur();
    await wait();
    console.log('overview ok');
    await tab('calendar');
    await drag('.block.event', 0.6, 0.4, 168, -60);
    await drag('.block.event i', 0.5, 0.5, 0, 30);
    await p.reload();
    assert.deepEqual(
      await loc('.block.event').evaluate((el) => [el.style.top, el.style.height]),
      ['900px', '60px'],
    );
    console.log('move/resize ok');
    await act('mode', 'Day');
    await loc('#nowLine').waitFor();
    await act('mode', 'Month');
    await click('.month .current');
    await loc('#nowLine').waitFor();
    await tab('goals');
    await act('edit');
    await close();
    await drag('input[name=Mind]', 0.2, 0.5, 90, 0);
    await loc('.pixels i').hover();
    await click('[data-save=wheel] button');
    await tab('settings');
    await click('a[href="#/settings#look"]');
    for (const t of await p.locator('[data-os=theme]').all()) await t.click();
    await click('[data-save=look] button');
    await click('a[href="#/settings#backup"]');
    await act('backup');
    await wait(450);
    await tab('life');
    for (const t of [
      'Water',
      'Meals',
      'Workouts',
      'Recovery',
      'Habits',
      'Reading',
      'Custom',
    ])
      await act('life', t);
    await tab('overview');
    await click('#jerry');
    for (const msg of [
      'Should I eat more today?',
      'Should I rest or train?',
      'What work is left?',
      'I drank 500 ml water',
    ]) {
      await fill('#question', msg);
      await click('#sendQuestion');
      await wait(220);
    }
    await click('button:text-is("Confirm Log")');
    await close();
    assert.equal((await get('personal/summary')).waterAdvice.logged, 1188);
    console.log('chat ok');
    await act('quick', 'workouts');
    await act('exercise');
    await fill('#drawer fieldset input[name=name]', 'Hammer curls');
    await save();
    assert.equal((await get('personal/summary')).workouts.length, 2);
    await act('quick', 'meals');
    await act('preset', 1);
    await save();
    assert.equal((await get('personal/summary')).meals.length, 2);
    await tab('life');
    await act('life', 'Week');
    const monday = state.week[0];
    await act('planWorkout', monday);
    assert.equal(await loc('#drawer [name=date_key]').inputValue(), monday);
    assert.equal(await loc('#drawer [name=item_type]').inputValue(), 'workout');
    await fill('#drawer input[name=title]', 'Upper <body>');
    await save();
    await act('planTask', monday);
    await fill('#drawer input[name=title]', 'Pack gym bag');
    await save();
    await p.reload();
    await act('life', 'Week');
    assert.equal(await p.locator('.week-day').count(), 7);
    assert.match(await loc('.week-day').innerText(), /Upper <body>/);
    await click('.week-day button:has-text("Pack gym bag")');
    const updated = await get('personal/summary');
    assert.equal(updated.weekPlan[0].planned, 1);
    assert.equal(updated.workouts.length, 2);
    assert.ok(updated.calendar.find((x) => x.title === 'Pack gym bag').is_completed);
    await act('life', 'Workouts');
    await act('repeatWorkout');
    assert.equal(await loc('#drawer fieldset input[name=name]').inputValue(), 'Hammer curls');
    assert.equal(await loc('#drawer input[name=notes]').inputValue(), '');
    await fill('#drawer input[name=title]', 'New session');
    await save();
    const sessions = (await get('personal/summary')).workouts;
    assert.equal(sessions.length, 3);
    assert.equal(sessions.filter((x) => x.title === 'New session').length, 1);
    await act('life', 'Week');
    await act('logSession');
    assert.equal(await loc('#drawer input[name=title]').inputValue(), 'Upper <body>');
    assert.equal(await loc('#drawer input[name=date_key]').inputValue(), monday);
    assert.equal(await p.locator('#drawer [name=schedule]').count(), 0);
    await close();
    assert.equal((await get('personal/summary')).workouts.length, 3);
    await act('logSession');
    await fill('#drawer input[name=duration_min]', '35');
    await save();
    await p.reload();
    await act('life', 'Week');
    const logged = await get('personal/summary');
    const block = logged.calendar.find((x) => x.title === 'Upper <body>');
    assert.equal(logged.weekPlan[0].planned, 0);
    assert.equal(logged.workouts.length, 4);
    assert.equal(logged.workouts.find((x) => x.id === block.session_id).duration_min, 35);
    await click('.week-day button:text-is("Edit session")');
    assert.equal(await loc('#drawer input[name=duration_min]').inputValue(), '35');
    await close();
    await act('weeklyReview');
    assert.match(await loc('#drawer').innerText(), /35 min/);
    assert.match(await loc('#drawer').innerText(), /Read <notes>/);
    await act('copyPriority');
    const destination = await loc('#priorityDate').inputValue();
    await act('savePriority');
    await p.reload();
    await act('life', 'Week');
    const copied = await get('personal/summary?date=' + destination);
    assert.equal(copied.workSummary.top3[0].text, 'Read <notes>');
    assert.equal(copied.workSummary.top3[0].is_completed, 0);
    assert.ok(copied.top3.some((x) => x.date_key === state.date && x.text === 'Read <notes>'));
    const originalLog = logged.habitLogs[0];
    await act('checklist', originalLog.date_key);
    const checkKey = 'habits:' + originalLog.habit_id + ':' + originalLog.date_key;
    await act('dailyCheck', checkKey);
    const unchecked = await get('personal/summary');
    assert.ok(!unchecked.habitLogs.some((x) => x.id === originalLog.id));
    assert.deepEqual(unchecked.habitLogs, logged.habitLogs.filter((x) => x.id !== originalLog.id));
    await act('dailyCheck', checkKey);
    assert.ok((await get('personal/summary')).habitLogs.some((x) => x.id === originalLog.id));
    await close();
    await act('weekRest', state.date);
    const rested = await get('personal/summary');
    assert.ok(rested.weekPlan.find((row) => row.day === state.date).restDay);
    assert.equal(rested.restAdvice.sleep, state.restAdvice.sleep);
    await act('planWorkout', state.date);
    await fill('#drawer input[name=title]', 'Reschedule me');
    await save();
    await loc('.week-day:has-text("Workout planned on rest day")').waitFor();
    await click('.line:has(button:has-text("Reschedule me")) button:text-is("Move")');
    const move = JSON.parse(await loc('[data-os=confirmMove]').getAttribute('data-arg'));
    await act('confirmMove');
    await p.reload();
    await act('life', 'Week');
    const moved = await get('calendar?date=' + move.to);
    assert.equal(moved.filter((x) => x.title === 'Reschedule me').length, 1);
    assert.ok(!(await get('calendar?date=' + state.date)).some((x) => x.title === 'Reschedule me'));
    await act('weekRest', state.date);
    assert.ok(!(await get('personal/summary')).weekPlan.find((row) => row.day === state.date).restDay);
    await act('life', 'Custom');
    await act('quick', 'custom');
    await fill('#drawer input[name=label]', 'Study');
    await fill('#drawer input[name=value]', '2');
    await save();
    assert.equal((await get('personal/summary')).custom.length, 1);
    await act('delete');
    assert.equal((await get('personal/summary')).custom.length, 0);
    await act('life', 'Week');
    await tab('overview');
    await p.setViewportSize({ width: 390, height: 844 });
    for (const name of [
      'calendar',
      'life',
      'goals',
      'sprints',
      'clients',
      'workflows',
      'history',
      'team',
      'settings',
      'overview',
    ]) {
      await tab(name);
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        0,
        name + ' horizontal overflow',
      );
    }

    await fill('[data-slot="3"]', 'DineFlow design');
    await act('priorityFocus', 3);
    assert.equal(await loc('#focusCategory').inputValue(), 'DineFlow');
    await fill('#focusPlan', '20');
    await act('beginFocus');
    await loc('#focusTime').waitFor();
    assert.ok(await loc('#drawer').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await act('pauseFocus');
    await p.reload();
    await act('openFocus');
    await act('resumeFocus');
    await act('finishFocus');
    await close();
    const focused = await get('personal/summary');
    assert.ok(focused.top3.some((x) => x.slot === 3 && x.is_completed));
    assert.equal(focused.focus.totals[0].planned, 20);
    await tab('calendar');
    await act('mode', 'Day');
    await click('.block.dsa .start-focus');
    assert.equal(await loc('#focusPlan').inputValue(), '30');
    await act('beginFocus');
    await act('finishFocus');
    await close();
    await act('focusReport');
    assert.match(await loc('#drawer').innerText(), /DineFlow/);
    await close();
    await act('mode', 'Month');
    await click('.monthDay .start-focus');
    await act('beginFocus');
    await act('cancelFocus');
    assert.equal((await get('personal/focus')).active, null);
    assert.deepEqual(errors, []);
    console.log('PASS Edge smoke, zero console errors');
  } finally {
    await b.close();
  }
})().finally(async () => {
  if (child.exitCode === null) {
    const end = require('events').once(child, 'exit');
    child.kill();
    await end;
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});
