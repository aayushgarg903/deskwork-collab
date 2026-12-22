import { initFocus, restoreFocus, focusService, categoryFor, scheduleFocus } from './focus.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';

export const today = () => new Date().toLocaleDateString('sv-SE');
const check = (ok, message = 'Invalid personal entry') => {
  if (!ok) throw Error(message);
};
function date(d) {
  check(
    typeof d === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(d) &&
      Number.isFinite(Date.parse(d)) &&
      new Date(d).toISOString().startsWith(d),
    'Invalid date',
  );
  return d;
}
export const plus = (d, n) =>
  new Date(Date.parse(date(d)) + 86400000 * n).toISOString().slice(0, 10);
const weekday = (d) => (new Date(date(d)).getUTCDay() + 6) % 7;
const days = (d, n) => Array.from({ length: n }, (_, i) => plus(d, i));
const defaults = {
  name: 'Aayush',
  height: '6\'4"',
  weight_kg: 85,
  diet: 'vegetarian',
  no_protein_powder: 1,
  goal: 'hypertrophy / mass gain (arm priority: forearms, biceps, triceps)',
  year_theme: 'STEADY',
  year_number: 2027,
  water_ml: 3500,
  cup_ml: 438,
  calories_kcal: 3500,
  protein_g: 160,
  sleep_hours: 8,
  workouts_per_week: 5,
  reading_pages: 20,
  milestones: '',
  look: '{}',
};
export const presets = [
  ['Banana & Raw Rolled-Oat Shake', 1150, 32],
  ['Pumpkin Seeds (3 tbsp)', 170, 9],
  ['Paneer & Roti Meal'],
  ['Dal Chawal + Curd'],
  ['Roasted Chana / Sprouts'],
  ['Peanut Butter Toast'],
];
export const pillars = 'Mind Work Money Family Health Fun Growth Friends'.split(
  ' ',
);
const schema = {
  profile: 'personal_profile ' + Object.keys(defaults).join(' '),
  widgets: 'widget_preferences layout',
  water: 'water_logs amount_ml date_key logged_at note',
  meals:
    'meal_logs name calories protein_g carbs_g fats_g meal_type date_key logged_at',
  essentials: 'daily_essentials title',
  essentialLogs: 'essential_logs essential_id date_key',
  recovery:
    'recovery_logs date_key sleep_hours bedtime wake_time mood_score energy_score focus_score stress_score soreness_score is_rest_day wind_down_done stretch updated_at',
  workouts:
    'workout_sessions date_key title split_type duration_min intensity_rpe exercises_json notes created_at',
  top3: 'daily_top3 date_key slot text is_completed',
  habits: 'daily_habits title habit_of_week',
  habitLogs: 'habit_logs habit_id date_key',
  books: 'reading_books title target active',
  reading: 'reading_logs book_id date_key pages',
  streaks:
    'avoidance_streaks title start_date current_days best_days use_joker_shield last_slipped_at previous',
  journal: 'journal_entries date_key one_line_text gratitude_note updated_at',
  'life-wheel': 'life_wheel_scores date_key pillar score',
  mindmap:
    'mind_map_nodes parent_id title status progress_pct target_metric linked_route',
  custom: 'custom_logs date_key category label value unit notes',
  calendar:
    'calendar_items title item_type color_group date_key start_time end_time recurrence recurrence_days_json is_completed linked_ref notes created_at',
  occurrences: 'calendar_occurrences calendar_id date_key is_completed',
};
schema.recovery += ' notes';
const numeric =
  'weight_kg no_protein_powder year_number water_ml cup_ml calories_kcal protein_g sleep_hours workouts_per_week reading_pages amount_ml calories carbs_g fats_g is_rest_day wind_down_done stretch duration_min intensity_rpe slot is_completed habit_of_week target active pages current_days best_days use_joker_shield score progress_pct'.split(
    ' ',
  );
const number = (k) => numeric.includes(k) || k.endsWith('_score');
const unique = {
  recovery: 'date_key',
  journal: 'date_key',
  top3: 'date_key,slot',
  reading: 'date_key,book_id',
  habitLogs: 'date_key,habit_id',
  essentialLogs: 'date_key,essential_id',
  occurrences: 'date_key,calendar_id',
  'life-wheel': 'date_key,pillar',
};
const keys = Object.keys(schema);
const time = (n) =>
  String(Math.floor(n / 60)).padStart(2, '0') +
  ':' +
  String(n % 60).padStart(2, '0');
export function parseDump(text, d = today()) {
  date(d);
  check(typeof text === 'string' && text.length <= 8000);
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const names = [
        ...line.matchAll(
          /\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi,
        ),
      ].map((m) => weekdays.indexOf(m[0].slice(0, 3).toLowerCase()));
      const clock = line.match(
        /\b(\d{1,2})(?::(\d\d))?\s*(am|pm)\b|\b(\d\d):(\d\d)\b/i,
      );
      if (clock)
        check(
          clock[4]
            ? +clock[4] < 24 && +clock[5] < 60
            : +clock[1] >= 1 && +clock[1] <= 12 && Number(clock[2] || 0) < 60,
          'Invalid time',
        );
      const minutes = clock
        ? clock[4]
          ? +clock[4] * 60 + +clock[5]
          : ((+clock[1] % 12) + (/pm/i.test(clock[3]) ? 12 : 0)) * 60 +
            Number(clock[2] || 0)
        : null;
      check(minutes === null || minutes < 1440, 'Invalid time');
      const recurring = /\bevery\b/i.test(line);
      const when =
        line.match(/\b\d{4}-\d\d-\d\d\b/)?.[0] ||
        plus(
          d,
          /tomorrow/i.test(line)
            ? 1
            : names.length && !recurring
              ? (names[0] - weekday(d) + 7) % 7
              : 0,
        );
      return {
        title:
          line
            .replace(clock?.[0] || '', '')
            .replace(
              /\b(today|tomorrow|every|daily|weekdays|mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)?|at)\b|\d{4}-\d\d-\d\d/gi,
              '',
            )
            .trim() || line,
        date_key: date(when),
        item_type: /gym|workout/i.test(line)
          ? 'workout'
          : clock
            ? 'event'
            : 'task',
        start_time: clock ? time(minutes) : null,
        end_time: clock ? time(Math.min(1439, minutes + 30)) : null,
        recurrence: /daily|every day/i.test(line)
          ? 'daily'
          : /weekdays/i.test(line)
            ? 'weekdays'
            : recurring && names.length
              ? 'weekly'
              : 'none',
        recurrence_days_json: JSON.stringify(names),
      };
    });
}

// Lead storage is optional. Never run schema SQL from a snapshot.
function restoreLeads(db, source) {
  const count = source.prepare(
    "SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN ('leads','lead_events')",
  ).get().n;
  if (!count) return;
  if (count !== 2) throw Error('Incomplete lead backup');

  db.exec('DELETE FROM lead_events; DELETE FROM leads');
  for (const table of ['leads', 'lead_events']) {
    const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map(c => c.name);
    const saved = source.prepare('PRAGMA table_info(' + table + ')').all();
    if (saved.length !== columns.length || saved.some(c => !columns.includes(c.name)))
      throw Error('Incompatible lead backup');
    const names = columns.map(c => '"' + c.replaceAll('"', '""') + '"').join(',');
    const insert = db.prepare(`INSERT INTO ${table} (${names}) VALUES (${columns.map(() => '?')})`);
    for (const row of source.prepare(`SELECT * FROM ${table}`).iterate())
      insert.run(...columns.map(c => row[c]));
  }
}

export function personalOs(db, dir, work = () => ({ sprints: [] }), now = Date.now) {
  initFocus(db, dir);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const query = (sql, ...a) => db.prepare(sql).all(...a);
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const fields = {},
    table = {};
  for (const key of keys) {
    const [name, ...cols] = schema[key].split(' ');
    fields[key] = cols;
    table[key] = name;
    db.exec(
      'CREATE TABLE IF NOT EXISTS ' +
        name +
        ' (id TEXT PRIMARY KEY,' +
        cols.map((k) => k + (number(k) ? ' REAL' : ' TEXT')).join(',') +
        (unique[key] ? ', UNIQUE(' + unique[key] + ')' : '') +
        ')',
    );
  }
  const rows = (k) => query('SELECT * FROM ' + table[k]);
  const get = (k, id) =>
    query('SELECT * FROM ' + table[k] + ' WHERE id=?', id)[0];
  function save(k, b) {
    const id = b.id || randomUUID(),
      cols = fields[k].filter((c) => b[c] !== undefined);
    check(cols.length && typeof id === 'string' && id.length <= 100);
    const args = cols.map((c) => {
      const v = b[c];
      if (c.endsWith('_json') || ['layout', 'look', 'previous'].includes(c)) {
        const value = typeof v === 'string' ? JSON.parse(v) : v;
        check(value && typeof value === 'object');
        return JSON.stringify(value);
      }
      if (c === 'date_key' || c === 'start_date') return date(v);
      if (v == null || v === '') return null;
      if (number(c)) {
        const n = Number(v);
        check(
          Number.isFinite(n) &&
            (n >= 0 || (k === 'occurrences' && n === -1)) &&
            n <= 1e7,
          'Invalid ' + c,
        );
        if (c.endsWith('_score') || ['score', 'intensity_rpe'].includes(c))
          check(n >= 1 && n <= 10);
        if (
          k !== 'occurrences' &&
          [
            'is_completed',
            'active',
            'wind_down_done',
            'stretch',
            'habit_of_week',
            'is_rest_day',
            'use_joker_shield',
          ].includes(c)
        )
          check([0, 1].includes(n));
        if (
          [
            'year_number',
            'reading_pages',
            'workouts_per_week',
            'cup_ml',
            'water_ml',
            'amount_ml',
            'pages',
            'slot',
          ].includes(c)
        )
          check(Number.isInteger(n));
        if (c === 'sleep_hours') check(n <= 24);
        if (c === 'progress_pct') check(n <= 100);
        if (k === 'profile' || c === 'amount_ml') check(n > 0);
        return n;
      }
      check(typeof v === 'string' && v.length <= 4000);
      if (['start_time', 'end_time', 'bedtime', 'wake_time'].includes(c))
        check(/^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Invalid time');
      return v;
    });
    run(
      'INSERT INTO ' +
        table[k] +
        ' (id,' +
        cols.join(',') +
        ') VALUES (?' +
        ',?'.repeat(cols.length) +
        ') ON CONFLICT(id) DO UPDATE SET ' +
        cols.map((c) => c + '=excluded.' + c).join(','),
      id,
      ...args,
    );
    return get(k, id);
  }
  atomic(() => {
    if (!get('profile', 'self')) {
      save('profile', { id: 'self', ...defaults });
      save('widgets', { id: 'self', layout: [] });
      for (const title of [
        'Banana & raw rolled-oat shake',
        'Pumpkin seeds (2–4 tbsp)',
        'Paneer / Dal protein meal',
        'Pre-workout carb meal',
      ])
        save('essentials', { title });
      const root = save('mindmap', {
        title: "Aayush's 2027 Focus",
        status: 'active',
      });
      [
        'Workouts & Physique',
        'Deskwork & SaaS',
        'Java DSA & Career',
        'Finance & Income',
        'Personal & Growth',
      ].forEach((title, i) =>
        save('mindmap', {
          title,
          parent_id: root.id,
          status: 'open',
          linked_route: ['life', 'workflows', 'calendar', 'clients', 'life'][i],
        }),
      );
      if (!rows('calendar').length)
        for (const [label, start_time, end_time] of [
          ['Morning', '11:30', '12:00'],
          ['Evening', '17:30', '18:00'],
          ['Night', '20:30', '21:00'],
        ])
          save('calendar', {
            title: 'Solve 1 DSA problem on Take You Forward (' + label + ')',
            date_key: today(),
            start_time,
            end_time,
            item_type: 'dsa',
            recurrence: 'daily',
            created_at: new Date().toISOString(),
          });
    }
  });
  function calendar(d, view = 'day') {
    const list = rows('calendar'),
      marks = new Map(
        rows('occurrences').map((r) => [
          r.calendar_id + r.date_key,
          r.is_completed,
        ]),
      );
    const dates =
      view === 'week'
        ? days(plus(d, -weekday(d)), 7)
        : view === 'month'
          ? days(
              d.slice(0, 8) + '01',
              new Date(
                Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0),
              ).getUTCDate(),
            )
          : [d];
    return dates
      .flatMap((day) =>
        list
          .filter((r) => {
            if (day < r.date_key || marks.get(r.id + day) === -1) return false;
            const week = JSON.parse(r.recurrence_days_json || '[]');
            return (
              r.recurrence === 'daily' ||
              (r.recurrence === 'weekdays'
                ? weekday(day) < 5
                : r.recurrence === 'weekly'
                  ? (week.length ? week : [weekday(r.date_key)]).includes(
                      weekday(day),
                    )
                  : day === r.date_key)
            );
          })
          .map((r) => ({
            ...r,
            origin: r.date_key,
            date_key: day,
            is_completed:
              r.recurrence === 'none'
                ? r.is_completed
                : marks.get(r.id + day) || 0,
          })),
      )
      .sort((a, b) =>
        (a.date_key + (a.start_time || '')).localeCompare(
          b.date_key + (b.start_time || ''),
        ),
      );
  }
  // Stable per occurrence, including when the user reopens a calendar checkbox.
  const sessionKey = (block) => 'plan-' + block.id + '-' + block.date_key;
  function moveOptions(id, from) {
    const source = calendar(from).find((x) => x.id === id);
    check(source && ['workout', 'task'].includes(source.item_type) && !source.is_completed,
      'Choose an open task or workout');
    const training = source.item_type === 'workout';
    if (training)
      check(!get('workouts', sessionKey(source)) &&
        !(source.linked_ref && get('workouts', source.linked_ref)),
        'A logged session cannot be moved here');

    // Match the calendar grid's half-hour default. Untimed items have no time conflict.
    const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const end = (x) => x.end_time ? minutes(x.end_time) : minutes(x.start_time) + 30;
    // A previously moved occurrence carries the original series ID.
    const series = source.linked_ref || id;
    const first = from < today() ? today() : plus(from, 1);
    const choices = days(first, 7).map((day) => {
      const blocks = calendar(day);
      let reason = '';
      if (training && get('recovery', day)?.is_rest_day) reason = 'Rest day';
      else if (blocks.some((x) => x.id === series || x.linked_ref === series))
        reason = 'Already scheduled';
      else if (source.start_time && blocks.some((x) => x.start_time &&
        minutes(x.start_time) < end(source) && minutes(source.start_time) < end(x)))
        reason = 'Time conflict';
      return { day, reason };
    });
    const { title, start_time, end_time, item_type, recurrence } = source;
    return { title, start_time, end_time, choices,
      version: JSON.stringify([title, start_time, end_time, item_type, recurrence, source.origin]) };
  }
  function weeklyReview(d) {
    const start = plus(d, -weekday(d));
    const observed = days(start, 7).filter((day) => day <= today());
    check(observed.length, 'This week has not started yet');
    function period(first) {
      const dates = days(first, observed.length);
      const entries = (k) => query(
        'SELECT * FROM ' + table[k] + ' WHERE date_key BETWEEN ? AND ? ORDER BY date_key',
        first, dates.at(-1),
      );
      const tasks = calendar(first, 'week').filter((x) =>
        dates.includes(x.date_key) && x.item_type === 'task');
      const priorities = entries('top3').filter((x) => x.text?.trim());
      const completion = (items) => ({
        done: items.filter((x) => x.is_completed).length, total: items.length,
      });
      const workouts = entries('workouts');
      const timed = workouts.filter((x) => x.duration_min != null);
      const sleep = entries('recovery').filter((x) => x.sleep_hours != null);
      const sum = (items, key) => items.reduce((n, x) => n + x[key], 0);
      const water = entries('water');
      const dayCount = (items) => new Set(items.map((x) => x.date_key)).size;
      return {
        first, last: dates.at(-1), tasks: completion(tasks),
        priorities: completion(priorities),
        unfinished: priorities.filter((x) => !x.is_completed),
        sessions: workouts.length, trainingDays: dayCount(workouts),
        minutes: timed.length ? sum(timed, 'duration_min') : null,
        timed: timed.length,
        sleep: sleep.length ? sum(sleep, 'sleep_hours') / sleep.length : null,
        nights: sleep.length,
        water: water.length ? sum(water, 'amount_ml') / dayCount(water) : null,
        waterDays: dayCount(water),
        habitDays: dayCount(entries('habitLogs')),
      };
    }
    return { current: period(start), previous: period(plus(start, -7)) };
  }
  function copyPriority(body) {
    const source = get('top3', body.source);
    check(source?.text?.trim() && source.text === body.text && !source.is_completed,
      'Priority changed. Reopen the weekly review.');
    const to = date(body.to);
    check(to > source.date_key && to >= today(), 'Choose a later day, today or later');
    const slots = [1, 2, 3].map((slot) => get('top3', to + ':' + slot));
    const normalize = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();
    check(!slots.some((x) => x?.text && normalize(x.text) === normalize(source.text)),
      'This priority is already on that day');
    const slot = slots.findIndex((x) => !x?.text?.trim()) + 1;
    check(slot, 'All three priorities are filled. Choose another day.');
    return mutate('top3', { slot, text: source.text, is_completed: 0 }, to, 'PUT');
  }
  const focus = focusService(db, { now, today, calendar, get, mutate, work });
  function summary(d = today()) {
    const s = {
      date: d,
      profile: get('profile', 'self'),
      widgets: JSON.parse(get('widgets', 'self').layout),
      presets,
      pillars,
    };
    for (const k of keys.slice(2, -2)) s[k] = rows(k);
    for (const row of s.streaks) {
      row.current_days = Math.max(
        0,
        Math.floor(
          (Date.parse(today()) - Date.parse(row.start_date)) / 86400000,
        ),
      );
      row.best_days = Math.max(row.best_days, row.current_days);
    }
    s.week = days(plus(d, -weekday(d)), 7);
    s.nights = days(plus(d, -6), 7);
    s.focus = focus.report(s.week);
    s.calendar = calendar(d, 'week');
    s.month = calendar(d, 'month');
    const logged = new Set(s.workouts.map((w) => w.id));
    for (const block of s.calendar) {
      if (block.item_type !== 'workout') continue;
      const key = sessionKey(block);
      if (logged.has(key)) block.session_id = key;
      else if (logged.has(block.linked_ref)) block.session_id = block.linked_ref;
    }
    // Use expanded occurrences so a moved or completed series affects only its day.
    s.weekPlan = s.week.map((day) => {
      const forDay = (x) => x.date_key === day;
      const blocks = s.calendar.filter(forDay);
      const recovery = s.recovery.find(forDay);
      const sessions = s.workouts.filter(forDay);
      return {
        day,
        openTasks: blocks.filter((x) => x.item_type === 'task' && !x.is_completed).length,
        planned: blocks.filter((x) => x.item_type === 'workout' && !x.is_completed).length,
        sessions: sessions.length,
        habitsDone: s.habitLogs.filter(forDay).length || null,
        sleep: recovery?.sleep_hours ?? null,
        restDay: !!recovery?.is_rest_day,
      };
    });
    const on = (k) => s[k].filter((r) => r.date_key === d),
      p = s.profile;
    const sum = (k, c) => on(k).reduce((n, r) => n + (r[c] || 0), 0);
    const ml = sum('water', 'amount_ml'),
      now = new Date(),
      hour = now.getHours() + now.getMinutes() / 60;
    s.waterAdvice = {
      logged: ml || null,
      target: p.water_ml,
      remaining: Math.max(0, p.water_ml - ml),
      pace: !ml
        ? 'Not logged yet'
        : ml >= p.water_ml
          ? 'met'
          : ml < p.water_ml * Math.max(0, (hour - 7) / 15)
            ? 'behind'
            : 'on_track',
    };
    const gap = (c, t) =>
      on('meals').some((r) => r[c] != null)
        ? Math.max(0, p[t] - sum('meals', c))
        : null;
    s.nutritionAdvice = {
      kcalGap: gap('calories', 'calories_kcal'),
      proteinGap: gap('protein_g', 'protein_g'),
      hour: Math.floor(hour),
      suggestions: presets.map((r) => r[0]),
    };
    const sleep = s.recovery.filter(
      (r) => s.nights.includes(r.date_key) && r.sleep_hours != null,
    );
    let consecutive = 0;
    const trained = new Set(s.workouts.map((w) => w.date_key));
    while (trained.has(plus(d, -consecutive))) consecutive++;
    const r = on('recovery')[0] || {};
    s.restAdvice = {
      sleep: r.sleep_hours,
      energy: r.energy_score,
      soreness: r.soreness_score,
      average: sleep.length
        ? sleep.reduce((n, r) => n + r.sleep_hours, 0) / sleep.length
        : null,
      consecutive,
      rest: !!(
        r.is_rest_day ||
        (r.sleep_hours != null && r.sleep_hours < p.sleep_hours) ||
        (r.energy_score != null && r.energy_score <= 4) ||
        r.soreness_score >= 7 ||
        consecutive >= 5
      ),
    };
    const pending = (x) => !x.is_completed && x.item_type === 'task';
    s.upcoming = [
      ...calendar(d),
      ...days(plus(d, 1), 7).flatMap((day) => calendar(day)),
    ]
      .filter(
        (x) =>
          x.start_time &&
          !x.is_completed &&
          (d !== today() || new Date(x.date_key + 'T' + x.start_time) > now),
      )
      .slice(0, 3);
    const next = s.upcoming[0];
    s.workSummary = {
      ...work(),
      tasks: calendar(d).filter(pending),
      overdue: rows('calendar').filter(
        (x) => pending(x) && x.date_key < d && x.recurrence === 'none',
      ),
      next,
      minutes: next
        ? Math.ceil(
            (new Date(next.date_key + 'T' + next.start_time) - now) / 60000,
          )
        : null,
      top3: on('top3'),
    };
    s.activity = {};
    for (const x of [
      ...s.recovery,
      ...s.habitLogs,
      ...s.workouts,
      ...rows('occurrences').filter(
        (x) =>
          x.is_completed === 1 &&
          get('calendar', x.calendar_id)?.item_type === 'dsa',
      ),
    ])
      s.activity[x.date_key] = (s.activity[x.date_key] || 0) + 1;
    return s;
  }
  function mutate(k, b, d, method, id, action) {
    const old = id ? get(k, id) : null;
    if (id) check(old, 'Entry not found');
    b = { ...b };
    delete b.id;
    const now = new Date().toISOString();
    if (method === 'DELETE') {
      check(id && !['profile', 'widgets'].includes(k));
      if (k === 'workouts')
        run(
          "DELETE FROM calendar_items WHERE linked_ref=? AND item_type='workout'",
          id,
        );
      if (k === 'mindmap')
        check(
          old.parent_id && !rows(k).some((x) => x.parent_id === id),
          'Remove child nodes first',
        );
      if (k === 'habits' || k === 'essentials' || k === 'calendar')
        run(
          'DELETE FROM ' +
            {
              habits: 'habit_logs WHERE habit_id',
              essentials: 'essential_logs WHERE essential_id',
              calendar: 'calendar_occurrences WHERE calendar_id',
            }[k] +
            '=?',
          id,
        );
      run('DELETE FROM ' + table[k] + ' WHERE id=?', id);
      return { deleted: id };
    }
    if (action === 'undo' && k === 'water') {
      const last = rows(k)
        .filter((x) => x.date_key === d)
        .at(-1);
      check(last, 'Nothing to undo');
      return mutate(k, {}, d, 'DELETE', last.id);
    }
    if (action === 'toggle') {
      check(old);
      if (k === 'calendar' && old.recurrence === 'none')
        return save(k, { id, is_completed: !old.is_completed });
      if (k === 'calendar')
        check(
          calendar(d).some((r) => r.id === id),
          'No matching occurrence',
        );
      const [log, col] =
        {
          calendar: ['occurrences', 'calendar_id'],
          habits: ['habitLogs', 'habit_id'],
          essentials: ['essentialLogs', 'essential_id'],
        }[k] || [];
      check(log);
      const key = id + ':' + d;
      if (get(log, key)) return mutate(log, {}, d, 'DELETE', key);
      return save(log, { id: key, date_key: d, [col]: id, is_completed: 1 });
    }
    if (action === 'slip' || action === 'undo') {
      check(old && k === 'streaks');
      if (action === 'undo') {
        check(
          old.previous && JSON.parse(old.previous).start_date,
          'Nothing to undo',
        );
        return save(k, { ...JSON.parse(old.previous), id, previous: '{}' });
      }
      const {
        start_date,
        best_days,
        current_days,
        last_slipped_at,
        use_joker_shield,
      } = old;
      const previous = {
        start_date,
        best_days,
        current_days,
        last_slipped_at,
        use_joker_shield,
      };
      if (use_joker_shield)
        return save(k, {
          id,
          previous,
          use_joker_shield: 0,
          last_slipped_at: now,
        });
      return save(k, {
        id,
        start_date: today(),
        current_days: 0,
        best_days: Math.max(
          best_days,
          Math.floor((Date.parse(today()) - Date.parse(start_date)) / 86400000),
        ),
        last_slipped_at: now,
        previous,
      });
    }
    check(!action);
    if (k === 'widgets') {
      const layout = b.layout ?? b;
      check(
        Array.isArray(layout) &&
          layout.every(
            (x) => typeof x.key === 'string' && typeof x.hidden === 'boolean',
          ),
      );
      return save(k, { id: 'self', layout });
    }
    if (k === 'profile') {
      const p = {
        ...get(k, 'self'),
        ...b,
        id: 'self',
        diet: 'vegetarian',
        no_protein_powder: 1,
      };
      check(
        Object.keys(defaults).every(
          (c) => c === 'milestones' || (p[c] != null && String(p[c]).trim()),
        ) &&
          +p.year_number >= 1900 &&
          +p.year_number <= 2200,
      );
      return save(k, p);
    }
    if (fields[k].includes('date_key')) b.date_key = d;
    if (k === 'journal' || k === 'recovery') {
      id = d;
      b.updated_at = now;
    }
    if (k === 'top3') {
      check([1, 2, 3].includes(+b.slot));
      id = d + ':' + b.slot;
    }
    if (k === 'life-wheel') {
      if (b.scores)
        return Object.entries(b.scores).map(([pillar, score]) =>
          mutate(k, { pillar, score }, d, method),
        );
      check(pillars.includes(b.pillar) && b.score);
      id = d + ':' + b.pillar;
    }
    if (k === 'water' || k === 'meals') b.logged_at = old?.logged_at || now;
    if (k === 'water')
      check(
        +(Object.hasOwn(b, 'amount_ml') ? b.amount_ml : old?.amount_ml) > 0,
      );
    if (k === 'meals') {
      if (b.vegetarian === false || b.vegetarian === 0)
        throw Error('Vegetarian meals only');
      const name = Object.hasOwn(b, 'name') ? b.name : old?.name;
      check(
        name?.trim() &&
          !/\b(beef|steak|chicken|eggs?|pork|fish|meat|turkey|salmon|tuna|prawns?|shrimp|lamb|mutton|gelatin|bacon|ham|whey|casein|seafood|duck|goat|collagen)\b|protein[\s_-]*(powder|isolate|concentrate|supplement)/i.test(
            name,
          ),
        'Use a whole-food vegetarian meal',
      );
    }
    if (k === 'habits' && +b.habit_of_week)
      run('UPDATE daily_habits SET habit_of_week=0');
    if (k === 'reading') {
      if (b.title) {
        if (+b.target <= 0) throw Error('Invalid target');
        run('UPDATE reading_books SET active=0');
        const book = save('books', {
          id: rows('books').find((x) => x.title === b.title)?.id,
          title: b.title,
          target: b.target || null,
          active: 1,
        });
        if (b.pages == null) return book;
        b.book_id = book.id;
      }
      b.book_id =
        b.book_id || rows('books').find((x) => x.active)?.id || 'general';
      id = d + ':' + b.book_id;
      if (b.delta != null)
        b.pages = Math.max(0, (get(k, id)?.pages || 0) + Number(b.delta));
      check(Number.isInteger(+b.pages) && b.pages !== null);
    }
    if (k === 'streaks') {
      delete b.previous;
      delete b.last_slipped_at;
      b.start_date = b.start_date || old?.start_date || d;
      b.current_days = Math.max(
        0,
        Math.floor((Date.parse(today()) - Date.parse(b.start_date)) / 86400000),
      );
      b.best_days = Math.max(old?.best_days || 0, b.current_days);
    }
    if (k === 'mindmap') {
      if (old) delete b.parent_id;
      else check(b.parent_id, 'Choose a parent');
      check(
        ['open', 'active', 'done'].includes(b.status || old?.status || 'open'),
      );
      if (b.parent_id) check(!old && get(k, b.parent_id));
    }
    if (k === 'workouts') {
      if (old?.id.startsWith('plan-'))
        check(old.date_key === d, 'A planned session stays on its original day');
      if (Object.hasOwn(b, 'plan_id')) {
        check(method === 'POST' && !id && !b.schedule && b.date_key <= today(),
          'Select a past or current workout without a second schedule');
        const block = calendar(d).find((x) => x.id === b.plan_id);
        check(block?.item_type === 'workout', 'Workout no longer scheduled on this day');
        id = sessionKey(block);
        check(!get('workouts', id) && !(block.linked_ref && get('workouts', block.linked_ref)),
          'Session already logged. Refresh to edit it.');
        // The enclosing transaction also rolls back this mark if the log fails validation.
        if (!block.is_completed)
          mutate('calendar', {}, d, 'POST', block.id, 'toggle');
      }
      const ex = b.exercises_json ?? old?.exercises_json ?? [];
      b.exercises_json = typeof ex === 'string' ? JSON.parse(ex) : ex;
      check(
        Array.isArray(b.exercises_json) &&
          b.exercises_json.every(
            (x) =>
              typeof x.name === 'string' &&
              x.name.trim() &&
              [
                'forearms',
                'biceps',
                'triceps',
                'chest',
                'back',
                'shoulders',
                'legs',
                'other',
              ].includes(x.muscle_group) &&
              +x.sets > 0 &&
              +x.reps > 0 &&
              Number.isFinite(+x.weight_kg) &&
              +x.weight_kg >= 0,
          ),
        'Check exercise rows',
      );
      b.created_at = old?.created_at || now;
    }
    if (k === 'calendar') {
      if (old && old.recurrence !== 'none' && b.occurrence) {
        const original = date(b.occurrence);
        const mark = old.id + ':' + original;
        check(
          calendar(original).some((x) => x.id === id),
          'Occurrence not found',
        );
        const completed = get('occurrences', mark)?.is_completed || 0;
        save('occurrences', {
          id: mark,
          calendar_id: id,
          date_key: original,
          is_completed: -1,
        });
        return mutate(
          'calendar',
          {
            ...old,
            ...b,
            occurrence: null,
            recurrence: 'none',
            recurrence_days_json: [],
            linked_ref: old.id,
            is_completed: completed,
          },
          d,
          'POST',
        );
      }
      b = {
        item_type: 'task',
        recurrence: 'none',
        is_completed: 0,
        ...old,
        ...b,
        created_at: old?.created_at || now,
      };
      check(
        'task event workout meal dsa client habit'
          .split(' ')
          .includes(b.item_type) &&
          ['none', 'daily', 'weekdays', 'weekly'].includes(b.recurrence),
      );
      check(
        !b.end_time || (b.start_time && b.end_time > b.start_time),
        'End must follow start',
      );
      const week =
        typeof b.recurrence_days_json === 'string'
          ? JSON.parse(b.recurrence_days_json)
          : b.recurrence_days_json || [];
      check(
        Array.isArray(week) &&
          week.every((x) => Number.isInteger(x) && x >= 0 && x <= 6),
      );
      b.recurrence_days_json = week;
    }
    if (fields[k].includes('title'))
      check((b.title ?? old?.title)?.trim(), 'Title required');
    if (k === 'custom') check((b.label ?? old?.label)?.trim());
    const result = save(k, { ...b, id });
    if (k === 'workouts' && old)
      run(
        'UPDATE calendar_items SET date_key=?,title=? WHERE linked_ref=? AND item_type=?',
        d,
        result.title,
        id,
        'workout',
      );
    if (k === 'workouts' && b.schedule)
      mutate(
        'calendar',
        {
          title: result.title,
          item_type: 'workout',
          start_time: b.schedule,
          linked_ref: result.id,
          is_completed: 1,
        },
        d,
        'POST',
      );
    return result;
  }
  const folder = path.join(dir, 'snapshots');
  const snapshots = () =>
    fs.existsSync(folder)
      ? fs
          .readdirSync(folder)
          .filter((f) => /^\d{13}\.sqlite$/.test(f))
          .sort()
          .reverse()
      : [];
  async function snapshot() {
    fs.mkdirSync(folder, { recursive: true });
    const stamp = Math.max(
      Date.now(),
      Number(snapshots()[0]?.split('.')[0] || 0) + 1,
    );
    const file = stamp + '.sqlite',
      dest = path.join(folder, file);
    await backup(db, dest + '.partial');
    fs.renameSync(dest + '.partial', dest);
    return { file, timestamp: new Date(+file.split('.')[0]).toISOString() };
  }
  async function request(url, method = 'GET', body = {}) {
    const u = new URL(url, 'http://localhost'),
      q = u.searchParams;
    const [k, key, action, ...extra] = u.pathname
      .replace(/^\/api\/(personal\/)?/, '')
      .split('/');
    check(!extra.length && body && typeof body === 'object');
    if (k === 'water' && key === 'undo' && method === 'POST')
      return atomic(() =>
        mutate(k, body, date(body.date_key || today()), method, null, 'undo'),
      );
    const id = key || body.id || q.get('id'),
      d = date(body.date_key || q.get('date') || today());
    if (k === 'focus') {
      if (method === 'GET' && !key) return focus.report(days(plus(d, -weekday(d)), 7));
      check(method === 'POST' && key && !action);
      return atomic(() => focus.change(key, body, d));
    }
    if (k === 'weekly-review' && method === 'GET') return weeklyReview(d);
    if (k === 'top3' && key === 'copy') {
      check(method === 'POST');
      return atomic(() => copyPriority(body));
    }
    if (k === 'calendar' && action === 'move') {
      if (method === 'GET') return moveOptions(id, d);
      check(method === 'POST');
      return atomic(() => {
        const options = moveOptions(id, d);
        check(body.version === options.version, 'Plan changed. Review the new schedule.');
        const choice = options.choices.find((x) => x.day === body.to);
        check(choice && !choice.reason, choice?.reason || 'Choose an available date');
        return mutate('calendar', { occurrence: d }, choice.day, 'PUT', id);
      });
    }
    if (k === 'backup') {
      if (method === 'GET') {
        const files = snapshots();
        return {
          files,
          timestamp: files[0]
            ? new Date(Number(files[0].split('.')[0])).toISOString()
            : null,
        };
      }
      check(method === 'POST');
      if (!key) return snapshot();
      check(
        ['restore', 'recover'].includes(key) &&
          snapshots().includes(body.file) &&
          body.confirm === body.file,
      );
      await snapshot();
      const location = path.join(folder, body.file);
      check(
        fs.lstatSync(location).isFile() && fs.statSync(location).nlink === 1,
      );
      const source = new DatabaseSync(location, { readOnly: true });
      try {
        check(
          source.prepare('PRAGMA integrity_check').get().integrity_check ===
            'ok',
        );
        if (key === 'recover') {
          const recovered = fs.mkdtempSync(path.join(dir, 'recovered-'));
          await backup(source, path.join(recovered, 'workspace.sqlite'));
          return { recovered };
        }
        atomic(() => {
          check(!focus.active(), 'Finish or cancel the active focus timer before restoring');
          restoreFocus(db, source);
          restoreLeads(db, source);
          for (const k of keys) {
            const records = source.prepare('SELECT * FROM ' + table[k]).all();
            run('DELETE FROM ' + table[k]);
            for (const row of records)
              run(
                'INSERT INTO ' +
                  table[k] +
                  ' VALUES (?' +
                  ',?'.repeat(fields[k].length) +
                  ')',
                row.id,
                ...fields[k].map((c) => row[c]),
              );
          }
        });
      } finally {
        source.close();
      }
      return { restored: body.file };
    }
    if (k === 'summary' && method === 'GET') return summary(d);
    if (k === 'brain-dump' && method === 'POST') {
      const estimates = focus.report(days(d, 7)).estimates;
      const lines = body.text.split('\n').map((line) => line.trim()).filter(Boolean);
      return parseDump(body.text, d).map((block, i) => scheduleFocus(block, lines[i], estimates));
    }
    check(
      keys.includes(k) &&
        !['books', 'occurrences', 'habitLogs', 'essentialLogs'].includes(k),
    );
    if (method === 'GET') {
      if (k === 'calendar')
        check(
          ['day', 'week', 'month'].includes(q.get('view') || 'day'),
          'Unknown calendar view',
        );
      if (k === 'profile' || k === 'widgets') return get(k, 'self');
      if (k === 'calendar') return calendar(d, q.get('view') || 'day');
      if (id) return get(k, id) || null;
      return rows(k).filter(
        (r) => !q.has('date') || !r.date_key || r.date_key === d,
      );
    }
    check(['POST', 'PUT', 'DELETE'].includes(method));
    return atomic(() => mutate(k, body, d, method, id, action));
  }
  // Called only inside the advisor's action + feedback transaction.
  function planAction(action, title, duration) {
    check(db.isTransaction);
    const day = today();
    if (action === 'add_top3') {
      const slots = [1, 2, 3].map((slot) => get('top3', day + ':' + slot));
      check(!slots.some((x) => x?.text === title), 'Already in Top 3');
      const slot = slots.findIndex((x) => !x?.text?.trim()) + 1;
      check(slot, 'Top 3 is full. Free a slot first.');
      return mutate('top3', { slot, text: title, is_completed: 0 }, day, 'PUT');
    }
    check(action === 'schedule_calendar');
    const now = new Date();
    const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    for (const date of days(day, 7)) {
      const items = calendar(date).filter((x) => x.start_time);
      for (let start = 540; start + duration <= 1200; start += 15) {
        if (date === day && start <= now.getHours() * 60 + now.getMinutes()) continue;
        if (items.some((x) => minutes(x.start_time) < start + duration &&
          (x.end_time ? minutes(x.end_time) : minutes(x.start_time) + 30) > start)) continue;
        return mutate('calendar', { title, item_type: 'task', start_time: time(start),
          end_time: time(start + duration) }, date, 'POST');
      }
    }
    throw Error('No free daytime slot in the next seven days');
  }
  return { request, summary, calendar, planAction };
}

export function personalAnswer(message, s) {
  const {
    waterAdvice: w,
    nutritionAdvice: n,
    restAdvice: r,
    workSummary: a,
  } = s;
  const note =
    '\nGeneral wellness feedback from your Deskwork logs — not medical advice.';
  const preview = (route, body, text) => ({ text, confirm: { route, body } });
  if (/^(?:how long|how much time|focus (?:stats|report|summary))/i.test(message) &&
      /focus|dsa|dine\s*flow|college|client sites/i.test(message)) {
    const estimates = Object.entries(s.focus.estimates).map(([name, value]) => name + ' · ' + value + ' min');
    const totals = s.focus.totals.map((x) => x.category + ' · ' +
      (x.elapsed / 60000).toFixed(1) + ' min actual / ' + x.planned + ' min planned');
    return { text: 'Focus this week · ' + (totals.join(', ') || 'Not logged yet') +
      '\nTypical durations · ' + (estimates.join(', ') || 'Finish two sessions of at least one minute in a category.') };
  }
  if (/^(add|schedule|plan) .+/i.test(message) &&
      !/(worker|workflow|script|pitch|agent|server|send|email|file|folder|code|run |execute|build|generate|deploy)/i.test(message)) {
    const raw = message.replace(/^(add|schedule|plan) (?:to my list:? )?/i, '');
    const block = parseDump(raw, s.date)[0];
    const category = block && categoryFor(block.title, block.item_type);
    const site = /client|site/i.test(message);
    if (block && (!site || (block.start_time && category === 'Client sites')) &&
        (/^add /i.test(message) || (block.start_time && category !== 'Other'))) {
      const body = scheduleFocus(block, raw, s.focus?.estimates);
      if (category === 'DSA' && body.start_time) body.item_type = 'dsa';
      if (category === 'Client sites') body.item_type = 'client';
      const times = body.start_time ? ' · ' + body.start_time + '–' + body.end_time : '';
      const learned = body.start_time && s.focus?.estimates[category] &&
        !/\d+\s*(min|hour|hr)/i.test(raw);
      return preview('calendar', body, 'Add ' + body.title + ' · ' + body.date_key + times +
        (learned ? ' (typical ' + category + ' focus time)' : '') + '?');
    }
  }
  const water = message.match(/drank\s+(\d+)\s*ml/i);
  if (water)
    return preview(
      'water',
      { amount_ml: +water[1] },
      'Log ' + water[1] + ' ml?',
    );
  if (/i had.*(banana|oat).*shake/i.test(message))
    return preview(
      'meals',
      { name: presets[0][0], calories: 1150, protein_g: 32 },
      'Log the vegetarian shake estimate (1150 kcal, 32 g protein)?',
    );
  const slept = message.match(/slept\s+([\d.]+)\s*h/i);
  if (slept)
    return preview(
      'recovery',
      {
        sleep_hours: +slept[1],
        ...(/sore/i.test(message) ? { notes: message } : {}),
      },
      'Save sleep check-in? ' + message,
    );
  if (/^mark .*dsa.*done/i.test(message)) {
    const item = s.calendar.find(
      (x) =>
        x.date_key === s.date &&
        x.item_type === 'dsa' &&
        message
          .toLowerCase()
          .includes(x.title.split('(').pop().replace(')', '').toLowerCase()),
    );
    if (item && !item.is_completed)
      return preview(
        'calendar/' + item.id + '/toggle',
        { date_key: s.date },
        'Complete ' + item.title + '?',
      );
    return { text: 'No matching unfinished DSA reminder.' };
  }
  if (/^(how.*water|water status)/i.test(message))
    return {
      text:
        (w.logged
          ? w.logged +
            ' / ' +
            w.target +
            ' ml · ' +
            w.remaining +
            ' ml remaining · ' +
            w.pace
          : 'Water · Not logged yet') + note,
    };
  if (/^should i eat/i.test(message))
    return {
      text:
        (n.kcalGap == null && n.proteinGap == null
          ? 'Meals · Not logged yet. Log portions first.'
          : 'Remaining against your targets: ' +
            (n.kcalGap ?? 'Not logged yet') +
            ' kcal, ' +
            (n.proteinGap ?? 'Not logged yet') +
            ' g protein.' +
            (n.kcalGap || n.proteinGap
              ? ' Vegetarian options: ' + n.suggestions.join(', ')
              : '')) + note,
    };
  if (/^should i (rest|train)/i.test(message))
    return {
      text:
        'Sleep ' +
        (r.sleep ?? 'Not logged yet') +
        ' · seven-night average ' +
        (r.average?.toFixed(1) ?? 'Not logged yet') +
        ' · energy ' +
        (r.energy ?? 'Not logged yet') +
        ' · soreness ' +
        (r.soreness ?? 'Not logged yet') +
        ' · consecutive training days ' +
        r.consecutive +
        '. ' +
        (r.rest
          ? 'Consider a lighter day.'
          : r.sleep == null || r.energy == null || r.soreness == null
            ? 'Add a recovery check-in first.'
            : 'No rest flag in these logs. Follow your plan if comfortable.') +
        note,
    };
  if (/^what (work is left|did i miss)/i.test(message))
    return {
      text: [
        ...a.overdue.map((x) => 'Overdue · ' + x.title),
        ...a.tasks.map((x) => x.title),
        ...a.top3.filter((x) => !x.is_completed).map((x) => x.text),
        ...a.sprints
          .filter((x) => x.last_checkin_date !== s.date)
          .map(
            (x) =>
              'Sprint · ' + x.title + ' · ' + x.jokers_remaining + ' Jokers',
          ),
        a.next ? 'Next · ' + a.next.title + ' in ' + a.minutes + ' min' : '',
        a.approvals +
          ' approvals · ' +
          a.failures +
          ' failures · ' +
          a.clients +
          ' clients',
      ]
        .filter(Boolean)
        .join('\n'),
    };
}
