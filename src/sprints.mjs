import { randomUUID } from 'node:crypto';

// Callers supply local calendar dates. UTC is only used for integer day arithmetic,
// so changing daylight saving time never creates a 23- or 25-hour "day".
function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new TypeError('Use a YYYY-MM-DD calendar date.');
  const ms = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value)
    throw new RangeError('Invalid calendar date.');
  return ms / 86400000;
}

export function initSprintsTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sprints (
      id TEXT PRIMARY KEY NOT NULL,
      agent_id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(trim(title)) > 0),
      difficulty TEXT NOT NULL CHECK(difficulty IN ('easy','steady','bold')),
      target_days INTEGER NOT NULL CHECK(target_days > 0),
      completed_days INTEGER NOT NULL DEFAULT 0 CHECK(completed_days BETWEEN 0 AND target_days),
      jokers_total INTEGER NOT NULL CHECK(jokers_total >= 0),
      jokers_remaining INTEGER NOT NULL CHECK(jokers_remaining BETWEEN 0 AND jokers_total),
      last_checkin_date TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','broken')),
      created_at INTEGER NOT NULL,
      evaluated_through INTEGER
    ) STRICT;
  `);
  // Keep the last real check-in intact even after several protected absences.
  if (!db.prepare('PRAGMA table_info(sprints)').all().some(c => c.name === 'evaluated_through'))
    db.exec('ALTER TABLE sprints ADD COLUMN evaluated_through INTEGER');
}

const fields = `id, agent_id, title, difficulty, target_days, completed_days,
  jokers_total, jokers_remaining, last_checkin_date, status, created_at`;

export function listSprints(db) {
  return db.prepare(`SELECT ${fields} FROM sprints ORDER BY created_at DESC, rowid DESC`).all();
}

export function createSprint(db, data) {
  const { agent_id, title, difficulty = 'steady', target_days, jokers_total = 1 } = data;
  if (typeof agent_id !== 'string' || !agent_id.trim() || typeof title !== 'string' || !title.trim())
    throw new TypeError('An agent ID and sprint title are required.');
  if (!['easy', 'steady', 'bold'].includes(difficulty))
    throw new RangeError('Choose easy, steady or bold.');
  if (!Number.isSafeInteger(target_days) || target_days < 1 ||
      !Number.isSafeInteger(jokers_total) || jokers_total < 0)
    throw new RangeError('Invalid target or Joker count.');
  return db.prepare(`INSERT INTO sprints
    (id,agent_id,title,difficulty,target_days,jokers_total,jokers_remaining,created_at)
    VALUES(?,?,?,?,?,?,?,?) RETURNING ${fields}`)
    .get(randomUUID(), agent_id.trim(), title.trim(), difficulty, target_days,
      jokers_total, jokers_total, Date.now());
}

// An active streak begins at its first check-in. Today remains open until tomorrow.
// Each mutation includes the row's previous state in its write transaction.
function transact(db, work) {
  if (db.isTransaction) return work();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function advance(db, row, today, checkin) {
  const current = day(today);
  const through = row.evaluated_through ??
    (row.last_checkin_date === null ? null : day(row.last_checkin_date));
  if (checkin && through !== null && current <= through && row.last_checkin_date !== today)
    throw new RangeError('Cannot check in for a closed date.');
  const missed = through === null ? 0 : Math.max(0, current - through - 1);
  if (row.status !== 'active' || (checkin ? today === row.last_checkin_date : !missed))
    return null;

  const broken = missed > row.jokers_remaining;
  const credited = checkin && !broken;
  const completed = row.completed_days + Number(credited);
  const status = broken ? 'broken' : completed === row.target_days ? 'completed' : 'active';
  return db.prepare(`UPDATE sprints SET completed_days=?, jokers_remaining=?,
    last_checkin_date=?, status=?, evaluated_through=? WHERE id=? RETURNING ${fields}`)
    .get(completed, Math.max(0, row.jokers_remaining - missed),
      credited ? today : row.last_checkin_date, status, credited ? current : current - 1, row.id);
}

export function checkinSprint(db, id, todayDate) {
  return transact(db, () => {
    const row = db.prepare('SELECT * FROM sprints WHERE id=?').get(id);
    if (!row) throw new Error('Unknown sprint.');
    return advance(db, row, todayDate, true) ??
      db.prepare(`SELECT ${fields} FROM sprints WHERE id=?`).get(id);
  });
}

// Returns only changed sprints. Safe to call on startup, resume and repeated ticks.
export function evaluateMissedDays(db, todayDate) {
  day(todayDate);
  return transact(db, () => {
    const rows = db.prepare("SELECT * FROM sprints WHERE status='active' AND last_checkin_date IS NOT NULL").all();
    return rows.map(row => advance(db, row, todayDate, false)).filter(Boolean);
  });
}
