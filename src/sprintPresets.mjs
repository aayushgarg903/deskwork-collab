// Pass { ...preset, agent_id } to createSprint after selecting the specialist.
// The gym preset covers one four-session cycle with three flexible rest days.
export const SPRINT_PRESETS = Object.freeze([
  {
    title: '30-Day Daily Java DSA', difficulty: 'bold', target_days: 30,
    jokers_total: 3, suggested_role: 'Java DSA Coach'
  },
  {
    title: '4x/Week Gym Consistency', difficulty: 'steady', target_days: 4,
    jokers_total: 3, suggested_role: 'Fitness Accountability Coach'
  },
  {
    title: '14-Day Local Client Outreach', difficulty: 'steady', target_days: 14,
    jokers_total: 2, suggested_role: 'Local Business Outreach Specialist'
  },
  {
    title: '7-Day Deep Work Focus', difficulty: 'easy', target_days: 7,
    jokers_total: 1, suggested_role: 'Focus Coach'
  },
  {
    title: '10-Day Internship Applications', difficulty: 'steady', target_days: 10,
    jokers_total: 2, suggested_role: 'Internship Application Coach'
  },
  {
    title: '21-Day MVP Launch', difficulty: 'bold', target_days: 21,
    jokers_total: 2, suggested_role: 'Product Launch Specialist'
  }
].map(Object.freeze));
