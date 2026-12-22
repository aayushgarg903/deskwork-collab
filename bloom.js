(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    h = esc,
    local = () => new Date().toLocaleDateString('sv-SE');
  const shift = (d, n) =>
    new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const fmt = (
    d,
    opts = { weekday: 'short', day: 'numeric', month: 'short' },
  ) => new Date(d + 'T12:00').toLocaleDateString('en-GB', opts);
  const names =
    'Overview Calendar Life Goals Sprints Clients Workflows History Team Settings'.split(
      ' ',
    );
  const labels = { Team: 'AI Team', Overview: 'Today' };
  const paths = [
    'M3 10 12 3 21 10V21H3ZM10 21V14H14V21',
    'M3 5H21V21H3ZM3 10H21M7 3V7M17 3V7',
    'M2 12H7L10 5 14 19 17 12H22',
    'M12 3A9 9 0 1 0 12.01 3M12 8A4 4 0 1 0 12.01 8',
    'M5 22V3H19L15 8 19 13H5',
    'M12 2 15 9 22 9 17 14 19 22 12 18 5 22 7 14 2 9 9 9Z',
    'M4 4H10V10H4ZM14 14H20V20H14ZM7 10V17H14',
    'M12 3A9 9 0 1 0 12.01 3M12 7V12L16 15',
    'M9 4A4 4 0 1 0 9.01 4M2 21Q2 14 9 14T16 21M16 5Q23 9 16 12M18 15Q22 16 22 21',
    'M12 4A8 8 0 1 0 12.01 4M12 9A3 3 0 1 0 12.01 9M12 1V4M12 20V23M1 12H4M20 12H23',
  ];
  const icon = (d) =>
    `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>`;
  const nav = (n) => '#/' + n.toLowerCase(),
    link = (n, t = n) => `<a href="${nav(n)}">${h(t)}</a>`;
  const B = (title, action, arg = '', cls = '') =>
    `<button type="button" data-os="${action}" data-arg="${h(arg)}" class="${cls}">${title}</button>`;
  const group = (...items) => '<div class="line">' + items.join('') + '</div>';
  const card = (title, html, cls = '') =>
    `<section class="tile ${cls}"><h2>${title}</h2>${html}</section>`;
  const missing = 'Not logged yet',
    note =
      '<small>General wellness feedback from your Deskwork logs — not medical advice.</small>';
  const bar = (n, t) => `<progress value="${n || 0}" max="${t}"></progress>`;
  const percent = (n, t) =>
    n == null ? missing : Math.round((n / t) * 100) + '%';
  const sum = (arr, k) => arr.reduce((n, x) => n + (+x[k] || 0), 0);
  const shell = document.createElement('div');
  shell.id = 'shell';
  shell.innerHTML = `<div id="rail">${B(icon('M3 5H21M3 12H21M3 19H21'), 'menu')}${names.map((n, i) => `<a href="${nav(n)}" title="${labels[n] && n !== 'Overview' ? labels[n] : n}">${icon(paths[i])}<span>${n === 'Team' ? 'AI Team' : n}</span></a>`).join('')}${B('＋', 'quick', '', 'primary')}</div>
<div id="top"><b>Deskwork</b><div>${names
    .filter((n) => !['Clients', 'History', 'Settings'].includes(n))
    .map((n) => link(n, labels[n] || n))
    .join(
      '',
    )}</div>${B(icon('M4 17H20L18 13V9A6 6 0 0 0 6 9V13ZM10 20H14') + '<sup id="badge"></sup>', 'bell')}${B('A', 'avatar')}</div>
<div id="os"></div><button id="jerry" data-os="ask">✦ Ask Jerry</button><div id="toast" hidden></div></div>`;
  document.body.prepend(shell);
  const main = document.querySelector('main'),
    aside = document.querySelector('aside'),
    view = $('os');
  main.before(view);
  const modal = document.createElement('dialog');
  modal.id = 'drawer';
  document.body.append(modal);
  const titleMap = {
    menu: 'Toggle navigation',
    quick: 'Quick Add',
    bell: 'Notifications & approvals',
    avatar: 'Profile & targets',
  };
  for (const btn of shell.querySelectorAll('button'))
    if (titleMap[btn.dataset.os]) btn.title = titleMap[btn.dataset.os];
  let s,
    p,
    clients = [],
    backupFiles = [],
    home,
    templates = [],
    d = local(),
    route,
    sub,
    seq = 0,
    life = 'Water',
    mode = 'Week',
    filter = 'All',
    search = '',
    editing = false,
    timer;
  const on = (k) => s[k].filter((x) => x.date_key === d),
    rec = () => on('recovery')[0] || {};
  async function request(k, method = 'GET', body) {
    const r = await fetch(
      '/api/' +
        (/^(calendar|backup|clients|home|sprints|digest|traces)/.test(k)
          ? ''
          : 'personal/') +
        k,
      {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    return data;
  }
  function toast(text, extra = '') {
    clearTimeout(timer);
    $('toast').hidden = false;
    $('toast').innerHTML = h(text) + extra;
    timer = setTimeout(() => ($('toast').hidden = true), 5500);
  }
  function drawer(title, body) {
    modal.innerHTML =
      group('<h2>' + h(title) + '</h2>', B('×', 'close')) + body;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }
  async function write(k, body = {}, method = 'POST', reload = true) {
    const result = await request(k, method, { date_key: d, ...body });
    if (reload) await load();
    return result;
  }
  const put = (k, b) => write(k, b, 'PUT');
  const changeDate = (day) => {
    d = day;
    return load();
  };
  let destination = null;
  const originalGo = go;
  go = (id) => {
    if (id === teamSelection || id === settingsSelection) {
      location.hash = id === teamSelection ? '#/team' : '#/settings';
      return;
    }
    if (route !== 'workflows') location.hash = '#/workflows';
    if (route !== 'workflows') destination = id;
    else originalGo(id);
  };
  function alerts() {
    const a = s.workSummary;
    return [
      [
        home.approvals.filter((x) => x.run_id).length,
        'Workflow approvals',
        'workflows',
      ],
      [home.approvals.filter((x) => !x.run_id).length, 'CEO approvals', 'team'],
      [a.overdue.length, 'Overdue tasks', 'calendar'],
      [
        a.sprints.filter((x) => x.last_checkin_date !== s.date).length,
        'Sprint check-ins · protect Jokers',
        'sprints',
      ],
      [+(s.waterAdvice.pace === 'behind'), 'Water behind pace', 'life#water'],
      [+s.restAdvice.rest, 'Recovery check', 'life#recovery'],
      [a.failures, 'Failed runs', 'history'],
    ].filter((x) => x[0]);
  }
  async function load() {
    const ticket = ++seq;
    try {
      const data = await Promise.all([
        request('summary?date=' + d),
        request('clients'),
        request('home'),
        request('backup/status'),
        request('sprints/presets'),
      ]);
      if (ticket !== seq) return;
      [s, clients, home, { files: backupFiles }, templates] = data;
      syncFocus(s.focus.active, s.focus.now);
      p = s.profile;
      applyLook(JSON.parse(p.look));
      paint();
    } catch (e) {
      toast(e.message);
      if (!s) view.textContent = e.message;
    }
  }
  function routing() {
    const [name, tab] = location.hash.slice(2).split('#');
    if (!names.some((n) => n.toLowerCase() === name)) {
      location.replace('#/overview');
      return;
    }
    route = name;
    sub = tab || 'profile';
    if (route === 'life' && tab === 'week') life = 'Week';
    if (route === 'life' && tab === 'workouts') life = 'Workouts';
    if (route === 'life' && tab === 'recovery') life = 'Recovery';
    if (route === 'life' && tab === 'water') life = 'Water';
    modal.close();
    document.body.dataset.route = route;
    for (const a of shell.querySelectorAll('a'))
      a.classList.toggle('current', a.hash === '#/' + route);
    aside.hidden = route !== 'workflows';
    main.hidden =
      !['workflows', 'team', 'sprints'].includes(route) &&
      !(route === 'settings' && sub === 'ai');
    originalGo(
      route === 'team'
        ? teamSelection
        : route === 'settings' && sub === 'ai'
          ? settingsSelection
          : route === 'workflows'
            ? destination
            : null,
    );
    destination = null;
    if (route === 'team') syncTeam().catch((e) => toast(e.message));
    view.replaceChildren();
    window.scrollTo(0, 0);
    load();
  }
  function paint() {
    const oldScroll = $('gridScroll')?.scrollTop,
      oldLeft = $('gridScroll')?.scrollLeft;
    $('badge').textContent = alerts().reduce((n, a) => n + a[0], 0) || '';
    shell.querySelector('[data-os=avatar]').textContent =
      p.name[0].toUpperCase();
    const pages = {
      overview,
      life: lifePage,
      calendar: planner,
      goals,
      settings,
      clients: () => '<h1>Clients</h1>' + clientCards(clients),
      history,
      team: () => '',
      workflows: () => '',
      sprints: challenges,
    };
    const previousAdvisor = view.querySelector('#advisorNext');
    view.innerHTML = pages[route]();
    if (previousAdvisor && $('advisorNext')) $('advisorNext').replaceWith(previousAdvisor);
    window.DeskAdvisor.mount(view, toast);
    if (route === 'history')
      fillOvernight($('night'), false).catch((e) => toast(e.message));
    if (route === 'calendar') {
      nowLine();
      if ($('gridScroll')) {
        $('gridScroll').scrollTop = oldScroll ?? 480;
        $('gridScroll').scrollLeft = oldLeft || 0;
      }
    }
    if ($('encrypted'))
      api('backup-status')
        .then((x) => {
          if ($('encrypted'))
            $('encrypted').textContent =
              'Encrypted backup · ' +
              (x.lastSuccess
                ? new Date(x.lastSuccess).toLocaleString()
                : missing);
        })
        .catch(report);
  }
  function clientCards(list) {
    return (
      '<div class="bento">' +
      (list
        .map((c) =>
          card(
            h(c.slug),
            group(
              c.hasProfile ? 'Profile' : '',
              c.hasSite ? 'Site Ready' : '',
              c.hasPitch ? 'Pitch Ready' : '',
            ) +
              group(
                c.hasSite
                  ? `<a href="/preview/${h(c.slug)}/" target="_blank" rel="noopener">Open Preview ↗</a>`
                  : '',
                c.hasPitch ? B('View Pitch', 'pitch', c.slug) : '',
                ...['website', 'pitch'].map((x) =>
                  B(
                    'Build ' + x,
                    'ask',
                    'Build ' + x + ' for clients/' + c.slug,
                  ),
                ),
              ),
          ),
        )
        .join('') ||
        '<p>No client folders yet. ' +
          B('Build a sample', 'ask', 'Build a sample dental clinic website') +
          '</p>') +
      '</div>'
    );
  }
  function history() {
    const logs = flows
      .flatMap((w) => w.history.map((x) => ({ ...x, name: w.name })))
      .sort((a, b) => b.time - a.time);
    return (
      '<h1>Run history</h1>' +
      group(B('Overnight digest', 'digest'), B('Full logs', 'logs')) +
      '<section class="tile" id="night"><small></small><ul></ul></section>' +
      logs
        .map((x) =>
          card(
            h(x.name) + ' · ' + h(x.status),
            h(new Date(x.time).toLocaleString()) +
              '<pre>' +
              h(x.result) +
              '</pre>',
          ),
        )
        .join('') +
      (logs.length ? '' : missing)
    );
  }
  function challenges() {
    const groups = [
      'Your AI Coach',
      'AI Fitness Coach',
      'AI Food Coach',
      'AI Sleep Coach',
      'AI Builder Coach',
    ];
    const all = [
      ...templates,
      {
        title: '14-Day Whole Food Check-in',
        target_days: 14,
        difficulty: 'steady',
        jokers_total: 2,
        suggested_role: 'Food Coach',
      },
      {
        title: '7-Day Wind-down',
        target_days: 7,
        difficulty: 'easy',
        jokers_total: 1,
        suggested_role: 'Sleep Coach',
      },
    ];
    return (
      '<h1>Sprints</h1><p>A missed day uses a joker, never a reset. With no Jokers left, a missed day breaks the streak.</p><div class="bento">' +
      groups
        .map((g, i) =>
          card(
            g,
            all
              .map((x, j) => {
                const category = /Gym/.test(x.title)
                  ? 1
                  : /Food/.test(x.title)
                    ? 2
                    : /Wind/.test(x.title)
                      ? 3
                      : /MVP|Client/.test(x.title)
                        ? 4
                        : 0;
                return category === i
                  ? B(
                      `<b class="medal">${x.target_days}</b> ${h(x.title)} <small>${{ easy: '●○○', steady: '●●○', bold: '●●●' }[x.difficulty]} ${x.difficulty}</small>`,
                      'challenge',
                      JSON.stringify(x),
                      'wide',
                    )
                  : '';
              })
              .join(''),
          ),
        )
        .join('') +
      '</div>'
    );
  }
  const defaultTheme = 'Floral Glass';
  const themes = {
    'Obsidian Emerald': ['#071711', '#143429', '#80f3b7'],
    'Indigo Night Glass': ['#10122a', '#293563', '#aebfff'],
    'Deep Burgundy Glass': ['#250f19', '#602039', '#ffabbf'],
    'Warm Paper Light': ['#f2e9d9', '#fffaf1', '#865432'],
    'Emberwell Charcoal': ['#191716', '#432f27', '#ffb484'],
    'Midnight Slate': ['#101d28', '#253c4c', '#85dbf6'],
    'Floral Glass': ['#39364e', '#646997', '#ffe0d6'],
  };
  function applyLook(l) {
    const name = Object.hasOwn(themes, l.theme)
      ? l.theme
      : defaultTheme;
    const [bg, panel, accent] = themes[name];
    document.body.dataset.theme = name;
    for (const [key, val] of Object.entries({
      bg,
      panel,
      accent: /^#[a-f0-9]{6}$/i.test(l.accent) ? l.accent : accent,
      blur: (l.blur ?? 12) + 'px',
      tint: (l.tint ?? 52) + '%',
      glow: (l.glow ?? 20) + 'px',
      gap: (l.density ?? 16) + 'px',
    }))
      document.body.style.setProperty('--' + key, val);
  }
  const input = (name, value = '', type = 'text', extra = '') =>
    `<input type="${type}" name="${name}" aria-label="${h(name)}" value="${h(value ?? '')}" ${extra}>`;
  const field = (k, v, t = 'text', extra = '') =>
    `<label>${h(k.replaceAll('_', ' '))}${input(k, v, t, extra)}</label>`;
  const select = (k, v, options) =>
    `<label>${h(k)}<select name="${k}">${options.map((x) => `<option ${v === x ? 'selected' : ''}>${h(x)}</option>`).join('')}</select></label>`;
  const form = (k, content, id = '') =>
    `<form data-save="${k}" data-id="${h(id)}">${content}<button class="primary">Save</button></form>`;
  function settings() {
    const l = JSON.parse(p.look);
    return (
      '<h1>Settings</h1>' +
      group(
        ...Object.entries({
          profile: 'Profile & targets',
          ai: 'Local AI & Cloud Boost',
          repos: 'Project folders',
          look: 'Look',
          widgets: 'Widgets & layout',
          backup: 'Backup & restore',
        }).map(
          ([k, v]) =>
            `<a class="${k === sub ? 'current' : ''}" href="#/settings#${k}">${v}</a>`,
        ),
      ) +
      (sub === 'repos' ? '<div id="advisorRepos"></div>' : sub === 'ai'
        ? ''
        : sub === 'widgets'
          ? layoutEditor()
          : sub === 'backup'
            ? card(
                'Workspace backup',
                B('Backup now', 'backup') +
                  '<p>Local SQLite snapshots contain private workspace data. Restore replaces personal logs, profile, goals and calendar only. Recover workspace creates a separate complete database for offline recovery. A safety copy is made first.</p>' +
                  backupFiles
                    .map((f) =>
                      group(
                        new Date(+f.split('.')[0]).toLocaleString(),
                        B('Restore personal data', 'restore', f),
                        B('Recover workspace', 'recoverWorkspace', f),
                      ),
                    )
                    .join('') +
                  '<p id="encrypted"></p>',
              )
            : sub === 'look'
              ? card(
                  'Look',
                  form(
                    'look',
                    `<div class="bento">${Object.entries(themes)
                      .map(([name, [bg, panel, a]]) =>
                        B(
                          `<i class="sample" style="background:${bg};--sw:${panel};color:${a}"><b>●</b><b>▰</b><b>◒</b></i>${name}`,
                          'theme',
                          name,
                        ),
                      )
                      .join('')}</div>` +
                      input(
                        'theme',
                        l.theme || defaultTheme,
                        'hidden',
                      ) +
                      input('accent', l.accent, 'hidden') +
                      group(
                        ...Object.values(themes).map((x) =>
                          B(
                            `<i style="background:${x[2]}" class="swatch"></i>`,
                            'accent',
                            x[2],
                          ),
                        ),
                      ) +
                      ['blur', 'tint', 'glow', 'density']
                        .map((k, i) =>
                          field(
                            k,
                            l[k] ?? [12, 52, 20, 16][i],
                            'range',
                            'min="' +
                              (i === 3 ? 8 : 0) +
                              '" max="' +
                              [32, 100, 50, 30][i] +
                              '"',
                          ),
                        )
                        .join(''),
                  ),
                )
              : card(
                  'Personal profile & daily targets',
                  form(
                    'profile',
                    '<p>Vegetarian · whole foods only</p><div class="bento">' +
                      Object.keys(p)
                        .filter(
                          (k) =>
                            ![
                              'id',
                              'diet',
                              'no_protein_powder',
                              'look',
                            ].includes(k),
                        )
                        .map((k) =>
                          field(
                            k,
                            p[k],
                            typeof p[k] === 'number' ? 'number' : 'text',
                            'step="any"',
                          ),
                        )
                        .join('') +
                      '</div>',
                  ),
                ))
    );
  }

  const check = (label, done, act, arg) =>
    B((done ? '✓ ' : '○ ') + h(label), act, arg, done ? 'checked' : '');
  const strip = () =>
    group(
      ...s.week.map((day) =>
        B(
          fmt(day, { weekday: 'short' }) + ' ' + day.slice(-2),
          'date',
          day,
          day === d ? 'current' : '',
        ),
      ),
    );
  const meter = (label, n, t) =>
    `<small>${label} · ${n == null ? missing : n + ' / ' + t}</small>${bar(n, t)}`;
  const range = (key, r, min = 1, max = 10, step = 1) =>
    field(
      key,
      r[key] ?? min,
      'range',
      `min="${min}" max="${max}" step="${step}" data-log="${key}"`,
    ) +
    '<output>' +
    h(r[key] ?? missing) +
    '</output>';
  const weekly = (arr, key, max, edit = false) =>
    '<div class="bars">' +
    s.nights
      .map((day) => {
        const values = arr.filter((x) => x.date_key === day && x[key] != null),
          n = values.length ? sum(values, key) : null;
        return `<label title="${day} · ${n ?? missing}">${n ?? '–'}${edit ? input('night', n || 0, 'range', 'min="0" max="14" step="0.25" data-night="' + day + '"') : `<i style="height:${Math.min(100, ((n || 0) * 100) / max)}px"></i>`}${fmt(day, { weekday: 'short' })}</label>`;
      })
      .join('') +
    '</div>';
  function sleep() {
    const r = rec(),
      n = r.sleep_hours,
      target = p.sleep_hours;
    return (
      `<small>AI sleep coach · Goal 7 to 9 hours · ${percent(n, target)}</small><div class="dial" style="--fill:${Math.min(180, (180 * n) / target) || 0}deg">${n == null ? '–' : Math.floor(n) + ':' + String(Math.round((n % 1) * 60)).padStart(2, '0') + ' h'}${input('sleep_hours', n || 0, 'range', 'min="0" max="14" step=".25" data-log="sleep_hours"')}</div><center>Poor　·　Fair　·　Good</center>` +
      `<details><summary>Exact times · ${r.bedtime || '—'} → ${r.wake_time || '—'}</summary>${form('times', field('bedtime', r.bedtime, 'time', 'required') + field('wake_time', r.wake_time, 'time', 'required'))}</details>` +
      (r.wind_down_done
        ? '<details><summary>Done (1)</summary>' +
          check(
            'Phone away 30 min before bed',
            true,
            'recover',
            'wind_down_done',
          ) +
          '</details>'
        : check(
            'Phone away 30 min before bed',
            false,
            'recover',
            'wind_down_done',
          )) +
      weekly(s.recovery, 'sleep_hours', 14, true) +
      '<small>7 night avg · ' +
      (s.restAdvice.average?.toFixed(2) ?? missing) +
      ' · drag to log</small>'
    );
  }
  function food() {
    const ml = s.waterAdvice.logged,
      n = Math.min(8, Math.round((ml || 0) / p.cup_ml));
    return (
      `<small>AI food coach · ${percent(ml, p.water_ml)} · ${s.waterAdvice.pace}</small><div class="bottle" style="--level:${Math.min(100, (100 * ml) / p.water_ml)}%"></div><strong>${ml ?? missing} / ${p.water_ml} ml</strong>` +
      group(
        ...Array.from({ length: 8 }, (_, i) =>
          B(i < n ? '●' : '○', 'water', p.cup_ml, 'dotcup'),
        ),
        n + '/8',
      ) +
      group(
        B('+ Glass', 'water', 250),
        B('+ Bottle 0.5 L', 'water', 500),
        ml ? B('Undo', 'undoWater') : '',
      ) +
      [
        ['calories', 'kcal', p.calories_kcal],
        ['protein_g', 'Protein · g', p.protein_g],
      ]
        .map(([k, label, t]) =>
          meter(
            label,
            on('meals').some((x) => x[k] != null) ? sum(on('meals'), k) : null,
            t,
          ),
        )
        .join('') +
      group(B('+ Shake', 'shake'), B('+ Meal', 'quick', 'meals')) +
      s.essentials
        .slice(0, 2)
        .map((x) =>
          check(
            x.title,
            s.essentialLogs.some(
              (r) => r.date_key === d && r.essential_id === x.id,
            ),
            'toggle',
            'essentials:' + x.id,
          ),
        )
        .join('') +
      '<details><summary>Done (' +
      on('meals').length +
      ')</summary>' +
      on('meals')
        .map((x) => B('✓ ' + h(x.name), 'edit', 'meals:' + x.id))
        .join('') +
      '</details>'
    );
  }
  function move() {
    const workouts = s.workouts.filter((x) => s.week.includes(x.date_key)),
      gym = on('workouts').find(
        (x) => x.title === 'Gym' && x.split_type === 'Quick',
      );
    return (
      '<small>AI fitness coach · ' +
      (workouts.length
        ? percent(workouts.length, p.workouts_per_week)
        : missing) +
      '</small>' +
      meter('Workouts this week', workouts.length, p.workouts_per_week) +
      group(
        gym
          ? B('Done, nice · Undo', 'remove', 'workouts:' + gym.id, 'checked')
          : B('Gym', 'gym'),
        check('Stretch 10 min', rec().stretch, 'recover', 'stretch'),
        B('Quick workout', 'quick', 'workouts'),
        link('Life#workouts', 'View split'),
      )
    );
  }
  function capsules(k, manage = false) {
    const habits = k === 'habits',
      logs = habits ? s.habitLogs : s.essentialLogs;
    const has = (x, date) =>
      logs.some(
        (r) =>
          r.date_key === date &&
          r[habits ? 'habit_id' : 'essential_id'] === x.id,
      );
    const featured = s.habits.find((x) => x.habit_of_week) || s.habits[0];
    return (
      (habits && featured
        ? '<small>Habit of the week</small><b>' +
          h(featured.title) +
          ' · ' +
          s.week.filter((day) => has(featured, day)).length +
          '/7</b>' +
          group(
            ...s.week.map((day) =>
              B(
                fmt(day, { weekday: 'narrow' }),
                'toggle',
                k + ':' + featured.id + ':' + day,
                has(featured, day) ? 'checked' : '',
              ),
            ),
          ) +
          '<small>Tap a day to log it</small>'
        : '') +
      s[k]
        .map((x) =>
          group(
            check(x.title, has(x, d), 'toggle', k + ':' + x.id),
            manage ? controls(k, x) : '',
          ),
        )
        .join('') +
      group(
        B('+ Add item', 'quick', k),
        s[k].filter((x) => has(x, d)).length + '/' + s[k].length + ' done',
      )
    );
  }
  function reading() {
    const book = s.books.find((x) => x.active),
      target = book?.target || p.reading_pages;
    const n = sum(
      on('reading').filter((x) => x.book_id === (book?.id || 'general')),
      'pages',
    );
    return (
      group(
        B(h(book?.title || 'Choose book'), 'quick', 'reading'),
        B('−', 'pages', -1),
        B('+', 'pages', 1),
      ) +
      meter('Pages', n, target) +
      Math.max(0, target - n) +
      ' left · ' +
      sum(
        s.reading.filter((x) => s.week.includes(x.date_key)),
        'pages',
      ) +
      ' this week'
    );
  }
  function streaks() {
    return (
      s.streaks
        .map((x) => {
          const n = Math.max(
            0,
            Math.floor(
              (Date.parse(local()) - Date.parse(x.start_date)) / 86400000,
            ),
          );
          return group(
            `<b class="medal">${n}</b>${h(x.title)} <small>Best ${Math.max(n, x.best_days)} · Next medal at ${[7, 14, 30, 60, 90, 180, 365].find((a) => a > n) || n + 30} days</small>`,
            B(
              x.use_joker_shield ? 'Slipped · use Joker' : 'Slipped',
              'slip',
              x.id,
            ),
            controls('streaks', x),
          );
        })
        .join('') + B('+ Streak', 'quick', 'streaks')
    );
  }
  const journal = () =>
    input(
      'one_line_text',
      on('journal')[0]?.one_line_text || '',
      'text',
      'placeholder="One thing to remember…" id="reflection"',
    ) + '<small id="saved"></small>';
  const checkin = () =>
    ['mood_score', 'energy_score', 'focus_score', 'soreness_score']
      .map((k) => range(k, rec()))
      .join('');
  const dump = () =>
    `<textarea id="dump" rows="3" placeholder="One thought per line"></textarea>` +
    group(
      ...['dentist tue 4pm', 'gym every mon wed fri 7am', 'buy oats'].map((x) =>
        B(x, 'example', x),
      ),
      B('Sort it', 'sort', '', 'primary'),
    ) +
    '<div id="preview"></div>';
  const focusButton = (x, compact = false) => compact
    ? `<button type="button" class="start-focus" data-os="startFocus" data-arg="${h(x.id + ':' + x.date_key)}" title="Start Focus · ${h(x.title)}" aria-label="Start Focus · ${h(x.title)}">▶</button>`
    : B('Start Focus', 'startFocus', x.id + ':' + x.date_key);
  const focusPill = document.createElement('button');
  focusPill.id = 'focusPill';
  focusPill.dataset.os = 'openFocus';
  focusPill.hidden = true;
  document.body.append(focusPill);
  let currentFocus, offset = 0;
  function duration(ms) {
    const seconds = Math.floor(ms / 1000);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, '0')).join(':');
  }
  function tickFocus() {
    const x = currentFocus;
    if (!x) return;
    const elapsed = x.elapsed + (x.running == null ? 0 : Math.max(0, Date.now() + offset - x.running));
    const delta = x.planned * 60000 - elapsed;
    focusPill.textContent = (x.running == null ? 'Paused · ' : 'Focus · ') + duration(elapsed);
    if (!$('focusTime')) return;
    $('focusTime').textContent = duration(elapsed);
    $('focusDelta').textContent = duration(Math.abs(delta)) + (delta < 0 ? ' over plan' : ' remaining');
    $('focusRing').style.setProperty('--progress', Math.min(360, elapsed * 360 / (x.planned * 60000)) + 'deg');
  }
  function syncFocus(x, serverTime) {
    const changed = currentFocus?.id !== x?.id || currentFocus?.running !== x?.running;
    currentFocus = x;
    offset = serverTime - Date.now();
    focusPill.hidden = !x;
    if (changed && $('focusTime') && modal.open) {
      if (x) showFocus();
      else modal.close();
    }
    tickFocus();
  }
  setInterval(tickFocus, 500);
  function showFocus() {
    const x = currentFocus;
    if (!x) return;
    const running = x.running != null;
    drawer('Focus',
      '<div id="focusScreen"><small>' + h(x.category) + ' · ' + x.planned + ' min planned</small>' +
      '<h2>' + h(x.title) + '</h2><div id="focusRing"><div><small>' +
      (running ? 'In focus' : 'Paused') +
      '</small><strong id="focusTime" role="timer"></strong><span id="focusDelta"></span></div></div>' +
      group(B(running ? 'Pause' : 'Resume', running ? 'pauseFocus' : 'resumeFocus', x.id),
        B('Finish', 'finishFocus', x.id, 'primary')) +
      group(B('Minimize', 'close'), B('Discard', 'cancelFocus', x.id)) +
      '<small>Finish saves your time and completes this item' +
      (x.sprint ? ' with a sprint check-in' : '') + '.</small></div>');
    tickFocus();
  }
  async function prepareFocus(kind, target, day, title) {
    const data = await request('focus/setup', 'POST', { kind, target, date_key: day, title });
    if (data.active) {
      syncFocus(data.active, data.now);
      return showFocus();
    }
    const { category, planned, sprint, sprints } = data;
    const spec = JSON.stringify({ kind, target, date_key: day, title });
    drawer('Start Focus',
      '<h3>' + h(title) + '</h3><p>' + fmt(day) + '</p>' +
      '<label>Category<select id="focusCategory">' + s.focus.categories.map((name) =>
        '<option' + (category === name ? ' selected' : '') + '>' + h(name) + '</option>').join('') +
      '</select></label>' +
      field('Planned minutes', planned ?? s.focus.estimates[category] ?? 30, 'number',
        'id="focusPlan" min="1" max="1440" required ' + (planned ? 'readonly' : '')) +
      '<label>Sprint check-in on finish<select id="focusSprint"><option value="">No sprint</option>' +
      sprints.map((x) => '<option value="' + h(x.id) + '"' + (x.id === sprint ? ' selected' : '') +
        '>' + h(x.title) + '</option>').join('') + '</select></label>' +
      group(B('Begin focus', 'beginFocus', spec, 'primary')));
  }
  function focusReport() {
    const f = s.focus;
    drawer('Focus report',
      '<h3>' + fmt(s.week[0]) + ' – ' + fmt(s.week[6]) + '</h3>' +
      '<small>Planned minutes · Actual time (hh:mm:ss)</small>' +
      (f.totals.map((x) => group('<b>' + h(x.category) + '</b>',
        x.planned + ' min · ' + duration(x.elapsed))).join('') || '<p>' + missing + '</p>') +
      '<h3>Jerry’s scheduling estimates</h3>' +
      (Object.entries(f.estimates).map(([name, value]) => group(h(name), value + ' min')).join('') ||
        '<p>Finish two sessions of at least one minute in the same category to get an estimate.</p>') +
      '<small>Median of up to 10 recent sessions per category, excluding Other and sessions under one minute.</small>' +
      (f.recent.length ? '<h3>Recent sessions</h3>' : '') +
      f.recent.map((x) => '<p><b>' + h(x.title) + '</b><br>' + h(x.category) + ' · ' +
        x.planned + ' min · ' + duration(x.elapsed) + '</p>').join(''));
  }
  const task = (x) => taskRow(x);
  const taskRow = (x, extra = '') =>
    group(
      check(
        (x.start_time || x.date_key) + ' · ' + x.title,
        x.is_completed,
        'calToggle',
        x.id + ':' + x.date_key,
      ),
      focusButton(x),
      B('Edit', 'edit', 'calendar:' + x.id),
      extra,
    );
  const top = () =>
    ['The one thing', 'Then this', 'And this']
      .map((label, i) => {
        const x = on('top3').find((x) => x.slot === i + 1);
        return group(
          B(x?.is_completed ? '✓' : '○', 'priority', i + 1),
          input(
            'priority',
            x?.text || '',
            'text',
            `data-slot="${i + 1}" data-day="${d}" placeholder="${label}"`,
          ),
          B('Start Focus', 'priorityFocus', i + 1),
        );
      })
      .join('');
  function pulse() {
    const runs = flows
      .flatMap((x) => x.history)
      .filter((x) => Date.now() - x.time < 604800000);
    return (
      '<strong>' +
      fmt(d, { day: 'numeric', month: 'short' }).toUpperCase() +
      '</strong><p>' +
      h(p.year_theme) +
      ' · ' +
      p.year_number +
      '</p>' +
      group(
        link(
          'History',
          '7d success · ' +
            (runs.length
              ? percent(
                  runs.filter((x) => x.status === 'Completed').length,
                  runs.length,
                )
              : missing),
        ),
        link('Workflows', home.active + ' automations'),
        link('Clients', clients.length + ' clients'),
        B('Backup', 'backup'),
        link('Settings#backup', 'Snapshots'),
      )
    );
  }
  const cards = {
    'Tell me your day': () =>
      '<div class="orb"></div>' +
      group(
        input(
          'message',
          '',
          'text',
          'id="orbText" placeholder="What’s on your mind?"',
        ),
        B('Ask ↗', 'orb'),
      ) +
      group(
        ...['Add to my list', 'What did I miss?', 'Should I eat more?'].map(
          (x) => B(x, 'ask', x),
        ),
      ),
    'Deskwork pulse': pulse,
    'Clear your mind': dump,
    'Top 3': top,
    Sleep: sleep,
    'Food & water': food,
    'Move my body': move,
    'Daily Fuel & Essentials': () => capsules('essentials'),
    'Check-in': checkin,
    Habits: () => capsules('habits'),
    Reading: reading,
    Streaks: streaks,
    'One line a day': journal,
    'Work left': () =>
      [...s.workSummary.overdue, ...s.workSummary.tasks].map(task).join('') +
      B('+ Task', 'quick', 'task'),
    'Coming up': () =>
      s.upcoming.map(task).join('') + link('Calendar', 'Open Calendar →'),
    Clients: () => clientCards(clients.slice(0, 3)),
  };
  function layout() {
    const saved = s.widgets.filter((x) => Object.hasOwn(cards, x.key));
    return [
      ...saved,
      ...Object.keys(cards)
        .filter((k) => !saved.some((x) => x.key === k))
        .map((key) => ({ key, hidden: false })),
    ];
  }
  function layoutEditor() {
    return card(
      'Widgets & layout',
      layout()
        .map(({ key, hidden }, i, a) =>
          group(
            check(key, !hidden, 'layout', i + ':0'),
            i ? B('↑', 'layout', i + ':-1') : '',
            i < a.length - 1 ? B('↓', 'layout', i + ':1') : '',
          ),
        )
        .join(''),
    );
  }
  function overview() {
    const hour = new Date().getHours();
    return (
      group(
        '<h1>Good ' +
          (hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening') +
          ', ' +
          h(p.name) +
          '</h1>',
        B(editing ? 'Done' : 'Edit widgets', 'customize'),
      ) +
      strip() +
      '<div id="advisorNext"></div>' +
      '<p>' +
      h(
        s.workSummary.next
          ? 'Next · ' +
              s.workSummary.next.title +
              ' · ' +
              s.workSummary.next.date_key +
              ' ' +
              s.workSummary.next.start_time
          : 'No upcoming blocks',
      ) +
      '</p>' +
      note +
      (editing ? layoutEditor() : '') +
      '<div class="bento">' +
      layout()
        .filter((x) => !x.hidden)
        .map((x) => card(x.key, cards[x.key]()))
        .join('') +
      '</div>'
    );
  }
  const lifeTabs = [
    'Week',
    'Water',
    'Meals',
    'Workouts',
    'Recovery',
    'Habits',
    'Reading',
    'Custom',
  ];
  const controls = (k, x) =>
    group(
      B('Edit', 'edit', k + ':' + x.id),
      B('Delete', 'delete', k + ':' + x.id),
    );
  const records = (k) =>
    on(k)
      .map((x) =>
        group(
          h(
            [
              x.title || x.name || x.label || x.amount_ml,
              x.unit || '',
              x.note || x.notes || '',
              k === 'water'
                ? 'ml'
                : k === 'meals'
                  ? (x.calories ?? '—') +
                    ' kcal · ' +
                    (x.protein_g ?? '—') +
                    ' g protein'
                  : k === 'custom'
                    ? x.value
                    : '',
            ].join(' '),
          ),
          controls(k, x),
        ),
      )
      .join('');
  function weekBlock(x) {
    const key = x.id + ':' + x.date_key;
    const move = !x.session_id && !x.is_completed ? B('Move', 'movePlan', key) : '';
    if (x.item_type !== 'workout') return taskRow(x, move);
    const action = x.session_id
      ? B('Edit session', 'edit', 'workouts:' + x.session_id)
      : x.date_key <= local()
        ? B('Log session', 'logSession', key)
        : '';
    return taskRow({ ...x, title: 'Workout · ' + x.title }, action + move);
  }
  async function movePlan(id, day) {
    const path = 'calendar/' + id + '/move';
    const plan = await request(path + '?date=' + day);
    drawer('Move ' + plan.title,
      '<p>' + h([fmt(day), plan.start_time, plan.end_time].filter(Boolean).join(' · ')) +
      '</p><small>Only this occurrence will move. The time stays the same.</small>' +
      plan.choices.map(({ day: to, reason }) => reason
        ? group(fmt(to), h(reason))
        : group(B('Move to ' + fmt(to), 'confirmMove', JSON.stringify({
            path, date_key: day, to, version: plan.version,
          })))).join(''));
  }
  function dailyChecklist(day) {
    const list = (kind, logs, key) => {
      const done = new Set(logs.filter((x) => x.date_key === day).map((x) => x[key]));
      return s[kind].map((x) =>
        group(check(x.title, done.has(x.id), 'dailyCheck', kind + ':' + x.id + ':' + day)),
      ).join('');
    };
    drawer('Checklist · ' + fmt(day),
      (s.habits.length ? '<h3>Habits</h3>' + list('habits', s.habitLogs, 'habit_id') : '') +
      (s.essentials.length ? '<h3>Essentials</h3>' + list('essentials', s.essentialLogs, 'essential_id') : ''));
  }
  async function weeklyReview() {
    const { current, previous } = await request('weekly-review?date=' + d);
    const range = (x) => fmt(x.first) + ' – ' + fmt(x.last);
    const done = (x) => x.total ? x.done + ' / ' + x.total : 'None planned';
    const count = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
    const metrics = [
      ['Tasks completed', (x) => done(x.tasks)],
      ['Priorities completed', (x) => done(x.priorities)],
      ['Workouts', (x) => x.sessions ? count(x.sessions, 'session') + ' on ' + count(x.trainingDays, 'day') : missing],
      ['Training time', (x) => x.minutes == null ? missing : x.minutes + ' min (' + x.timed + '/' + x.sessions + ' timed)'],
      ['Average sleep', (x) => x.sleep == null ? missing : x.sleep.toFixed(1) + ' h (' + count(x.nights, 'night') + ')'],
      ['Average daily water', (x) => x.water == null ? missing : Math.round(x.water) + ' ml (' + count(x.waterDays, 'day') + ')'],
      ['Days with habit check-ins', (x) => x.habitDays || missing],
    ];
    drawer('Weekly review',
      '<h3>' + range(current) + '</h3><small>Compared with ' + range(previous) +
      '. Averages include logged days only.</small>' +
      metrics.map(([name, value]) =>
        '<p><b>' + name + '</b><br>' + value(current) +
        ' <small>· Previous week: ' + value(previous) + '</small></p>',
      ).join('') +
      '<h3>Unfinished priorities</h3>' +
      (current.unfinished.length
        ? '<small>Copy to the first free slot. The original stays in place.</small>' +
          current.unfinished.map((x) => group(
            h(fmt(x.date_key) + ' · ' + x.text),
            B('Copy to another day', 'copyPriority', JSON.stringify(x)),
          )).join('')
        : 'No unfinished priorities for these dates.'));
  }
  function weekPlan() {
    const logged = sum(s.weekPlan, 'sessions');
    const planned = sum(s.weekPlan, 'planned');
    return (
      group(
        B('Previous week', 'date', shift(d, -7)),
        B('Today', 'date', local()),
        B('Next week', 'date', shift(d, 7)),
        B('Focus report', 'focusReport'),
        s.week[0] <= local() ? B('Weekly review', 'weeklyReview') : '',
      ) +
      '<h3>' + fmt(s.week[0]) + ' – ' + fmt(s.week[6]) + '</h3>' +
      meter('Workouts logged', logged || null, p.workouts_per_week) +
      group(
        '<b>Weekly goal · ' + p.workouts_per_week + '</b>',
        planned + ' open workout blocks',
        sum(s.weekPlan, 'openTasks') + ' open tasks',
      ) +
      s.weekPlan.map((row) => {
        const day = row.day;
        const facts = [
          row.openTasks + ' open tasks',
          row.sessions ? row.sessions + ' logged workouts' : '',
          row.restDay ? 'Rest day' : '',
          row.restDay && row.planned ? 'Workout planned on rest day' : '',
        ].filter(Boolean);
        return (
          '<section class="week-day">' +
          group(
            B(fmt(day), 'date', day, day === d ? 'current' : ''),
            B('+ Task', 'planTask', day),
            B('+ Plan workout', 'planWorkout', day),
            B(row.restDay ? 'Clear rest day' : 'Mark rest day', 'weekRest', day),
            day <= local() && (s.habits.length || s.essentials.length)
              ? B('Checklist', 'checklist', day) : '',
          ) +
          '<b>' + facts.join(' · ') + '</b>' +
          group(
            'Sleep · ' + (row.sleep == null ? missing : row.sleep + ' h'),
            s.habits.length ? 'Habits done · ' + (row.habitsDone ?? missing) : '',
          ) +
          s.calendar
            .filter((x) => x.date_key === day && ['task', 'workout'].includes(x.item_type))
            .map(weekBlock)
            .join('') +
          '</section>'
        );
      }).join('')
    );
  }
  function repeatWorkout() {
    const last = s.workouts
      .filter((x) => x.date_key <= d && JSON.parse(x.exercises_json).length)
      .sort((a, b) => (b.date_key + b.created_at).localeCompare(a.date_key + a.created_at))[0];
    return last
      ? group(B('Repeat exercises', 'repeatWorkout', last.id), h(last.title), fmt(last.date_key))
      : '';
  }
  function lifePage() {
    const k = life.toLowerCase(),
      volume = {};
    for (const w of s.workouts.filter((x) => s.nights.includes(x.date_key)))
      for (const e of JSON.parse(w.exercises_json))
        volume[e.muscle_group] =
          (volume[e.muscle_group] || 0) + e.sets * e.reps * e.weight_kg;
    const pages = {
      Week: weekPlan,
      Water: () =>
        food() +
        weekly(s.water, 'amount_ml', p.water_ml) +
        form('profile', field('water_ml', p.water_ml, 'number')) +
        records(k),
      Meals: () =>
        food() +
        ['calories', 'protein_g', 'carbs_g', 'fats_g']
          .map(
            (c) =>
              c +
              ' · 7 days' +
              weekly(
                s.meals,
                c,
                Math.max(
                  1,
                  ...s.nights.map((day) =>
                    sum(
                      s.meals.filter((x) => x.date_key === day),
                      c,
                    ),
                  ),
                ),
              ),
          )
          .join('') +
        records(k),
      Workouts: () =>
        move() +
        repeatWorkout() +
        '<h3>7-day training volume · kg × reps</h3>' +
        [...new Set(['forearms', 'biceps', 'triceps', ...Object.keys(volume)])]
          .map((x) => group(h(x), volume[x] ?? missing))
          .join('') +
        records(k),
      Recovery: () =>
        sleep() +
        checkin() +
        range('stress_score', rec()) +
        check('Rest day', rec().is_rest_day, 'recover', 'is_rest_day') +
        B('Edit recovery', 'quick', 'recovery'),
      Habits: () =>
        capsules('habits', true) +
        '<h2>Essentials</h2>' +
        capsules('essentials', true) +
        '<h2>Streaks</h2>' +
        streaks(),
      Reading: () =>
        reading() +
        s.books.map((x) => B(h(x.title), 'book', x.id)).join('') +
        weekly(s.reading, 'pages', p.reading_pages) +
        journal() +
        s.journal
          .map((x) =>
            group(B(x.date_key, 'date', x.date_key), h(x.one_line_text)),
          )
          .join(''),
      Custom: () => B('+ Log metric', 'quick', 'custom') + records(k),
    };
    return (
      '<h1>Life</h1>' +
      group(
        ...lifeTabs.map((x) => B(x, 'life', x, x === life ? 'current' : '')),
      ) +
      (life === 'Week' ? '' : strip()) +
      note +
      card(life, pages[life](), 'narrow')
    );
  }

  const types = {
    task: 'Task',
    calendar: 'Calendar Block',
    water: 'Water',
    meals: 'Meal',
    workouts: 'Workout',
    recovery: 'Sleep/Recovery',
    habits: 'Habit',
    sprint: 'Sprint',
    workflow: 'Workflow',
    essentials: 'Essential',
    reading: 'Book',
    streaks: 'Streak',
    custom: 'Custom tracker',
    mindmap: 'Focus',
  };
  const exercise = (e = {}) =>
    '<fieldset>' +
    field('name', e.name, 'text', 'required') +
    select('muscle_group', e.muscle_group, [
      'forearms',
      'biceps',
      'triceps',
      'chest',
      'back',
      'shoulders',
      'legs',
      'other',
    ]) +
    group(
      ...['sets', 'reps', 'weight_kg'].map((k) =>
        field(
          k,
          e[k] ?? (k === 'weight_kg' ? 0 : 1),
          'number',
          'min="0" step="any" required',
        ),
      ),
    ) +
    B('Remove exercise', 'dropRow') +
    '</fieldset>';
  const mins = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : 0);
  const clock = (m) =>
    String(Math.floor(m / 60)).padStart(2, '0') +
    ':' +
    String(m % 60).padStart(2, '0');
  function quick(k = 'task', x = {}) {
    if (k === 'workflow' || k === 'sprint') {
      modal.close();
      return k === 'workflow' ? builder() : openSprintDialog();
    }
    if (k === 'recovery') x = rec();
    const fields = (list, t = 'text') =>
      list
        .split(' ')
        .map((key) =>
          field(key, x[key], t, t === 'number' ? 'step="any" min="0"' : ''),
        )
        .join('');
    const tick = (key) =>
      '<label>' +
      input(key, 1, 'checkbox', x[key] ? 'checked' : '') +
      key.replaceAll('_', ' ') +
      '</label>';
    const title = field(
      'title',
      x.title || (k === 'workouts' ? 'Arm training' : ''),
      'text',
      'required',
    );
    const all = {
      calendar: () =>
        title +
        select('item_type', x.item_type || 'event', [
          'task',
          'event',
          'dsa',
          'client',
          'meal',
          'habit',
          'workout',
        ]) +
        fields('start_time end_time', 'time') +
        select('recurrence', x.recurrence, [
          'none',
          'daily',
          'weekdays',
          'weekly',
        ]) +
        group(
          ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(
            (label, i) =>
              '<label>' +
              input(
                'weekday',
                i,
                'checkbox',
                JSON.parse(x.recurrence_days_json || '[]').includes(i)
                  ? 'checked'
                  : '',
              ) +
              label +
              '</label>',
          ),
        ) +
        fields('notes'),
      task: () =>
        title + input('item_type', 'task', 'hidden') + fields('notes'),
      meals: () =>
        '<small>Vegetarian whole foods · estimated presets, adjust to your portion</small>' +
        group(...s.presets.map(([name], i) => B(h(name), 'preset', i))) +
        fields('name meal_type') +
        fields('calories protein_g carbs_g fats_g', 'number') +
        '<label>' +
        input('vegetarian', 1, 'checkbox', 'required') +
        'Vegetarian ingredients only, no supplemental powders</label>',
      water: () => fields('amount_ml', 'number') + fields('note'),
      workouts: () =>
        title +
        fields('split_type') +
        fields('duration_min intensity_rpe', 'number') +
        fields('notes') +
        '<div id="exerciseRows">' +
        JSON.parse(x.exercises_json || '[]')
          .map(exercise)
          .join('') +
        '</div>' +
        B('+ Exercise', 'exercise') +
        (x.plan_id
          ? input('plan_id', x.plan_id, 'hidden') +
            '<small>Saving completes this calendar occurrence only. Deleting the log later keeps the calendar checkmark.</small>'
          : x.id
          ? ''
          : field('schedule', '', 'time') +
            '<small>Optional · add a calendar block</small>'),
      recovery: () =>
        fields(
          'sleep_hours energy_score mood_score focus_score stress_score soreness_score',
          'number',
        ) +
        fields('bedtime wake_time', 'time') +
        tick('is_rest_day') +
        tick('wind_down_done') +
        fields('notes'),
      habits: () => title + tick('habit_of_week'),
      essentials: () => title,
      streaks: () =>
        title +
        field('start_date', x.start_date || d, 'date') +
        tick('use_joker_shield') +
        '<small>One slip uses the shield instead of resetting the streak.</small>',
      reading: () =>
        title + field('target', x.target || p.reading_pages, 'number'),
      custom: () => fields('category label value unit notes'),
      mindmap: () =>
        title +
        select('status', x.status, ['open', 'active', 'done']) +
        fields('progress_pct', 'number') +
        fields('target_metric') +
        select('linked_route', x.linked_route, [
          '',
          ...names.map((x) => x.toLowerCase()),
        ]) +
        (x.parent_id && !x.id ? input('parent_id', x.parent_id, 'hidden') : ''),
    };
    const planned = k === 'workouts' && (x.plan_id || x.id?.startsWith('plan-'));
    const tabs = !x.id && !planned
      ? group(
          ...Object.keys(types)
            .slice(0, 9)
            .map((t) => B(types[t], 'quick', t, t === k ? 'current' : '')),
        )
      : '';
    const extra =
      k === 'mindmap' && x.id
        ? group(
            B('Add child', 'child', x.id),
            names.some((n) => n.toLowerCase() === x.linked_route)
              ? link(x.linked_route, 'Open page')
              : '',
            x.parent_id ? B('Delete', 'delete', 'mindmap:' + x.id) : '',
          )
        : '';
    drawer(
      x.id ? 'Edit ' + types[k] : planned ? 'Log planned workout' : 'Quick Add · ' + types[k],
      tabs +
        form(
          k,
          ([
            'calendar',
            'task',
            'workouts',
            'meals',
            'water',
            'recovery',
            'custom',
          ].includes(k)
            ? field('date_key', x.origin || x.date_key || d, 'date', planned ? 'readonly' : 'required')
            : '') + all[k](),
          x.id,
        ) +
        extra +
        (k === 'calendar' && x.id
          ? B('Delete series / item', 'delete', 'calendar:' + x.id)
          : ''),
    );
  }
  const routes = ['All', 'Tasks', 'DSA', 'Workouts', 'Meals', 'Client Work'];
  function planner() {
    const dates = mode === 'Day' ? [d] : s.week;
    const list = (mode === 'Month' ? s.month : s.calendar).filter(
      (x) =>
        (filter === 'All' ||
          x.item_type ===
            ['', 'task', 'dsa', 'workout', 'meal', 'client'][
              routes.indexOf(filter)
            ]) &&
        x.title.toLowerCase().includes(search.toLowerCase()),
    );
    const tasks = list.filter(
      (x) => !x.start_time && dates.includes(x.date_key),
    );
    const head =
      '<h1>Calendar</h1>' +
      group(
        B('Focus report', 'focusReport'),
        B('‹', 'step', -1),
        input('month', d.slice(0, 7), 'month', 'id="month"'),
        B('›', 'step', 1),
        B('Today (' + local().slice(-2) + ')', 'date', local()),
        ...['Day', 'Week', 'Month'].map((x) =>
          B(x, 'mode', x, mode === x ? 'current' : ''),
        ),
        B('＋', 'quick', 'calendar', 'primary'),
      ) +
      group(
        input(
          'search',
          search,
          'search',
          'id="find" placeholder="Search calendar"',
        ),
        ...routes.map((x) => B(x, 'filter', x, filter === x ? 'current' : '')),
      ) +
      group(
        input(
          'prompt',
          '',
          'text',
          'id="dump" placeholder="Try: dentist tue 4pm"',
        ),
        B('Sort it', 'sort'),
      ) +
      '<div id="preview"></div>' +
      '<p>' +
      list.filter(
        (x) =>
          !x.is_completed &&
          x.item_type === 'task' &&
          (mode !== 'Day' || x.date_key === d),
      ).length +
      ' pending tasks</p>';
    if (mode === 'Month') {
      const first = d.slice(0, 8) + '01',
        offset = (new Date(first).getUTCDay() + 6) % 7;
      return (
        head +
        '<div class="month">' +
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
          .map((x) => '<small>' + x + '</small>')
          .join('') +
        '<i style="display:' +
        (offset ? 'block' : 'none') +
        ';grid-column:span ' +
        offset +
        '"></i>' +
        Array.from(
          { length: new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate() },
          (_, i) => {
            const day = shift(first, i);
            return '<div class="monthDay">' +
              B(i + 1, 'day', day, day === d ? 'current' : '') +
              list.filter((x) => x.date_key === day).map((x) =>
                '<div>' + focusButton(x, true) + B(h(x.title), 'day', day, x.item_type) + '</div>',
              ).join('') + '</div>';
          },
        ).join('') +
        '</div>'
      );
    }
    const hours = Array.from({ length: 24 }, (_, i) => i);
    const scheduled = flows.filter(
      (x) =>
        x.is_enabled &&
        x.freq === 'daily' &&
        x.at &&
        x.name.toLowerCase().includes(search.toLowerCase()),
    );
    const column = (day) => {
      const blocks = list.filter((x) => x.date_key === day && x.start_time);
      const automate =
        filter === 'All'
          ? scheduled
              .map(
                (x) =>
                  '<a class="flowtime" href="#/workflows" style="top:' +
                  mins(x.at) +
                  'px">' +
                  h(x.at + ' ' + x.name) +
                  '</a>',
              )
              .join('')
          : '';
      const overlaps = blocks.map((x, i) => {
        const end = (a) =>
          a.end_time ? mins(a.end_time) : mins(a.start_time) + 30;
        const intersect = blocks.filter(
          (a) => mins(a.start_time) < end(x) && end(a) > mins(x.start_time),
        );
        return {
          left: (100 * intersect.indexOf(x)) / intersect.length,
          width: 100 / intersect.length,
        };
      });
      return `<div class="column" data-day="${day}">${hours.map((i) => B('', 'slot', day + ':' + i, 'slot')).join('')}${automate}${blocks
        .map((x, i) => {
          const start = mins(x.start_time),
            height = x.end_time ? mins(x.end_time) - start : 30;
          return `<div class="block ${x.item_type} ${x.is_completed ? 'done' : ''}" data-item="${x.id}" style="top:${start}px;height:${height}px;left:${overlaps[i].left}%;width:${overlaps[i].width}%" title="${h(x.title)}">${focusButton(x, true)}${B(x.is_completed ? '✓' : '○', 'calToggle', x.id + ':' + day)}${x.start_time} ${h(x.title)}<i></i></div>`;
        })
        .join('')}${day === local() ? '<div id="nowLine"></div>' : ''}</div>`;
    };
    const total = s.calendar.reduce(
      (v, x) =>
        v +
        (x.start_time
          ? x.end_time
            ? mins(x.end_time) - mins(x.start_time)
            : 30
          : 0),
      0,
    );
    return (
      head +
      group(
        ...[
          ...s.workSummary.overdue.filter(
            (x) =>
              !tasks.some((t) => t.id === x.id) &&
              x.title.toLowerCase().includes(search.toLowerCase()) &&
              ['All', 'Tasks'].includes(filter),
          ),
          ...tasks,
        ].map(task),
      ) +
      `<div id="gridScroll"><div class="week" style="grid-template-columns:56px repeat(${dates.length},minmax(125px,1fr))"><div></div>${dates.map((day) => B(fmt(day), 'day', day, 'dayhead ' + (day === d ? 'current' : ''))).join('')}<div>${hours.map((i) => '<small class="hour">' + (i % 12 || 12) + (i < 12 ? ' AM' : ' PM') + '</small>').join('')}</div>${dates.map(column).join('')}</div></div>` +
      group(
        B('Earlier hours', 'hours', 0),
        B('Later hours', 'hours', 900),
        B(
          'Today’s Focus',
          'hours',
          mins(new Date().toTimeString().slice(0, 5)) - 150,
        ),
      ) +
      '<details><summary>The Week in Numbers</summary>' +
      (total / 60).toFixed(2) +
      ' scheduled hours · ' +
      s.calendar.filter((x) => x.is_completed && x.item_type === 'task')
        .length +
      ' completed tasks · ' +
      s.workouts.filter((x) => s.week.includes(x.date_key)).length +
      ' workouts · ' +
      s.calendar.filter((x) => x.is_completed && x.item_type === 'dsa').length +
      ' DSA done</details>' +
      group(
        ...s.workSummary.sprints.map((x) => link('Sprints', x.title)),
        ...flows
          .filter((x) => x.is_enabled && x.freq === 'daily')
          .map((x) => link('Workflows', x.at + ' ' + x.name)),
      )
    );
  }
  function nowLine() {
    if ($('nowLine'))
      $('nowLine').style.top =
        mins(new Date().toTimeString().slice(0, 5)) + 'px';
  }
  setInterval(nowLine, 60000);
  let drag;
  view.addEventListener('pointerdown', (e) => {
    const block = e.target.closest('.block');
    if (!block || e.target.closest('button')) return;
    block.setPointerCapture(e.pointerId);
    const day = block.parentElement.dataset.day;
    drag = {
      block,
      day,
      x: e.clientX,
      y: e.clientY,
      start: block.offsetTop,
      length: block.offsetHeight,
      resize: e.target.tagName === 'I',
      row: s.calendar.find(
        (x) => x.id === block.dataset.item && x.date_key === day,
      ),
    };
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const a = drag,
      delta = Math.round((e.clientY - a.y) / 15) * 15;
    const cols = [...view.querySelectorAll('.column')];
    const dx = a.resize
      ? 0
      : Math.round((e.clientX - a.x) / a.block.parentElement.offsetWidth);
    const col =
      cols[cols.indexOf(a.block.parentElement) + dx] || a.block.parentElement;
    a.to = col.dataset.day;
    a.time = a.resize
      ? a.start
      : Math.max(0, Math.min(1440 - a.length, a.start + delta));
    a.duration = a.resize
      ? Math.max(15, Math.min(1440 - a.start, a.length + delta))
      : a.length;
    a.block.style.transform =
      'translate(' +
      (col.offsetLeft - a.block.parentElement.offsetLeft) +
      'px,' +
      (a.time - a.start) +
      'px)';
    a.block.style.height = a.duration + 'px';
    a.block.classList.add('dragging');
  });
  view.addEventListener('pointercancel', () => {
    drag = null;
    paint();
  });
  view.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const a = drag;
    drag = null;
    a.block.classList.remove('dragging');
    if (
      !a.to ||
      (a.day === a.to && a.start === a.time && a.duration === a.length)
    )
      return quick('calendar', a.row);
    const b = {
      id: a.row.id,
      date_key: a.to,
      occurrence: a.day,
      start_time: clock(a.time),
      end_time: clock(Math.min(1439, a.time + a.duration)),
    };
    put('calendar', b).catch((e) => {
      toast(e.message);
      paint();
    });
  });
  let pixelYear;
  function goals() {
    const center = s.mindmap.find((x) => !x.parent_id),
      nodes = s.mindmap.filter((x) => x.parent_id);
    const point = (i, r, n = 8) => [
      50 + Math.sin((i * 2 * Math.PI) / n) * r,
      50 - Math.cos((i * 2 * Math.PI) / n) * r,
    ];
    const poly = (scores) =>
      scores.map((x, i) => point(i, x * 4).join(',')).join(' ');
    const scores = s.pillars.map(
      (k) => on('life-wheel').find((x) => x.pillar === k)?.score,
    );
    const year = pixelYear || p.year_number;
    const map = `<div class="map"><svg viewBox="0 0 100 100">${nodes
      .map((x, i) => {
        const [a, b] = point(i, 36, nodes.length),
          j = nodes.findIndex((t) => t.id === x.parent_id),
          [cx, cy] = j < 0 ? [50, 50] : point(j, 36, nodes.length);
        return `<line x1="${cx}" y1="${cy}" x2="${a}" y2="${b}"/>`;
      })
      .join('')}</svg>${[center, ...nodes]
      .map((x, i) => {
        const [a, b] = point(i - 1, i ? 36 : 0, nodes.length);
        return `<button data-os="edit" data-arg="mindmap:${x.id}" style="left:${a}%;top:${b}%">${h(x.title)}<small>${x.progress_pct != null ? x.progress_pct + '%' : h(x.status)}</small></button>`;
      })
      .join('')}</div>`;
    const radar = `<svg class="radar" viewBox="0 0 100 100">${[2, 4, 6, 8, 10].map((n) => `<polygon points="${poly(Array(8).fill(n))}"/>`).join('')}<polygon id="shape" points="${poly(scores.map((x) => x || 0))}"/></svg>`;
    return (
      '<h1>Goals</h1><div id="advisorHub"></div>' +
      strip() +
      '<div class="bento">' +
      card('Mind Maps', map) +
      card(
        'Life Wheel',
        radar +
          form(
            'wheel',
            s.pillars
              .map(
                (k, i) =>
                  field(
                    k,
                    scores[i] || 1,
                    'range',
                    'min="1" max="10" data-logged="' +
                      (scores[i] ? 1 : 0) +
                      '"',
                  ) +
                  '<output>' +
                  h(scores[i] ?? missing) +
                  '</output>',
              )
              .join('') +
              '<p id="lowest">' +
              (scores.some(Boolean)
                ? 'Lowest right now: ' +
                  s.pillars[scores.indexOf(Math.min(...scores.filter(Boolean)))]
                : missing) +
              '</p>',
          ),
      ) +
      '</div>' +
      card(
        year + ' · Year in Pixels',
        group(
          B('Previous year', 'year', year - 1),
          B('Current year', 'year', new Date().getFullYear()),
          B('Next year', 'year', year + 1),
        ) +
          '<div class="pixels">' +
          Array.from(
            { length: new Date(year, 1, 29).getDate() === 29 ? 366 : 365 },
            (_, i) => {
              const key = shift(year + '-01-01', i),
                count = s.activity[key] || 0;
              return `<i title="${key} · ${count} activities" style="opacity:${Math.min(1, 0.13 + 0.19 * count)}"></i>`;
            },
          ).join('') +
          '</div><small id="pixelInfo">Hover for daily activity</small>',
      ) +
      card(
        'Keystone milestones',
        form(
          'profile',
          field('year_theme', p.year_theme) +
            field('year_number', year, 'number') +
            field('milestones', p.milestones),
        ) + B('Copy Review for Jerry', 'copy'),
      )
    );
  }

  function talk(message) {
    modal.close();
    ask();
    $('question').value = message === 'Add to my list' ? 'Add ' : message;
    if (message && message !== 'Add to my list') $('localChat').requestSubmit();
  }
  window.confirmQuickLog = (root, confirm) => {
    const b = document.createElement('button');
    b.textContent = 'Confirm Log';
    b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try {
        await write(
          confirm.route,
          { date_key: local(), ...confirm.body },
          confirm.route === 'recovery' ? 'PUT' : 'POST',
        );
        b.textContent = 'Saved';
      } catch (e) {
        b.disabled = false;
        b.textContent = e.message;
      }
    };
    root.append(b);
  };
  const find = (k, id) =>
    (k === 'calendar'
      ? [...s.calendar, ...s.month, ...s.upcoming, ...s.workSummary.overdue]
      : s[k]
    ).find((x) => x.id === id);
  async function act(action, arg, button) {
    const [k, id, date] = arg.split(':');
    switch (action) {
      case 'startFocus': {
        const item = [...s.calendar, ...s.month, ...s.upcoming, ...s.workSummary.overdue]
          .find((x) => x.id === k && x.date_key === id);
        if (!item) return toast('Refresh to see this block');
        return prepareFocus('calendar', k, id, item.title);
      }
      case 'priorityFocus': {
        const title = document.querySelector('[data-slot="' + arg + '"]').value;
        if (!title.trim()) return toast('Enter a priority first');
        await prioritySave;
        return prepareFocus('top3', d + ':' + arg, d, title);
      }
      case 'openFocus': {
        const data = await request('focus');
        syncFocus(data.active, data.now);
        return showFocus();
      }
      case 'focusReport':
        return focusReport();
      case 'beginFocus': {
        if (!$('focusPlan').reportValidity()) return;
        const x = await request('focus/start', 'POST', {
          ...JSON.parse(arg), category: $('focusCategory').value,
          planned: +$('focusPlan').value, sprint: $('focusSprint').value,
        });
        syncFocus(x, x.now);
        return showFocus();
      }
      case 'pauseFocus':
      case 'resumeFocus': {
        const x = await request(action === 'pauseFocus' ? 'focus/pause' : 'focus/resume', 'POST', { id: arg });
        return syncFocus(x, x.now);
      }
      case 'cancelFocus':
      case 'finishFocus': {
        const cancel = action === 'cancelFocus';
        if (cancel && !confirm('Discard this timer without saving time or completing the item?')) return;
        const x = await request(cancel ? 'focus/cancel' : 'focus/finish', 'POST', { id: arg });
        modal.close();
        syncFocus(null, Date.now());
        await load();
        if (!cancel) drawer('Focus saved',
          '<h2>' + h(x.title) + '</h2><p>' + h(x.category) + ' · ' + x.planned +
          ' min planned · ' + duration(x.elapsed) + ' actual</p><p>' +
          (x.completed ? 'Item complete.' : 'Item changed or removed. Only time was saved.') +
          (x.sprint ? (x.credited ? ' Sprint checked in today.' : ' Sprint unavailable.') : '') +
          '</p>' + B('Done', 'close'));
        return;
      }
      case 'menu':
        document.body.classList.toggle('expanded');
        break;
      case 'bell':
        drawer(
          'Notifications & approvals',
          alerts()
            .map(([n, label, to]) => group(link(to, n + ' · ' + label)))
            .join('') || 'All caught up',
        );
        break;
      case 'avatar':
        drawer(
          p.name,
          `<p>${p.water_ml} ml · ${p.calories_kcal} kcal · ${p.protein_g} g protein · ${p.sleep_hours} h sleep</p>` +
            group(link('Life'), link('Settings')),
        );
        break;
      case 'weeklyReview':
        return weeklyReview();
      case 'copyPriority': {
        const source = JSON.parse(arg);
        const first = source.date_key < local() ? local() : shift(source.date_key, 1);
        return drawer('Copy priority',
          '<p>' + h(source.text) + '</p>' +
          field('Destination date', first, 'date', 'id="priorityDate" min="' + first + '" required') +
          group(B('Back', 'weeklyReview'), B('Copy to first free slot', 'savePriority', arg, 'primary')));
      }
      case 'savePriority': {
        const source = JSON.parse(arg);
        const input = $('priorityDate');
        if (!input.reportValidity()) return;
        const to = input.value;
        const normalize = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();
        const occupied = s.top3.filter((x) => x.date_key === to && x.text?.trim());
        if (occupied.some((x) => normalize(x.text) === normalize(source.text)))
          throw Error('This priority is already on that day');
        if (occupied.length >= 3) throw Error('All three priorities are filled. Choose another day.');
        const result = await write('top3/copy', {
          source: source.id, text: source.text, to,
        });
        modal.close();
        return toast('Copied to ' + fmt(result.date_key) + ' · Priority ' + result.slot);
      }
      case 'movePlan':
        return movePlan(k, id);
      case 'confirmMove': {
        const { path, date_key, to, version } = JSON.parse(arg);
        await request(path, 'POST', { date_key, to, version });
        modal.close();
        await changeDate(to);
        return toast('Moved to ' + fmt(to));
      }
      case 'weekRest': {
        const row = s.weekPlan.find((x) => x.day === arg);
        return put('recovery', { date_key: arg, is_rest_day: +!row.restDay });
      }
      case 'checklist':
        return dailyChecklist(arg);
      case 'dailyCheck':
        await write(k + '/' + id + '/toggle', { date_key: date });
        if (modal.open && modal.contains(button)) dailyChecklist(date);
        return;
      case 'logSession': {
        const block = s.calendar.find((x) => x.id === k && x.date_key === id);
        if (!block) return toast('Refresh the weekly plan');
        return quick('workouts', { title: block.title, date_key: block.date_key, plan_id: block.id });
      }
      case 'planTask':
        return quick('task', { date_key: arg });
      case 'planWorkout':
        return quick('calendar', { item_type: 'workout', date_key: arg });
      case 'repeatWorkout': {
        const { title, split_type, exercises_json } = find('workouts', arg);
        return quick('workouts', { title, split_type, exercises_json });
      }
      case 'quick':
        return quick(arg || 'task');
      case 'close':
        modal.close();
        break;
      case 'ask':
        talk(arg);
        break;
      case 'orb':
        talk($('orbText').value);
        break;
      case 'digest':
        digestButton.click();
        break;
      case 'logs':
        openOps();
        break;
      case 'challenge':
        if (confirm('Start ' + JSON.parse(arg).title + '?')) {
          await startSprint(JSON.parse(arg));
          await load();
        }
        break;
      case 'pitch':
        drawer(
          'Pitch · ' + arg,
          '<pre>' +
            h(
              (await request('clients/' + encodeURIComponent(arg) + '/pitch'))
                .content,
            ) +
            '</pre>',
        );
        break;
      case 'backup':
        await request('backup', 'POST', {});
        toast('SQLite snapshot saved');
        location.hash = '#/settings#backup';
        return load();
      case 'recoverWorkspace':
        if (confirm('Recover a complete copy in a separate local folder?')) {
          const r = await request('backup/recover', 'POST', {
            file: arg,
            confirm: arg,
          });
          drawer(
            'Workspace recovered',
            '<p>The active workspace is unchanged. Your recovered SQLite file is in</p><pre>' +
              h(r.recovered) +
              '</pre><p>See the README for switching workspaces.</p>',
          );
        }
        break;
      case 'restore':
        if (confirm('Replace personal records with this snapshot?')) {
          await request('backup/restore', 'POST', { file: arg, confirm: arg });
          await load();
          toast('Personal data restored');
        }
        break;
      case 'theme':
      case 'accent': {
        const f = button.form;
        f.elements[action].value = arg;
        if (action === 'theme') f.elements.accent.value = '';
        applyLook(Object.fromEntries(new FormData(f)));
        break;
      }
      case 'layout': {
        const a = layout(),
          i = +k,
          j = i + Number(id);
        if (j === i) a[i].hidden = !a[i].hidden;
        else [a[i], a[j]] = [a[j], a[i]];
        return put('widgets', { layout: a });
      }
      case 'customize':
        editing = !editing;
        paint();
        break;
      case 'date':
        return changeDate(arg);
      case 'day':
        mode = 'Day';
        return changeDate(arg);
      case 'step':
        return changeDate(
          mode === 'Month'
            ? shift(d.slice(0, 8) + '01', +arg > 0 ? 32 : -1).slice(0, 8) + '01'
            : shift(d, Number(arg) * (mode === 'Week' ? 7 : 1)),
        );
      case 'mode':
        mode = arg;
        paint();
        break;
      case 'filter':
        filter = arg;
        paint();
        break;
      case 'hours':
        $('gridScroll').scrollTop = Number(arg);
        break;
      case 'slot':
        return quick('calendar', {
          date_key: k,
          start_time: clock(id * 60),
          end_time: clock(Math.min(1439, id * 60 + 60)),
        });
      case 'calToggle':
        return write('calendar/' + k + '/toggle', { date_key: id });
      case 'example':
        $('dump').value += ($('dump').value ? '\n' : '') + arg;
        break;
      case 'sort': {
        const rows = await request('brain-dump', 'POST', {
          date_key: d,
          text: $('dump').value,
        });
        $('preview').innerHTML =
          rows
            .map((x) =>
              group(
                h(
                  x.item_type +
                    ' · ' +
                    x.date_key +
                    ' ' +
                    (x.start_time || '') + (x.end_time ? '–' + x.end_time : '') +
                    ' ' +
                    x.title,
                ),
                B('Confirm', 'confirm', JSON.stringify(x)),
              ),
            )
            .join('') || 'Enter one thought per line';
        break;
      }
      case 'confirm':
        await write('calendar', JSON.parse(arg), 'POST', false);
        button.parentElement.remove();
        if (!$('preview').children.length) await load();
        break;
      case 'water':
        return write('water', { amount_ml: +arg });
      case 'undoWater':
        return write('water/undo');
      case 'shake':
        return write('meals', {
          name: s.presets[0][0],
          calories: 1150,
          protein_g: 32,
        });
      case 'gym':
        return write('workouts', {
          title: 'Gym',
          split_type: 'Quick',
          exercises_json: [],
        });
      case 'recover':
        return put('recovery', { [arg]: !rec()[arg] });
      case 'pages':
        return write('reading', { delta: +arg });
      case 'book': {
        const x = find('books', arg);
        return put('reading', {
          title: x.title,
          target: x.target || p.reading_pages,
        });
      }
      case 'slip': {
        const shield = find('streaks', arg).use_joker_shield;
        await write('streaks/' + arg + '/slip');
        toast(
          shield ? 'Joker used · streak protected' : 'Reset logged',
          B('Undo', 'undoSlip', arg),
        );
        break;
      }
      case 'undoSlip':
        $('toast').hidden = true;
        return write('streaks/' + arg + '/undo');
      case 'priority': {
        const text = view.querySelector('[data-slot="' + arg + '"]').value;
        if (!text.trim()) return toast('Enter a priority first');
        return put('top3', {
          slot: +arg,
          text,
          is_completed: !on('top3').find((x) => x.slot === +arg)?.is_completed,
        });
      }
      case 'toggle':
        return write(k + '/' + id + '/toggle', { date_key: date || d });
      case 'life':
        life = arg;
        paint();
        break;
      case 'edit':
        return quick(k, find(k, id));
      case 'child':
        return quick('mindmap', { parent_id: arg });
      case 'delete':
        if (!confirm('Delete this record?')) break;
      case 'remove':
        await write(k, { id }, 'DELETE');
        modal.close();
        break;
      case 'preset': {
        const [name, cals, protein] = s.presets[+arg],
          f = button.form.elements;
        f.name.value = name;
        f.calories.value = cals ?? '';
        f.protein_g.value = protein ?? '';
        f.vegetarian.checked = true;
        break;
      }
      case 'exercise':
        $('exerciseRows').insertAdjacentHTML('beforeend', exercise());
        break;
      case 'dropRow':
        button.closest('fieldset').remove();
        break;
      case 'year':
        pixelYear = +arg;
        paint();
        break;
      case 'copy':
        await navigator.clipboard.writeText(
          JSON.stringify({
            theme: p.year_theme,
            milestones: p.milestones,
            focus: s.mindmap,
            wheel: on('life-wheel'),
          }),
        );
        toast('Review copied');
        break;
    }
  }
  function report(e) {
    if (modal.open) {
      let out = modal.querySelector('.error');
      if (!out) {
        out = document.createElement('p');
        out.className = 'error';
        modal.append(out);
      }
      out.textContent = e.message;
      out.scrollIntoView();
    } else toast(e.message);
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('#drawer a')) modal.close();
    const b = e.target.closest('[data-os]');
    if (!b) return;
    b.disabled = true;
    act(b.dataset.os, b.dataset.arg || '', b)
      .catch(report)
      .finally(() => (b.disabled = false));
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target,
      k = f.dataset.save;
    if (!k) return;
    e.preventDefault();
    const data = new FormData(f),
      body = Object.fromEntries(data);
    for (const c of f.querySelectorAll('input[type=checkbox]'))
      if (c.name !== 'weekday') body[c.name] = +c.checked;
    if (f.dataset.id) body.id = f.dataset.id;
    try {
      if (k === 'calendar')
        body.recurrence_days_json = data.getAll('weekday').map(Number);
      if (k === 'workouts')
        body.exercises_json = [...f.querySelectorAll('fieldset')].map((row) =>
          Object.fromEntries(
            [...row.querySelectorAll('input,select')].map((c) => [
              c.name,
              c.type === 'number' ? +c.value : c.value,
            ]),
          ),
        );
      if (k === 'look') await put('profile', { look: body });
      else if (k === 'times')
        await put('recovery', {
          ...body,
          sleep_hours:
            ((mins(body.wake_time) - mins(body.bedtime) + 1440) % 1440) / 60,
        });
      else if (k === 'wheel') {
        const scored = Object.fromEntries(
          Object.entries(body).filter(
            ([name]) => +f.elements[name].dataset.logged,
          ),
        );
        if (!Object.keys(scored).length)
          return toast('Move a slider to record a score');
        await put('life-wheel', { scores: scored });
      } else
        await write(
          k === 'task' ? 'calendar' : k,
          body,
          body.id || ['profile', 'recovery'].includes(k) ? 'PUT' : 'POST',
        );
      modal.close();
      toast('Saved');
    } catch (err) {
      report(err);
    }
  });
  document.addEventListener('change', (e) => {
    const c = e.target;
    if (c.dataset.log)
      put('recovery', { [c.dataset.log]: +c.value }).catch(report);
    if (c.dataset.night)
      put('recovery', {
        date_key: c.dataset.night,
        sleep_hours: +c.value,
      }).catch(report);
    if (c.id === 'month' && c.value) changeDate(c.value + '-01');
    if (c.dataset.slot)
      prioritySave = write('top3', { slot: +c.dataset.slot, text: c.value }, 'PUT', false)
        .then((x) => {
          s.top3 = s.top3.filter((t) => t.id !== x.id).concat(x);
        })
        .catch(report);
  });
  let autosave, prioritySave;
  view.addEventListener('input', (e) => {
    const c = e.target;
    if (c.id === 'reflection') {
      clearTimeout(autosave);
      const date_key = d,
        one_line_text = c.value;
      autosave = setTimeout(
        () =>
          write('journal', { date_key, one_line_text }, 'PUT', false)
            .then((x) => {
              s.journal = s.journal.filter((t) => t.id !== x.id).concat(x);
              if (c.isConnected) $('saved').textContent = 'Saved';
            })
            .catch(report),
        350,
      );
    }
    if (c.id === 'find') {
      search = c.value;
      paint();
      $('find').focus();
      $('find').setSelectionRange(search.length, search.length);
    }
    if (c.form?.dataset.save === 'look')
      applyLook(Object.fromEntries(new FormData(c.form)));
    if (
      c.type === 'range' &&
      c.parentElement.nextElementSibling?.tagName === 'OUTPUT'
    )
      c.parentElement.nextElementSibling.textContent = c.value;
    if (c.form?.dataset.save === 'wheel') {
      c.dataset.logged = '1';
      const a = [...c.form.querySelectorAll('input')].map((x) =>
        +x.dataset.logged ? +x.value : 0,
      );
      $('shape').setAttribute(
        'points',
        a
          .map((v, i) =>
            [
              50 + Math.sin((i * Math.PI) / 4) * v * 4,
              50 - Math.cos((i * Math.PI) / 4) * v * 4,
            ].join(','),
          )
          .join(' '),
      );
      $('lowest').textContent =
        'Lowest logged: ' +
        s.pillars[a.indexOf(Math.min(...a.filter(Boolean)))];
    }
  });
  view.addEventListener('mouseover', (e) => {
    if (e.target.matches('.pixels i'))
      $('pixelInfo').textContent = e.target.title;
  });
  view.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'orbText') talk(e.target.value);
  });
  window.addEventListener('hashchange', routing);
  const beforeRender = render;
  render = function () {
    beforeRender();
    if (
      (route === 'history' || route === 'overview') &&
      s &&
      !view.contains(document.activeElement) &&
      !$('dump')?.value
    )
      paint();
    if (route === 'workflows' && selected && typeof selected === 'string')
      $('crumb').onclick = () => go(null);
  };
  setInterval(async () => {
    if (document.hidden || !s) return;
    try {
      const [latest, stats] = await Promise.all([
        request('home'),
        request('summary?date=' + local()),
      ]);
      home = latest;
      syncFocus(stats.focus.active, stats.focus.now);
      if (s.date === stats.date) s = stats;
      $('badge').textContent = alerts().reduce((n, a) => n + a[0], 0) || '';
    } catch {}
  }, 30000);
  routing();
})();
