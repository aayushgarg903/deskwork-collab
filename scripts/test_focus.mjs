import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { personalOs, personalAnswer, today, plus } from '../src/personalOs.mjs';
import { createSprint, initSprintsTable, listSprints } from '../src/sprints.mjs';

const day = today();
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-test-'));
  const file = path.join(dir, 'db.sqlite');
  let db, app, stamp = new Date(day + 'T09:00:00').getTime();
  const reopen = () => {
    db?.close();
    db = new DatabaseSync(file);
    initSprintsTable(db);
    app = personalOs(db, dir, () => ({ sprints: listSprints(db) }), () => stamp);
  };
  reopen();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (k, body, method = body ? 'POST' : 'GET') =>
    app.request('/api/' + (/^(calendar|backup)/.test(k) ? '' : 'personal/') + k, method, body);
  const spec = (row, category = 'DSA') => ({
    target: row.id, title: row.title || row.text, date_key: row.date_key,
    kind: row.slot ? 'top3' : 'calendar', category, planned: 25,
  });
  return { call, spec, reopen, get db() { return db; }, summary: () => app.summary(),
    advance: (m) => { stamp += m * 60000; } };
}

test('Pauses survive reopen, only active minutes count, finish is atomic and occurrence-specific', async (t) => {
  const f = setup(t);
  const block = (await f.call('calendar'))[0];
  const sprint = createSprint(f.db, { title: 'Java DSA', agent_id: 'me', target_days: 1 });
  const draft = f.spec(block);
  const plan = await f.call('focus/setup', draft);
  assert.equal(plan.sprint, sprint.id);
  const { id, planned } = await f.call('focus/start', { ...draft, sprint: plan.sprint });
  assert.equal(planned, 30);
  await assert.rejects(f.call('focus/start', draft));
  f.advance(15);
  await f.call('focus/pause', { id });
  f.reopen();
  f.advance(10);
  assert.equal(f.summary().focus.active.elapsed, 15 * 60000);
  await f.call('focus/resume', { id });
  f.advance(40);
  const finished = await f.call('focus/finish', { id });
  assert.equal(finished.elapsed, 55 * 60000);
  assert.equal(listSprints(f.db)[0].status, 'completed');
  assert.equal((await f.call('calendar'))[0].is_completed, 1);
  assert.equal((await f.call('calendar?date=' + plus(day, 1)))[0].is_completed, 0);
  await assert.rejects(f.call('focus/finish', { id }));
  assert.equal(f.summary().focus.totals[0].sessions, 1);
});
test('Top 3 replacement is protected and a discarded timer leaves no completion or stats', async (t) => {
  const f = setup(t);
  const row = await f.call('top3', { slot: 1, text: 'College lab' }, 'PUT');
  const draft = f.spec(row, 'College');
  const timer = await f.call('focus/start', draft);
  await f.call('focus/cancel', { id: timer.id });
  assert.equal(f.summary().focus.totals.length, 0);
  assert.ok(!f.summary().top3[0].is_completed);
  const { id } = await f.call('focus/start', draft);
  await f.call('top3', { slot: 1, text: 'DineFlow' }, 'PUT');
  f.advance(8);
  assert.equal((await f.call('focus/finish', { id })).completed, false);
  assert.ok(!f.summary().top3[0].is_completed);
  const next = await f.call('focus/start', f.spec(f.summary().top3[0], 'DineFlow'));
  f.advance(30);
  await f.call('focus/finish', { id: next.id });
  assert.equal(f.summary().top3[0].is_completed, 1);
  assert.equal(f.summary().focus.totals.length, 2);
});
test('Jerry and Brain Dump learn category medians, exclude brief runs and honor explicit minutes', async (t) => {
  const f = setup(t);
  const row = (await f.call('calendar'))[0];
  const sprint = createSprint(f.db, { title: 'DSA practice', agent_id: 'me', target_days: 3 });
  for (const minutes of [0.25, 50, 60]) {
    const { id } = await f.call('focus/start', { ...f.spec(row), sprint: sprint.id });
    f.advance(minutes);
    await f.call('focus/finish', { id });
  }
  assert.equal(listSprints(f.db)[0].completed_days, 1);
  assert.equal((await f.call('calendar'))[0].is_completed, 1);
  const answer = (msg) => personalAnswer(msg, f.summary());
  assert.equal(answer('Schedule DSA tomorrow at 6 pm').confirm.body.end_time, '18:55');
  assert.equal(answer('Add DSA at 6 pm for 20 minutes').confirm.body.end_time, '18:20');
  assert.equal(answer('Add college at 6 pm').confirm.body.end_time, '18:30');
  assert.match(answer('Focus report').text, /55 min/);
  const [item] = await f.call('brain-dump', { text: 'DSA 7am' });
  assert.equal(item.end_time, '07:55');
  assert.equal((await f.call('calendar')).length, 3);
});
test('A verified pre-migration backup preserves existing data and older restores remain readable', async (t) => {
  const f = setup(t);
  await f.call('top3', { slot: 1, text: 'Keep this' }, 'PUT');
  f.db.exec('DROP TABLE focus_sessions');
  f.reopen();
  const [file] = (await f.call('backup/status')).files;
  assert.ok(file);
  await f.call('backup/restore', { file, confirm: file });
  assert.equal(f.summary().top3[0].text, 'Keep this');
  assert.equal(f.summary().focus.active, null);
});
