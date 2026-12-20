import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initSprintsTable, listSprints, createSprint, checkinSprint, evaluateMissedDays } from '../src/sprints.mjs';

const root = mkdtempSync(join(tmpdir(), 'deskwork-sprints-'));
const file = join(root, 'test.sqlite');
let db;
try {
  db = new DatabaseSync(file);
  initSprintsTable(db);
  const input = { agent_id: 'agent_builder', title: 'Ship a feature', difficulty: 'bold', target_days: 4, jokers_total: 1 };
  const sprint = createSprint(db, input);
  const get = id => listSprints(db).find(row => row.id === id);
  const check = date => checkinSprint(db, sprint.id, date);
  assert.deepEqual(get(sprint.id), sprint);
  assert.equal(sprint.completed_days, 0);
  assert.equal(sprint.status, 'active');
  assert.equal(sprint.last_checkin_date, null);
  assert.equal(sprint.jokers_remaining, 1);
  assert.throws(() => createSprint(db, { ...input, difficulty: 'invalid' }));
  assert.throws(() => createSprint(db, { ...input, target_days: 0 }));
  assert.throws(() => createSprint(db, { ...input, jokers_total: -1 }));
  assert.throws(() => check('2025-02-29'));
  assert.throws(() => checkinSprint(db, 'missing', '2024-02-27'));
  assert.deepEqual(evaluateMissedDays(db, '2024-02-27'), []);
  console.log('PASS  Creation, listing and validation');

  assert.equal(check('2024-02-27').completed_days, 1);
  assert.equal(check('2024-02-27').completed_days, 1);
  assert.equal(check('2024-02-28').completed_days, 2);
  assert.deepEqual(evaluateMissedDays(db, '2024-02-29'), []);
  console.log('PASS  Daily credit and duplicate protection');

  const [covered] = evaluateMissedDays(db, '2024-03-01');
  assert.equal(covered.completed_days, 2);
  assert.equal(covered.last_checkin_date, '2024-02-28');
  assert.equal(covered.jokers_remaining, 0);
  assert.equal(covered.status, 'active');
  db.close();
  db = new DatabaseSync(file);
  initSprintsTable(db);
  assert.deepEqual(evaluateMissedDays(db, '2024-03-01'), []);
  assert.deepEqual(get(sprint.id), covered);
  assert.throws(() => check('2024-02-29'), /closed/);
  assert.equal(check('2024-03-01').completed_days, 3);
  console.log('PASS  Last Joker protects leap day, including after restart');

  const [broken] = evaluateMissedDays(db, '2024-03-03');
  assert.equal(broken.status, 'broken');
  assert.equal(broken.jokers_remaining, 0);
  assert.deepEqual(check('2024-03-03'), broken);
  console.log('PASS  Only an uncovered miss breaks the streak');

  const multi = createSprint(db, { ...input, target_days: 2, jokers_total: 2 });
  checkinSprint(db, multi.id, '2024-12-30');
  const done = checkinSprint(db, multi.id, '2025-01-02');
  assert.equal(done.completed_days, 2);
  assert.equal(done.jokers_remaining, 0);
  assert.equal(done.status, 'completed');
  assert.deepEqual(evaluateMissedDays(db, '2025-02-01'), []);
  assert.deepEqual(get(multi.id), done);
  const zero = createSprint(db, { ...input, jokers_total: 0 });
  checkinSprint(db, zero.id, '2025-02-01');
  assert.equal(checkinSprint(db, zero.id, '2025-02-03').status, 'broken');
  console.log('PASS  Multi-day catch-up, completion and zero-Joker sprints');
} finally {
  if (db?.isOpen) db.close();
  rmSync(root, { recursive: true, force: true });
}
