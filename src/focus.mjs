import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { checkinSprint } from './sprints.mjs';

export const categories = ['DSA', 'DineFlow', 'Client sites', 'College', 'Other'];
export function categoryFor(title, type) {
  if (type === 'dsa' || /\bdsa\b|data structures|leetcode/i.test(title)) return 'DSA';
  if (/dine\s*flow/i.test(title)) return 'DineFlow';
  if (type === 'client' || /\bclients?\b|websites?|site design/i.test(title)) return 'Client sites';
  if (/\b(college|lecture|assignment|campus|exam|university|class)\b/i.test(title)) return 'College';
  return 'Other';
}
const ensure = (ok, message) => { if (!ok) throw Error(message); };
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export function scheduleFocus(block, text, estimates) {
  if (!block?.start_time) return block;
  const category = categoryFor(block.title, block.item_type);
  const explicit = text.match(/\b(\d+)\s*(minutes?|mins?|hours?|hrs?)\b/i);
  const learned = estimates?.[category];
  if (!explicit && !learned) return block;
  const duration = explicit ? Number(explicit[1]) * (/^h/i.test(explicit[2]) ? 60 : 1) : learned;
  const end = mins(block.start_time) + duration;
  ensure(duration > 0 && end < 1440, 'Choose a duration that ends before midnight');
  return { ...block, end_time: String(Math.floor(end / 60)).padStart(2, '0') + ':' +
    String(end % 60).padStart(2, '0') };
}

const exists = (db, name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
export function migrationBackup(db, dir) {
  if (exists(db, 'personal_profile')) {
    const folder = path.join(dir, 'snapshots');
    fs.mkdirSync(folder, { recursive: true });
    let stamp = Date.now();
    while (fs.existsSync(path.join(folder, stamp + '.sqlite'))) stamp++;
    const file = path.join(folder, stamp + '.sqlite');
    db.prepare('VACUUM INTO ?').run(file);
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
      ensure(copy.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
        exists(copy, 'personal_profile'), 'Workspace backup verification failed');
    } finally { copy.close(); }
  }
}
export function initFocus(db, dir) {
  if (exists(db, 'focus_sessions')) return;
  migrationBackup(db, dir);
  db.exec(`CREATE TABLE IF NOT EXISTS focus_sessions (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, day TEXT NOT NULL,
    title TEXT NOT NULL, category TEXT NOT NULL, planned INTEGER NOT NULL,
    sprint TEXT, started INTEGER NOT NULL, running INTEGER, elapsed INTEGER NOT NULL,
    finished INTEGER, credited INTEGER, completed INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS focus_single ON focus_sessions((1)) WHERE finished IS NULL;
  CREATE INDEX IF NOT EXISTS focus_finished ON focus_sessions(finished);`);
}
export function restoreFocus(db, source) {
  if (!exists(source, 'focus_sessions')) return;
  db.exec('DELETE FROM focus_sessions');
  const insert = db.prepare('INSERT INTO focus_sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const row of source.prepare('SELECT * FROM focus_sessions WHERE finished IS NOT NULL').iterate())
    insert.run(row.id, row.kind, row.target, row.day, row.title, row.category, row.planned,
      row.sprint, row.started, null, row.elapsed, row.finished, row.credited, row.completed);
}

export function focusService(db, { now, today, calendar, get, mutate, work }) {
  const active = () => db.prepare('SELECT * FROM focus_sessions WHERE finished IS NULL').get();
  function target(kind, id, day) {
    if (kind === 'calendar') return calendar(day).find((x) => x.id === id);
    if (kind === 'top3') {
      const row = get('top3', id);
      if (row?.date_key === day && row.text?.trim()) return { ...row, title: row.text };
    }
  }
  function estimates() {
    const result = {};
    const recent = db.prepare(`SELECT elapsed FROM focus_sessions
      WHERE category=? AND finished IS NOT NULL AND elapsed>=60000
      ORDER BY finished DESC, rowid DESC LIMIT 10`);
    for (const category of categories.slice(0, -1)) {
      const times = recent.all(category).map((x) => x.elapsed / 60000).sort((a, b) => a - b);
      if (times.length < 2) continue;
      const mid = Math.floor(times.length / 2);
      result[category] = Math.round((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2);
    }
    return result;
  }
  function report(week) {
    const midnight = new Date(week[0] + 'T00:00:00');
    const start = midnight.getTime();
    const end = midnight.setDate(midnight.getDate() + 7);
    const totals = db.prepare(`SELECT category, count(*) sessions, sum(planned) planned,
      sum(elapsed) elapsed FROM focus_sessions WHERE finished>=? AND finished<? GROUP BY category`).all(start, end);
    const recent = db.prepare(`SELECT title,category,planned,elapsed,finished FROM focus_sessions
      WHERE finished>=? AND finished<? ORDER BY finished DESC LIMIT 10`).all(start, end);
    return { active: active() || null, estimates: estimates(), totals, recent, categories, now: now() };
  }
  function change(action, b, day) {
    const session = active();
    const stamp = now();
    if (action === 'setup') {
      if (session) return { active: session, now: stamp };
      const row = target(b.kind, b.target, day);
      ensure(row && row.title === b.title, 'Item changed. Refresh before starting.');
      const category = categoryFor(row.title, row.item_type);
      const sprints = (work().sprints || []).filter((x) => x.status === 'active');
      const matches = sprints.filter((x) => x.id === row.linked_ref ||
        (category !== 'Other' && categoryFor(x.title) === category));
      return { category, sprints, sprint: matches.length === 1 ? matches[0].id : null,
        planned: row.start_time && row.end_time ? mins(row.end_time) - mins(row.start_time) : null };
    }
    if (action === 'start') {
      ensure(!session, 'A focus timer is already open');
      const row = target(b.kind, b.target, day);
      ensure(row && row.title === b.title, 'Item changed. Refresh before starting.');
      ensure(categories.includes(b.category), 'Choose a category');
      const planned = row.start_time && row.end_time ? mins(row.end_time) - mins(row.start_time) : b.planned;
      ensure(Number.isInteger(planned) && planned > 0 && planned <= 1440, 'Enter 1–1440 minutes');
      if (b.sprint) ensure(work().sprints.some((x) => x.id === b.sprint && x.status === 'active'),
        'Select an active sprint');
      db.prepare(`INSERT INTO focus_sessions
        (id,kind,target,day,title,category,planned,sprint,started,running,elapsed)
        VALUES (?,?,?,?,?,?,?,?,?,?,0)`).run(randomUUID(), b.kind, row.id, day, row.title,
          b.category, planned, b.sprint || null, stamp, stamp);
      return { ...active(), now: stamp };
    }
    ensure(session && b.id === session.id, 'Timer changed. Refresh to see the current timer.');
    const elapsed = session.elapsed + (session.running == null ? 0 : Math.max(0, stamp - session.running));
    if (action === 'cancel') {
      db.prepare('DELETE FROM focus_sessions WHERE id=?').run(session.id);
      return { cancelled: true };
    }
    if (action === 'pause' || action === 'resume') {
      ensure((action === 'pause') === (session.running != null), 'Timer state changed');
      db.prepare('UPDATE focus_sessions SET running=?, elapsed=? WHERE id=?')
        .run(action === 'pause' ? null : stamp, elapsed, session.id);
      return { ...active(), now: stamp };
    }
    ensure(action === 'finish', 'Unknown timer action');
    const { kind, target: id, day: date } = session;
    const row = target(kind, id, date);
    const completed = !!row && row.title === session.title;
    if (completed && !row.is_completed) {
      if (kind === 'calendar') mutate(kind, {}, date, 'POST', id, 'toggle');
      else mutate(kind, { slot: row.slot, is_completed: 1 }, date, 'PUT');
    }
    let credited = false;
    if (session.sprint && work().sprints.some((x) => x.id === session.sprint && x.status === 'active')) {
      const current = today();
      credited = checkinSprint(db, session.sprint, current).last_checkin_date === current;
    }
    db.prepare(`UPDATE focus_sessions SET finished=?, running=NULL, elapsed=?, completed=?, credited=?
      WHERE id=?`).run(stamp, elapsed, +completed, +credited, session.id);
    return { ...session, running: null, finished: stamp, elapsed, credited, completed };
  }
  return { active, report, change };
}
