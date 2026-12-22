import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { personalOs, personalAnswer, today, plus } from '../src/personalOs.mjs';
const d = today();
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-life-'));
  const db = new DatabaseSync(path.join(dir, 'test.sqlite'));
  const app = personalOs(db, dir, () => ({ sprints: [] }));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (k, b, method = b ? 'POST' : 'GET') =>
    app.request(
      '/api/' + (/^(calendar|backup)/.test(k) ? '' : 'personal/') + k,
      method,
      b,
    );
  return { db, app, dir, call, summary: () => app.summary() };
}
test('Profile, targets and ordered widgets survive initialization', async (t) => {
  const { call, db, dir } = fixture(t);
  await call('profile', { name: 'Local', water_ml: 2500 }, 'PUT');
  await call('widgets', { layout: [{ key: 'Sleep', hidden: true }] }, 'PUT');
  const x = personalOs(db, dir).summary();
  assert.equal(x.profile.water_ml, 2500);
  assert.equal(x.widgets[0].hidden, true);
  await assert.rejects(call('profile', { water_ml: 0 }, 'PUT'));
});
test('Water, glass, bottle and undo', async (t) => {
  const { call, summary } = fixture(t);
  await call('water', { amount_ml: 250 });
  await call('water', { amount_ml: 500 });
  assert.equal(summary().waterAdvice.logged, 750);
  await call('water/undo', {});
  assert.equal(summary().waterAdvice.logged, 250);
  await assert.rejects(call('water', { amount_ml: -1 }));
});
test('Vegetarian meals, macro gaps, essentials', async (t) => {
  const { call, summary } = fixture(t);
  for (const name of ['Eggs', 'Chicken', 'pea protein powder', 'Whey'])
    await assert.rejects(call('meals', { name }));
  await call('meals', { name: 'Dal', calories: 450, protein_g: 20 });
  assert.equal(summary().nutritionAdvice.proteinGap, 140);
  const x = await call('essentials', { title: 'Seeds' });
  await call('essentials/' + x.id + '/toggle', {});
  assert.equal(summary().essentialLogs.length, 1);
  await call('essentials', { id: x.id }, 'DELETE');
  assert.equal(summary().essentialLogs.length, 0);
});
test('Exercise, linked calendar and recovery signals', async (t) => {
  const { call, summary } = fixture(t);
  const row = {
    name: 'curl',
    muscle_group: 'biceps',
    sets: 3,
    reps: 8,
    weight_kg: 10,
  };
  const w = await call('workouts', {
    title: 'Arms',
    exercises_json: [row],
    schedule: '13:00',
  });
  assert.deepEqual(JSON.parse(w.exercises_json), [row]);
  assert.ok(summary().calendar.some((x) => x.linked_ref === w.id));
  await call(
    'recovery',
    { sleep_hours: 6.5, bedtime: '23:30', wake_time: '06:00', energy_score: 3 },
    'PUT',
  );
  assert.equal(summary().restAdvice.rest, true);
  assert.equal(summary().restAdvice.average, 6.5);
  assert.equal(summary().recovery[0].wake_time, '06:00');
  await assert.rejects(call('recovery', { focus_score: 11 }, 'PUT'));
});
test('Top 3, habits and weekday toggles', async (t) => {
  const { call, summary } = fixture(t);
  await call('top3', { text: 'Focus', slot: 1 }, 'PUT');
  await call('top3', { slot: 1, is_completed: 1 }, 'PUT');
  assert.equal(summary().workSummary.top3[0].text, 'Focus');
  const x = await call('habits', { title: 'Walk', habit_of_week: 1 });
  const toggle = () =>
    call('habits/' + x.id + '/toggle', { date_key: plus(d, -1) });
  await toggle();
  assert.equal(summary().habitLogs.length, 1);
  await toggle();
  assert.equal(summary().habitLogs.length, 0);
});
test('Reading, journal, streak slip and undo', async (t) => {
  const { call, summary } = fixture(t);
  await call('reading', { title: 'Book', target: 15 });
  for (const delta of [1, 1, -1]) await call('reading', { delta });
  assert.equal(summary().reading[0].pages, 1);
  await call('journal', { one_line_text: 'Today' }, 'PUT');
  assert.equal(summary().journal[0].one_line_text, 'Today');
  const x = await call('streaks', { title: 'Steady', start_date: plus(d, -3) });
  await call('streaks/' + x.id + '/slip', {});
  assert.equal(summary().streaks[0].current_days, 0);
  await call('streaks/' + x.id + '/undo', {});
  assert.equal(summary().streaks[0].start_date, x.start_date);
});
test('Life Wheel, Mind Map and custom CRUD', async (t) => {
  const { call, summary } = fixture(t);
  await call('life-wheel', { scores: { Mind: 8, Work: 6 } }, 'PUT');
  assert.equal(summary()['life-wheel'].length, 2);
  const node = await call('mindmap', {
    title: 'Goal',
    parent_id: summary().mindmap[0].id,
  });
  await call('mindmap', { id: node.id, progress_pct: 55 }, 'PUT');
  assert.equal(summary().mindmap.at(-1).progress_pct, 55);
  const x = await call('custom', { label: 'Study', value: '3' });
  await call('custom', { id: x.id, value: '4' }, 'PUT');
  assert.equal(summary().custom[0].value, '4');
  await call('custom', { id: x.id }, 'DELETE');
  assert.equal(summary().custom.length, 0);
});
test('Brain dump and chat never log without confirmation', async (t) => {
  const { call, summary } = fixture(t);
  const tasks = await call('brain-dump', {
    text: 'dentist tue 4pm\ngym every mon wed fri 7am\nbuy oats',
  });
  assert.equal(tasks[0].start_time, '16:00');
  assert.equal(tasks[1].recurrence_days_json, '[0,2,4]');
  assert.equal(tasks[2].item_type, 'task');
  for (const m of [
    'I drank 500 ml water',
    'I slept 6.5 hours and feel sore',
    'I had my banana oat shake',
    'Mark DSA morning done',
    'Add arm workout at 6 pm today',
  ])
    assert.ok(personalAnswer(m, summary()).confirm);
  assert.equal(summary().water.length, 0);
  assert.equal((await call('calendar')).length, 3);
});
test('Day week month expansion, completion, move, resize and permanent deletion', async (t) => {
  const { call, db, dir } = fixture(t);
  const [item] = await call('calendar');
  await call('calendar/' + item.id + '/toggle', {});
  assert.equal((await call('calendar'))[0].is_completed, 1);
  assert.equal((await call('calendar?date=' + plus(d, 1)))[0].is_completed, 0);
  for (const view of ['week', 'month']) {
    const slots = await call('calendar?view=' + view);
    assert.equal(
      new Set(slots.map((x) => x.id + x.date_key)).size,
      slots.length,
    );
  }
  const x = await call('calendar', {
    title: 'Task',
    start_time: '09:00',
    end_time: '10:00',
  });
  await call(
    'calendar',
    { id: x.id, date_key: plus(d, 1), start_time: '12:00', end_time: '13:30' },
    'PUT',
  );
  assert.equal(
    (await call('calendar?date=' + plus(d, 1))).find((y) => y.id === x.id)
      .end_time,
    '13:30',
  );
  for (const row of [x, ...(await call('calendar'))])
    await call('calendar', { id: row.id }, 'DELETE');
  assert.equal(personalOs(db, dir).calendar(d).length, 0);
});
test('Missing signals, targets and overdue tasks', async (t) => {
  const { call, summary } = fixture(t);
  assert.equal(summary().waterAdvice.pace, 'Not logged yet');
  assert.equal(summary().restAdvice.average, null);
  assert.equal(summary().nutritionAdvice.kcalGap, null);
  await call('calendar', { title: 'Late', date_key: plus(d, -1) });
  assert.equal(summary().workSummary.overdue.length, 1);
  await call('water', { amount_ml: 3500 });
  assert.equal(summary().waterAdvice.pace, 'met');
});
test('SQLite backup integrity and bounded restore', async (t) => {
  const { call, summary } = fixture(t);
  const { file } = await call('backup', {});
  assert.ok((await call('backup/status')).files.includes(file));
  await call('water', { amount_ml: 250 });
  await assert.rejects(call('backup/restore', { file: '../test.sqlite' }));
  const { recovered } = await call('backup/recover', { file, confirm: file });
  const copy = new DatabaseSync(path.join(recovered, 'workspace.sqlite'), {
    readOnly: true,
  });
  assert.equal(copy.prepare('SELECT count(*) n FROM water_logs').get().n, 0);
  copy.close();
  assert.equal(summary().water.length, 1);
  await call('backup/restore', { file, confirm: file });
  assert.equal(summary().water.length, 0);
});
test('Dragging one recurring block preserves the rest of the series', async (t) => {
  const { call } = fixture(t);
  const [first] = await call('calendar');
  const next = plus(d, 1);
  await call(
    'calendar',
    {
      id: first.id,
      date_key: next,
      occurrence: d,
      start_time: '10:00',
      end_time: '10:45',
    },
    'PUT',
  );
  assert.equal((await call('calendar')).length, 2);
  const items = await call('calendar?date=' + next);
  assert.equal(items.length, 4);
  assert.equal(items.find((x) => x.id === first.id).start_time, '11:30');
  assert.equal(items.find((x) => x.linked_ref === first.id).end_time, '10:45');
});
test('Weekly planner separates recurring plans, completed blocks and logged workouts', async (t) => {
  const { app, call } = fixture(t);
  const date_key = '2026-12-28';
  const plan = () => app.summary('2027-01-01').weekPlan;
  assert.equal(plan().length, 7);
  assert.equal(plan()[6].day, '2027-01-03');
  const block = await call('calendar', {
    title: 'Train', item_type: 'workout', recurrence: 'daily', date_key,
  });
  await call('calendar', { title: 'Pack', item_type: 'task', date_key });
  await call('workouts', { title: 'Walk', schedule: '08:00', date_key });
  assert.equal(plan()[0].openTasks, 1);
  assert.equal(plan()[0].sessions, 1);
  assert.equal(plan()[0].planned, 1);
  await call('calendar/' + block.id + '/toggle', { date_key });
  assert.equal(plan()[0].planned, 0);
  assert.equal(plan()[1].planned, 1);
  assert.equal(plan()[1].sessions, 0);
  assert.equal(app.summary('2027-01-04').weekPlan[0].sessions, 0);
});
test('Week distinguishes absent logs from recorded sleep, rest and habit check-ins', async (t) => {
  const { call, summary } = fixture(t);
  const day = () => summary().weekPlan.find((row) => row.day === d);
  assert.equal(day().sleep, null);
  assert.equal(day().habitsDone, null);
  await call('recovery', { sleep_hours: 0, is_rest_day: 1 }, 'PUT');
  const habit = await call('habits', { title: 'Walk' });
  const toggle = () => call('habits/' + habit.id + '/toggle', { date_key: d });
  await toggle();
  assert.equal(day().habitsDone, 1);
  assert.equal(day().sleep, 0);
  assert.equal(day().restDay, true);
  await toggle();
  assert.equal(day().habitsDone, null);
});
test('Logging a recurring plan completes only that date and prevents duplicate sessions', async (t) => {
  const { call, app } = fixture(t);
  const day = plus(d, -1);
  const plan = await call('calendar', {
    title: 'Arms', date_key: day, item_type: 'workout', recurrence: 'daily',
  });
  const draft = { title: 'Arms', date_key: day, plan_id: plan.id, duration_min: 30 };
  const block = (date) => app.calendar(date).find((x) => x.id === plan.id);
  const session = await call('workouts', draft);
  assert.equal(block(day).is_completed, 1);
  assert.equal(block(d).is_completed, 0);
  assert.equal(app.summary(day).calendar.find((x) =>
    x.id === plan.id && x.date_key === day).session_id, session.id);
  await assert.rejects(call('workouts', draft), /already logged/);
  await call('calendar/' + plan.id + '/toggle', { date_key: day });
  await assert.rejects(call('workouts', draft), /already logged/);
  assert.equal(block(day).is_completed, 0);
  await call('workouts', { id: session.id, date_key: day, duration_min: 42 }, 'PUT');
  await assert.rejects(call('workouts', { id: session.id, date_key: d }, 'PUT'));
  await call('workouts', { ...draft, date_key: d });
  assert.equal(app.summary().workouts.length, 2);
  assert.equal(block(d).is_completed, 1);
});
test('An invalid session rolls back calendar completion and rejects stale or unrelated plans', async (t) => {
  const { call, summary } = fixture(t);
  const plan = await call('calendar', { title: 'Run', item_type: 'workout' });
  const draft = { title: 'Run', plan_id: plan.id };
  const task = await call('calendar', { title: 'Read', item_type: 'task' });
  for (const change of [
    { intensity_rpe: 12 }, { exercises_json: [{}] }, { schedule: '08:00' },
    { plan_id: task.id }, { date_key: plus(d, -1) },
  ]) await assert.rejects(call('workouts', { ...draft, ...change }));
  assert.equal(summary().workouts.length, 0);
  assert.equal(summary().calendar.find((x) => x.id === plan.id).is_completed, 0);
  await call('calendar/' + plan.id + '/toggle', {});
  const session = await call('workouts', draft);
  await call('workouts', { id: session.id }, 'DELETE');
  assert.equal(summary().calendar.find((x) => x.id === plan.id).is_completed, 1);
  await call('calendar', { id: plan.id }, 'DELETE');
  await assert.rejects(call('workouts', draft), /no longer scheduled/);
});
test('Future and previously linked calendar blocks cannot generate extra logs', async (t) => {
  const { call, summary } = fixture(t);
  const date_key = plus(d, 1);
  const future = await call('calendar', { title: 'Bike', item_type: 'workout', date_key });
  await assert.rejects(call('workouts', { title: 'Bike', date_key, plan_id: future.id }));
  const logged = await call('workouts', { title: 'Bike', schedule: '08:00' });
  const block = summary().calendar.find((x) => x.linked_ref === logged.id);
  assert.equal(block.session_id, logged.id);
  await assert.rejects(call('workouts', { title: 'Bike', plan_id: block.id }));
  assert.equal(summary().workouts.length, 1);
});
test('Move one repeating workout without changing its series or recovery data', async (t) => {
  const { call, app } = fixture(t);
  const block = await call('calendar', {
    title: 'Legs', item_type: 'workout', start_time: '06:00', end_time: '06:45',
    recurrence: 'weekly', notes: 'Light', date_key: d,
  });
  const path = 'calendar/' + block.id + '/move';
  const to = plus(d, 2);
  await call('recovery', { date_key: plus(d, 1), is_rest_day: 1 }, 'PUT');
  await call('recovery', { sleep_hours: 7, notes: 'Keep' }, 'PUT');
  await call('recovery', { is_rest_day: 1 }, 'PUT');
  const plan = await call(path + '?date=' + d);
  assert.equal(plan.choices.length, 7);
  assert.equal(plan.choices[0].reason, 'Rest day');
  assert.equal(plan.choices[1].reason, '');
  assert.equal(plan.choices[6].reason, 'Already scheduled');
  const input = { date_key: d, to, version: plan.version };
  const moved = await call(path, input);
  assert.equal(moved.date_key, to);
  assert.equal(moved.recurrence, 'none');
  assert.equal(moved.start_time, '06:00');
  assert.equal(moved.end_time, '06:45');
  assert.equal(moved.notes, 'Light');
  const secondMove = await call('calendar/' + moved.id + '/move?date=' + to);
  assert.equal(secondMove.choices.find((x) => x.day === plus(d, 7)).reason,
    'Already scheduled');
  assert.ok(!app.calendar(d).some((x) => x.id === block.id));
  assert.ok(app.calendar(plus(d, 7)).some((x) => x.id === block.id));
  assert.equal(app.summary().restAdvice.sleep, 7);
  assert.equal(app.summary().recovery.find((x) => x.date_key === d).notes, 'Keep');
  await assert.rejects(call(path, input), /open task/);
  assert.equal(app.calendar(to).filter((x) => x.title === 'Legs').length, 1);
});
test('Move checks dates and overlaps again on save, allowing back-to-back tasks', async (t) => {
  const { call, app } = fixture(t);
  const from = plus(d, -9);
  const block = await call('calendar', {
    title: 'Read', item_type: 'task', date_key: from, start_time: '06:00',
  });
  const path = 'calendar/' + block.id + '/move';
  const plan = await call(path + '?date=' + from);
  assert.equal(plan.choices[0].day, d);
  const move = (to) => call(path, { date_key: from, to, version: plan.version });
  await call('calendar', { title: 'Overlap', start_time: '06:29', item_type: 'event' });
  await assert.rejects(move(d), /Time conflict/);
  await assert.rejects(move(plus(d, 9)), /available date/);
  assert.ok(app.calendar(from).some((x) => x.id === block.id));
  const to = plus(d, 1);
  await call('calendar', { title: 'After', start_time: '06:30', date_key: to });
  await call('recovery', { date_key: to, is_rest_day: 1 }, 'PUT');
  assert.equal((await move(to)).id, block.id);
  assert.ok(app.calendar(to).some((x) => x.id === block.id));
  await assert.rejects(move(to));
});
test('Stale edits, newly marked rest days and logged sessions block workout moves', async (t) => {
  const { call } = fixture(t);
  const block = await call('calendar', { title: 'Run', item_type: 'workout' });
  const path = 'calendar/' + block.id + '/move';
  const { version } = await call(path);
  const to = plus(d, 1);
  await call('recovery', { date_key: to, is_rest_day: 1 }, 'PUT');
  await assert.rejects(call(path, { version, to }), /Rest day/);
  await call('calendar', { id: block.id, title: 'Walk' }, 'PUT');
  await assert.rejects(call(path, { version, to }), /Plan changed/);
  await call('workouts', { title: 'Walk', plan_id: block.id });
  await assert.rejects(call(path), /open task/);
  await call('calendar/' + block.id + '/toggle', {});
  await assert.rejects(call(path), /logged session/);
});
test('Weekly review uses observed days, distinguishes zero from missing, and crosses years', async (t) => {
  const { call } = fixture(t);
  const day = '2024-12-30';
  const next = plus(day, 1);
  await call('water', { date_key: day, amount_ml: 400 });
  await call('water', { date_key: day, amount_ml: 200 });
  await call('water', { date_key: next, amount_ml: 300 });
  await call('recovery', { date_key: day, sleep_hours: 0 }, 'PUT');
  await call('recovery', { date_key: next, sleep_hours: 8 }, 'PUT');
  await call('recovery', { date_key: plus(day, 2), is_rest_day: 1 }, 'PUT');
  await call('workouts', { date_key: day, title: 'Gym' });
  await call('workouts', { date_key: day, title: 'Walk', duration_min: 25 });
  const habit = await call('habits', { title: 'Read' });
  await call('habits/' + habit.id + '/toggle', { date_key: day });
  const task = await call('calendar', {
    title: 'Study', date_key: day, item_type: 'task', recurrence: 'daily',
  });
  await call('calendar/' + task.id + '/toggle', { date_key: next });
  const { current, previous } = await call('weekly-review?date=2025-01-01');
  assert.equal(current.first, day);
  assert.equal(current.last, '2025-01-05');
  assert.deepEqual(current.tasks, { total: 7, done: 1 });
  assert.equal(current.water, 450);
  assert.equal(current.waterDays, 2);
  assert.equal(current.sleep, 4);
  assert.equal(current.nights, 2);
  assert.equal(current.sessions, 2);
  assert.equal(current.trainingDays, 1);
  assert.equal(current.minutes, 25);
  assert.equal(current.timed, 1);
  assert.equal(current.habitDays, 1);
  assert.equal(previous.minutes, null);
  assert.equal(previous.sleep, null);
  assert.equal(previous.water, null);
});
test('Week to date excludes future days and compares matching weekdays', async (t) => {
  const { call } = fixture(t);
  await call('workouts', { title: 'Tomorrow', date_key: plus(d, 1) });
  await call('workouts', { title: 'Prior', date_key: plus(d, -7) });
  await call('workouts', { title: 'Later', date_key: plus(d, -6) });
  const { current, previous } = await call('weekly-review');
  assert.equal(current.last, d);
  assert.equal(previous.last, plus(d, -7));
  assert.equal(previous.first, plus(current.first, -7));
  assert.equal(current.sessions, 0);
  assert.equal(previous.sessions, 1);
  await assert.rejects(call('weekly-review?date=' + plus(d, 7)), /not started/);
});
test('Copy a priority into an empty slot, preserving both days and rejecting duplicates', async (t) => {
  const { call, summary } = fixture(t);
  const to = plus(d, 1);
  const source = await call('top3', { slot: 1, text: 'Study graphs' }, 'PUT');
  await call('top3', { slot: 2, text: 'Done', is_completed: 1 }, 'PUT');
  const { current } = await call('weekly-review');
  assert.deepEqual(current.priorities, { done: 1, total: 2 });
  assert.equal(current.unfinished[0].id, source.id);
  await call('top3', { date_key: to, slot: 1, text: 'Keep', is_completed: 1 }, 'PUT');
  await call('top3', { date_key: to, slot: 2, text: ' ', is_completed: 1 }, 'PUT');
  const body = { source: source.id, text: source.text, to };
  const copy = await call('top3/copy', body);
  assert.equal(copy.slot, 2);
  assert.equal(copy.is_completed, 0);
  await assert.rejects(call('top3/copy', body), /already/);
  assert.equal(summary().top3.find((x) => x.id === source.id).text, source.text);
  assert.equal(summary().top3.find((x) => x.id === to + ':1').is_completed, 1);
});
test('Priority copy refuses full days, past dates, completed and edited sources', async (t) => {
  const { call, summary } = fixture(t);
  const source = await call('top3', { slot: 1, text: 'Read' }, 'PUT');
  const to = plus(d, 1);
  const body = { source: source.id, text: source.text, to };
  await assert.rejects(call('top3/copy', { ...body, to: d }));
  for (const slot of [1, 2, 3])
    await call('top3', { date_key: to, slot, text: 'Keep ' + slot }, 'PUT');
  await assert.rejects(call('top3/copy', body), /filled/);
  await call('top3', { slot: 1, text: 'Updated' }, 'PUT');
  await assert.rejects(call('top3/copy', body), /changed/);
  await call('top3', { slot: 1, text: 'Read', is_completed: 1 }, 'PUT');
  await assert.rejects(call('top3/copy', body), /changed/);
  assert.equal(summary().top3.length, 4);
});

test('Restore replaces leads and events together and preserves both for older snapshots', async (t) => {
  const { db, call } = fixture(t);
  const old = await call('backup', {});
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE leads(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE lead_events(lead_id INTEGER REFERENCES leads(id), note TEXT);
    INSERT INTO leads VALUES(1,'Original');
    INSERT INTO lead_events VALUES(1,'Called')`);
  const saved = await call('backup', {});
  db.exec(`DELETE FROM lead_events; DELETE FROM leads;
    INSERT INTO leads VALUES(2,'Current');
    INSERT INTO lead_events VALUES(2,'New')`);
  const restore = ({ file }) => call('backup/restore', { file, confirm: file });
  const read = () => db.prepare('SELECT id,name,note FROM leads JOIN lead_events ON id=lead_id')
    .all().map(row => [row.id, row.name, row.note]);
  await restore(old);
  assert.deepEqual(read(), [[2, 'Current', 'New']]);
  await restore(saved);
  assert.deepEqual(read(), [[1, 'Original', 'Called']]);
  db.exec(`UPDATE leads SET name='Later';
    CREATE TRIGGER reject_event BEFORE INSERT ON lead_events BEGIN SELECT RAISE(ABORT,'blocked'); END`);
  await assert.rejects(restore(saved), /blocked/);
  assert.deepEqual(read(), [[1, 'Later', 'Called']]);
});
