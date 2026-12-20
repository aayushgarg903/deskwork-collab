function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, '0')).join('-');
}

function day(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new RangeError('Expected a YYYY-MM-DD calendar date.');
  const ms = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date)
    throw new RangeError('Invalid calendar date.');
  return ms / 86400000;
}

function streak(sprint, today) {
  const { title, last_checkin_date, jokers_remaining, jokers_total } = sprint;
  const gap = last_checkin_date ? today - day(last_checkin_date) : null;
  const due = gap === null || gap > 0;
  const left = jokers_remaining ?? 0;
  // A balance alone cannot tell us when a Joker was spent. Use an explicit
  // event date or a protected gap in an already evaluated active sprint.
  const spent = (jokers_total ?? left) - left;
  const sinceUse = sprint.last_joker_date ? today - day(sprint.last_joker_date) : null;
  const recentlyUsed = sinceUse !== null ? sinceUse >= 0 && sinceUse <= 1
    : gap >= 2 && spent >= gap - 1;

  let alert = null;
  let rank = 0;
  if (recentlyUsed) {
    alert = `${title}: Joker used recently. ${left} remaining.`;
    rank = 2;
  }
  if (gap > 0 && left === 0) {
    alert = `${title}: ${recentlyUsed ? 'Last Joker used. ' : ''}Check in today to protect your streak. No Jokers left.`;
    rank = 3;
  } else if (gap > 0 && !recentlyUsed) {
    alert = `${title}: Check in today to keep ${left === 1 ? 'your last Joker' : 'a Joker'}.`;
    rank = 1;
  }
  return { title, due, rank, alert };
}

// Supply active sprint balances after evaluateMissedDays. This read-only
// projection never consumes Jokers, resolves approvals or starts a workflow.
export function buildDailyBrief({
  sprints = [], pendingApprovals = [], recentRuns = [], todayDate = localDate()
} = {}) {
  const today = day(todayDate);
  const weekday = new Date(today * 86400000).toLocaleDateString('en-US', {
    weekday: 'long', timeZone: 'UTC'
  });
  // /api/home includes pending workflow cards without a status field.
  const pending = pendingApprovals.filter(a => a.status == null || a.status === 'pending').length;
  const failed = recentRuns.filter(r => /\b(failed|interrupted|partial)\b/i.test(r.status)).length;
  const active = sprints.filter(s => s.status === 'active')
    .map(s => streak(s, today)).sort((a, b) => b.rank - a.rank);
  const due = active.filter(s => s.due);
  const streakAlert = active[0]?.alert ?? null;
  const priorities = [];
  const chips = [];

  if (pending) {
    priorities.push(`Review ${pending} pending approval${pending === 1 ? '' : 's'}.`);
    chips.push('Which pending approvals need my attention first?');
  }
  if (due.length) {
    priorities.push(`Check in for ${due[0].title}.`);
    chips.push(streakAlert ? 'Which streaks need protection today?' : 'What is my next sprint check-in?');
  }
  if (failed) {
    priorities.push(`Review ${failed} recent run${failed === 1 ? '' : 's'} with issues.`);
    chips.push('What went wrong in my recent runs?');
  }
  if (due.length > 1) priorities.push(`Check in for ${due[1].title}.`);
  if (recentRuns.length && !failed) chips.push('Summarize my latest workflow results.');
  if (active.length && !due.length) chips.push('How are my active sprints progressing?');
  if (!active.length) chips.push('Which sprint would help me build a daily habit?');
  chips.push('What should I focus on today?', 'List my saved workflows.');

  return {
    greeting: `Happy ${weekday}!`,
    topPriorities: priorities.slice(0, 2),
    streakAlert,
    quickChips: chips.slice(0, 4)
  };
}
