import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPRINT_PRESETS } from '../src/sprintPresets.mjs';
import { buildDailyBrief } from '../src/dailyBrief.mjs';

const todayDate = '2026-12-20';
const sprint = {
  ...SPRINT_PRESETS[3], status: 'active', completed_days: 3,
  last_checkin_date: '2026-12-19', jokers_remaining: 1
};

function brief(data) {
  const input = { todayDate, ...data };
  const before = structuredClone(input);
  const result = buildDailyBrief(input);
  assert.deepEqual(input, before);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
  assert.ok(result.greeting.includes('Sunday'));
  assert.ok(result.topPriorities.length <= 2);
  assert.ok([3, 4].includes(result.quickChips.length));
  assert.equal(new Set(result.quickChips).size, result.quickChips.length);
  assert.ok([...result.topPriorities, ...result.quickChips].every(s => typeof s === 'string' && s.trim()));
  return result;
}

test('preset titles, difficulty, days, Jokers and suggested roles', () => {
  const titles = new Set(SPRINT_PRESETS.map(p => p.title));
  assert.equal(titles.size, SPRINT_PRESETS.length);
  for (const title of ['30-Day Daily Java DSA', '4x/Week Gym Consistency',
    '14-Day Local Client Outreach', '7-Day Deep Work Focus']) assert.ok(titles.has(title));
  for (const p of SPRINT_PRESETS) {
    assert.ok(p.title.trim() && p.suggested_role.trim());
    assert.ok(['easy', 'steady', 'bold'].includes(p.difficulty));
    assert.ok(Number.isSafeInteger(p.target_days) && p.target_days > 0);
    assert.ok(Number.isSafeInteger(p.jokers_total) && p.jokers_total >= 0);
  }
});

test('empty state offers prompts without inventing work', () => {
  const result = brief({});
  assert.deepEqual(result.topPriorities, []);
  assert.equal(result.streakAlert, null);
  assert.ok(result.quickChips.some(s => /sprint/i.test(s)));
});

test('pending cards are grouped and sensitive payloads stay out of the brief', () => {
  const result = brief({ pendingApprovals: [
    { run_id: '1', preview: 'PRIVATE' }, { status: 'pending', type: 'run_worker' },
    { status: 'rejected' }, { status: 'approved' }
  ], recentRuns: [{ status: 'Failed', result: 'PRIVATE' }] });
  assert.match(result.topPriorities[0], /2 pending approvals/);
  assert.match(result.topPriorities[1], /1 recent run/);
  assert.match(result.quickChips[0], /approval/);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('priorities cap at two and put the most vulnerable streak first', () => {
  const result = brief({ sprints: [sprint, { ...sprint, title: 'Outreach', jokers_remaining: 0 }],
    pendingApprovals: [{}], recentRuns: [{ status: 'Partial' }] });
  assert.equal(result.topPriorities.length, 2);
  assert.match(result.topPriorities[1], /Outreach/);
  assert.match(result.streakAlert, /No Jokers left/);
  assert.ok(result.quickChips.some(s => /runs/.test(s)));
  assert.match(brief({ sprints: [sprint] }).streakAlert, /last Joker/);
});

test('protected absence, recent use after check-in and older usage', () => {
  const protectedSprint = { ...sprint, last_checkin_date: '2026-12-18', jokers_remaining: 0 };
  assert.match(brief({ sprints: [protectedSprint] }).streakAlert, /Last Joker used/);
  const checked = { ...protectedSprint, last_checkin_date: todayDate, last_joker_date: '2026-12-19' };
  assert.match(brief({ sprints: [checked] }).streakAlert, /used recently/);
  assert.equal(brief({ sprints: [{ ...checked, last_joker_date: '2026-12-01' }] }).streakAlert, null);
});

test('checked-in and terminal sprints are excluded from due work', () => {
  const result = brief({ sprints: [{ ...sprint, last_checkin_date: todayDate },
    { ...sprint, status: 'completed' }, { ...sprint, status: 'broken' }],
    recentRuns: [{ status: 'Completed' }] });
  assert.deepEqual(result.topPriorities, []);
  assert.equal(result.streakAlert, null);
  assert.ok(result.quickChips.some(s => /results/.test(s)));
  assert.throws(() => buildDailyBrief({ todayDate: '2026-02-29' }), RangeError);
});
