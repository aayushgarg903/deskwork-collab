(() => {
  'use strict';
  const key = 'deskwork.look.v1';
  const root = document.documentElement;
  const presets = {
    charcoal: 'Emberwell Charcoal', burgundy: 'Deep Burgundy Glass',
    slate: 'Midnight Slate', paper: 'Warm Paper Light'
  };
  // Each hue has a darker counterpart for readable accents on light surfaces.
  const colors = {
    Amber: ['#f1c58c', '#954514'], Rose: ['#ffa6b8', '#a52a53'],
    Sky: ['#91caff', '#195b99'], Mint: ['#88dfbf', '#11634e'],
    Lilac: ['#c7afff', '#6037a5'], Peach: ['#ffaf87', '#a03f17']
  };
  const defaults = { preset: 'charcoal', accent: 'Auto', blur: 14, tint: 85, density: 'comfortable' };
  const sliders = [
    ['blur', 'Card glass blur', 0, 32, 'px'],
    ['tint', 'Surface tint', 30, 100, '%'],
    ['density', 'UI density', 0, 1, '']
  ];

  function read() {
    const result = { ...defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Object.hasOwn(presets, saved?.preset)) result.preset = saved.preset;
      if (Object.hasOwn(colors, saved?.accent)) result.accent = saved.accent;
      if (saved?.density === 'compact') result.density = 'compact';
      for (const [name, , min, max] of sliders) {
        if (name !== 'density' && Number.isInteger(saved?.[name]))
          result[name] = Math.max(min, Math.min(max, saved[name]));
      }
    } catch { /* Storage may be blocked or contain damaged JSON. */ }
    return result;
  }

  let state = read();
  function hue(name) {
    return name === 'Auto' ? 'var(--dw-native)' : colors[name][Number(state.preset === 'paper')];
  }
  function apply() {
    root.dataset.dwLook = state.preset;
    root.dataset.dwDensity = state.density;
    root.style.setProperty('--dw-custom', hue(state.accent));
    root.style.setProperty('--dw-blur', state.blur + 'px');
    root.style.setProperty('--dw-tint', state.tint + '%');
    document.querySelectorAll('[data-dw-panel]').forEach(sync);
  }
  function update(patch) {
    state = { ...state, ...patch };
    apply();
    try { localStorage.setItem(key, JSON.stringify(state)); }
    catch { /* Preview still works in a session with storage disabled. */ }
  }
  function sync(panel) {
    for (const button of panel.querySelectorAll('[data-palette]'))
      button.setAttribute('aria-pressed', String(button.dataset.palette === state.preset));
    for (const button of panel.querySelectorAll('[data-swatch]')) {
      button.style.setProperty('--swatch', hue(button.dataset.swatch));
      button.setAttribute('aria-pressed', String(button.dataset.swatch === state.accent));
    }
    for (const [name, , , , unit] of sliders) {
      const input = panel.querySelector('[data-setting="' + name + '"]');
      const value = state[name];
      input.value = name === 'density' ? Number(value === 'comfortable') : value;
      const display = name === 'density' ? (value === 'compact' ? 'Compact' : 'Comfortable') : value + unit;
      input.setAttribute('aria-valuetext', display);
      input.closest('label').querySelector('output').value = display;
    }
  }

  function mountPanel(containerEl) {
    const panel = document.createElement('section');
    panel.className = 'dw-look';
    panel.dataset.dwPanel = '';
    panel.innerHTML = `
      <div class="dw-row"><h2>Look</h2><button type="button" class="dw-reset">Reset to Default</button></div>
      <fieldset><legend>Theme</legend><div class="dw-presets"></div></fieldset>
      <fieldset><legend>Accent</legend><div class="dw-colors"></div></fieldset>
      <div class="dw-controls"></div>`;
    panel.querySelector('.dw-reset').onclick = () => update(defaults);
    for (const [id, label] of Object.entries(presets)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.palette = id;
      button.innerHTML = '<span class="dw-mini" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
      button.append(label);
      button.onclick = () => update({ preset: id });
      panel.querySelector('.dw-presets').append(button);
    }
    for (const accent of ['Auto', ...Object.keys(colors)]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.swatch = accent;
      button.title = accent === 'Auto' ? 'Use theme accent' : accent;
      button.setAttribute('aria-label', button.title);
      button.onclick = () => update({ accent });
      panel.querySelector('.dw-colors').append(button);
    }
    for (const [name, text, min, max] of sliders) {
      const label = document.createElement('label');
      label.innerHTML = '<span class="dw-row"><span></span><output></output></span><input type="range">';
      label.querySelector('span span').textContent = text;
      const input = label.querySelector('input');
      input.dataset.setting = name;
      input.setAttribute('aria-label', text);
      input.min = min;
      input.max = max;
      input.oninput = () => update({ [name]: name === 'density'
        ? (input.valueAsNumber ? 'comfortable' : 'compact') : input.valueAsNumber });
      panel.querySelector('.dw-controls').append(label);
    }
    sync(panel);
    const previous = containerEl.querySelector(':scope > [data-dw-panel]');
    if (previous) previous.replaceWith(panel);
    else containerEl.append(panel);
    return panel;
  }

  window.DeskworkLook = { mountPanel };
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      state = read();
      apply();
    }
  });
  apply();
})();
