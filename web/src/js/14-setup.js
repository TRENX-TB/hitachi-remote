/* ------------------------------ first-boot setup: what this app asks ------------------------------
   Shown at /setup until the server says it isn't needed any more (server/setup.js). How a wizard works is in 13-wizard.js. */
const PROVIDER = {
  aircloud: { name: 'Hitachi airCloud Go', where: 'cloud', find: 'Find My Units', unit: 'airCloud unit', auto: 'Next one that’s free' },
  esphome: { name: 'ESPHome', where: 'local', find: 'Scan the Network', unit: 'IP address', example: '192.168.1.40' },
  homeassistant: { name: 'Home Assistant', where: 'local', find: 'Find Climate Entities', unit: 'Climate entity', example: 'climate.living_room' },
  mqtt: { name: 'MQTT', where: 'local', find: 'Find Topics', unit: 'Climate base topic', example: 'living-room/climate/hitachi_ac' },
};
const providerOptions = (chosen) => Object.entries(PROVIDER).map(([id, p]) => `<option value="${id}"${id === chosen ? ' selected' : ''}>${p.name} (${p.where})</option>`).join('');

function startSetup(from) {
  const st = S.settings, found = {};   // found: provider -> the devices it has
  const row = (label, path, value, attrs = '') => `<div class="row block"><label class="row-label" for="f-${path}">${label}</label><input class="field" id="f-${path}" data-bind="${path}" value="${esc(value || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" ${attrs}></div>`;
  const pick = (path, options) => `<select class="native-select" data-bind="${path}"${path.endsWith('provider') ? ' data-redraw' : ''} aria-label="Choose">${options}</select>`;
  const using = (d) => Object.keys(PROVIDER).filter((p) => d.units.some((u) => u.provider === p));

  const startUnit = (u) => ({ ...u, provider: u.provider || 'aircloud' });
  const saved = (a) => ({ id: a.id, email: a.email, password: '', saved: a.passwordSet ? a.email : '' });   // saved: the email its password is kept for
  const tz = from.again || !/^(Etc\/)?UTC$/.test(S.server.tz) ? S.server.tz : deviceZone() || S.server.tz;   // the container's, unless nobody has set it
  const data = {
    timezone: tz,
    demo: from.demo && (from.again || !from.units.length),
    units: from.units.length ? from.units.map(startUnit) : [{ name: '', provider: 'aircloud', link: '' }],
    accounts: [saved(st.aircloud), ...(st.aircloud.accounts || []).map(saved)],
    ha: { url: st.ha.url || '', token: '' },
    mqtt: { url: st.mqtt.url || '', username: st.mqtt.username || '', password: '' },
    esphome: { subnet: st.esphome.subnet || S.server.subnet || '', username: st.esphome.username || '', password: '' },
  };
  const blank = {
    units: (d) => ({ name: '', provider: d.units.length ? d.units[d.units.length - 1].provider : 'aircloud', link: '' }),   // like the last one
    accounts: () => ({ email: '', password: '' }),
  };
  /* the answers in the shape the server takes them */
  const logins = (d) => {
    const [first, ...more] = d.accounts.map(({ id, email, password }) => ({ ...(id && { id }), email, password })), use = using(d);
    return {
      ...(use.includes('aircloud') && { aircloud: { ...first, accounts: more } }),
      ...(use.includes('homeassistant') && { ha: d.ha }), ...(use.includes('mqtt') && { mqtt: d.mqtt }), ...(use.includes('esphome') && { esphome: d.esphome }),
    };
  };

  /* ---------- the login a provider needs ---------- */
  const LOGIN = {
    aircloud: (d) => `<div class="stack">${d.accounts.map((a, i) => `<div class="card overflow-hidden">
        ${row('Email', `accounts.${i}.email`, a.email, 'type="email" placeholder="you@example.com"')}
        ${row('Password', `accounts.${i}.password`, a.password, `type="password" placeholder="${secretHint(a.saved && a.saved === a.email, 'Password')}"`)}
        ${i ? `<button class="row act danger" data-remove="accounts.${i}"><span class="row-label">Remove Account</span></button>` : ''}</div>`).join('')}
      <button class="fill-btn big-btn" data-add="accounts"><span data-icon="plus"></span>Add Another Account</button></div>`,
    homeassistant: (d) => `<div class="card overflow-hidden">${row('Address', 'ha.url', d.ha.url, 'inputmode="url" placeholder="http://192.168.1.10:8123"')}
      ${row('Long-lived access token', 'ha.token', d.ha.token, `type="password" placeholder="${secretHint(st.ha.tokenSet, 'Token')}"`)}</div>`,
    mqtt: (d) => `<div class="card overflow-hidden">${row('Broker', 'mqtt.url', d.mqtt.url, 'inputmode="url" placeholder="mqtt://192.168.1.10:1883"')}
      ${row('Username (optional)', 'mqtt.username', d.mqtt.username)}${row('Password (optional)', 'mqtt.password', d.mqtt.password, `type="password" placeholder="${secretHint(st.mqtt.passwordSet, '')}"`)}</div>`,
    esphome: (d) => `<div class="card overflow-hidden">${row('Network to scan', 'esphome.subnet', d.esphome.subnet, 'inputmode="decimal" placeholder="192.168.1"')}</div>`,
  };
  const FOOT = {
    aircloud: 'The same login as the airCloud Go app. It is kept on your server and only sent to Hitachi.',
    homeassistant: 'Create the token in Home Assistant under your profile → Security.',
    mqtt: 'For ESPHome H-Link bridges that publish to a broker.',
    esphome: 'Each unit needs an H-Link bridge running ESPHome, with its web server on.',
  };
  /* which device each unit is: a list once they have been looked up, a field until then */
  function linkRow(p, u, i) {
    const path = `units.${i}.link`, list = found[p] || [];
    if (!list.length && p === 'aircloud') return `<div class="row"><span class="row-label truncate">${esc(u.name)}</span><span class="row-value">Next one that’s free</span></div>`;
    if (!list.length) return row(`${esc(u.name)}: ${PROVIDER[p].unit}`, path, u.link, `placeholder="${PROVIDER[p].example}"`);
    const options = [{ id: '', name: PROVIDER[p].auto || 'Choose…' }, ...list, ...(u.link && !list.some((x) => x.id === u.link) ? [{ id: u.link, name: u.link }] : [])];
    return `<label class="row"><span class="row-label truncate grow">${esc(u.name)}</span><span class="row-trail min-w-0"><span class="row-value truncate"></span><span data-icon="updown" class="chev"></span></span>
      ${pick(path, options.map((x) => `<option value="${esc(x.id)}"${x.id === u.link ? ' selected' : ''}>${esc(x.unitName || x.name)}</option>`).join(''))}</label>`;
  }
  const spare = (d) => (found.aircloud || []).filter((x) => !d.units.some((u) => u.link === x.id));
  const lacking = {   // the first thing missing from a login
    aircloud: (d) => { const i = d.accounts.findIndex((a) => !a.email.trim()), j = d.accounts.findIndex((a) => !a.password && !(a.saved && a.saved === a.email.trim())); return i >= 0 ? { at: `accounts.${i}.email`, say: 'Enter the email you use in the airCloud Go app' } : j >= 0 ? { at: `accounts.${j}.password`, say: 'Enter the password' } : null; },
    homeassistant: (d) => (!d.ha.url.trim() ? { at: 'ha.url', say: 'Enter the address of Home Assistant' } : !d.ha.token.trim() && !st.ha.tokenSet ? { at: 'ha.token', say: 'Enter an access token' } : null),
    mqtt: (d) => (!d.mqtt.url.trim() ? { at: 'mqtt.url', say: 'Enter the address of your broker' } : null),
    esphome: () => null,
  };
  async function find(p) {
    const wrong = lacking[p](data);
    if (wrong) throw wrong;
    const r = p === 'esphome' ? await api('GET', `/api/esphome/scan?subnet=${encodeURIComponent(data.esphome.subnet.trim())}`)
      : await api('POST', '/api/connection/test', { backend: p, ...logins(data) });
    found[p] = (r.devices || []).map((x) => ({ ...x, id: x.id || x.ip }));
    const mine = data.units.filter((u) => u.provider === p && !u.link), name = (x) => (x.unitName || x.name || '').trim().toLowerCase();
    for (const u of mine) { const same = found[p].find((x) => name(x) === u.name.trim().toLowerCase() && !data.units.some((o) => o.link === x.id)); if (same) u.link = same.id; }
    if (mine.length === 1 && found[p].length === 1) mine[0].link = found[p][0].id;
    const bad = (r.accounts || []).filter((a) => !a.ok), n = found[p].length;
    if (bad.length) LG.toast(`${bad.map((a) => a.email).join(', ')} couldn’t sign in`, 'warn');
    else LG.toast(n ? `Found ${n}` : 'Connected, but nothing was found', n ? 'ok' : 'warn');
  }

  /* ---------- the steps ---------- */
  const welcome = {
    title: 'Welcome', next: 'Continue',
    text: 'One remote for your Hitachi air conditioners, with schedules, energy use and temperature history. It takes a minute to set up.',
    body: (d) => `<div><div class="card overflow-hidden iconed">
        <button class="row" data-flip="demo"><span class="row-lead"><span class="tile" style="--t:#ff9f0a"><span data-icon="remote"></span></span><span class="row-text"><span class="row-label">Demo Mode</span><span class="row-sub">Two pretend units to try the app with</span></span></span>
          <span class="switch" role="switch" aria-checked="${d.demo}" aria-label="Demo Mode"><span class="knob"></span></span></button></div>
      <div class="section-foot">${d.demo ? 'You can connect your own air conditioners later, under More → Connection.' : 'Leave this off to connect your own air conditioners.'}</div></div>
      ${d.demo ? '' : `<div><div class="card overflow-hidden iconed"><label class="row"><span class="row-lead"><span class="tile" style="--t:#0a84ff"><span data-icon="upload"></span></span><span class="row-text"><span class="row-label">Import a Backup</span><span class="row-sub">Names, history, schedules and rates</span></span></span><span class="row-trail"><span data-icon="chev" class="chev"></span></span>
        <input class="native-select" type="file" data-file="restore" accept=".json,application/json" aria-label="Import a Backup"></label></div>
      <div class="section-foot">Made with Export Backup in this app. You sign in again afterwards.</div></div>`}
      ${from.again ? '<button class="fill-btn big-btn" data-do="cancel">Leave Everything as It Is</button>' : ''}`,
    actions: {
      async cancel() { await api('POST', '/api/setup', { cancel: true }); location.replace('/'); },
      async restore(file) {
        const r = await importBackup(file);
        data.units = r.setup.units.map(startUnit);
        if (r.timezone) data.timezone = r.timezone;
        LG.toast(importedText(r), 'ok');
      },
    },
  };
  const which = {
    title: 'Air Conditioners', text: 'Add each one, and choose how the app reaches it. They don’t all have to use the same way.',
    body: (d) => `${d.units.map((u, i) => `<div><div class="section-label"><span>Air Conditioner ${i + 1}</span>${d.units.length > 1 ? `<button data-remove="units.${i}">Remove</button>` : ''}</div>
        <div class="card overflow-hidden">${row('Name', `units.${i}.name`, u.name, 'maxlength="40" placeholder="e.g. Living Room"').replace('autocapitalize="off"', 'autocapitalize="words"')}
        <label class="row"><span class="row-lead"><span class="row-text"><span class="row-label">Connect via</span><span class="row-sub row-value"></span></span></span><span class="row-trail"><span data-icon="updown" class="chev"></span></span>${pick(`units.${i}.provider`, providerOptions(u.provider))}</label></div></div>`).join('')}
      <button class="fill-btn big-btn" data-add="units"><span data-icon="plus"></span>Add Air Conditioner</button>${d.units.some((u) => u.slot) ? '<div class="section-foot">Removing one that was here before also deletes its history.</div>' : ''}`,
    check(d) {
      const i = d.units.findIndex((u) => !u.name.trim());
      if (i >= 0) return { at: `units.${i}.name`, say: 'Give it a name, like Living Room' };
      const names = d.units.map((u) => u.name.trim().toLowerCase()), twice = names.findIndex((n, k) => names.indexOf(n) !== k);
      return twice >= 0 ? { at: `units.${twice}.name`, say: 'Another one already has this name' } : null;
    },
  };
  const connect = {
    title: 'Connect', text: 'Sign in, then choose which device each air conditioner is.',
    body: (d) => using(d).map((p) => `<div class="stack"><div><div class="section-label"><span>${PROVIDER[p].name}</span></div>${LOGIN[p](d)}<div class="section-foot">${FOOT[p]}</div></div>
        <button class="fill-btn big-btn" data-do="find:${p}" data-busy="Looking…"><span data-icon="search"></span>${PROVIDER[p].find}</button>
        <div class="card overflow-hidden">${d.units.map((u, i) => (u.provider === p ? linkRow(p, u, i) : '')).join('')}</div>
        ${p === 'aircloud' && found.aircloud && spare(d).length && d.units.every((u) => u.provider !== p || u.link) ? `<button class="fill-btn big-btn" data-do="addSpare"><span data-icon="plus"></span>Add ${spare(d).length === 1 ? esc(spare(d)[0].unitName || spare(d)[0].name) : `the Other ${spare(d).length} Units`}</button>` : ''}</div>`).join(''),
    check(d) {
      for (const p of using(d)) {
        const wrong = lacking[p](d);
        if (wrong) return wrong;
        const i = d.units.findIndex((u) => u.provider === p && p !== 'aircloud' && !u.link.trim());
        if (i >= 0) return { at: `units.${i}.link`, say: found[p] && found[p].length ? 'Choose which one it is' : `Enter its ${PROVIDER[p].unit.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}, or look for it above` };
        const links = d.units.map((u) => (u.provider === p ? u.link.trim() : '')), twice = links.findIndex((l, k) => l && links.indexOf(l) !== k);
        if (twice >= 0) return { at: `units.${twice}.link`, say: 'Another air conditioner already uses this one' };
      }
      return null;
    },
    actions: {
      find,
      addSpare() { data.units.push(...spare(data).map((x) => ({ name: x.unitName || x.name, provider: 'aircloud', link: x.id }))); },
    },
  };
  const zone = {
    title: 'Time Zone', text: 'Schedules, timers and the charts follow this. It starts as the one this device uses.',
    body: () => '<div><div id="setup-zone"></div><div class="section-foot">Tap the map or drag the pin: it takes the time zone of that place.</div></div>',
    drawn: (root, d) => zonePicker(root.querySelector('#setup-zone'), d.timezone, (z) => { d.timezone = z; }),
  };
  const ready = {
    title: 'Ready', text: 'Check this over. Everything can be changed later under More.',
    body: (d) => `<div><div class="card overflow-hidden iconed">${d.units.map((u) => { const x = (found[u.provider] || []).find((y) => y.id === u.link); return `<div class="row static"><span class="row-lead grow"><span class="tile" style="--t:#0a84ff"><span data-icon="snow"></span></span><span class="row-text"><span class="row-label truncate">${esc(u.name)}</span>
        <span class="row-sub truncate">${PROVIDER[u.provider].name}${u.link ? ` · ${esc(x ? x.unitName || x.name : u.link)}` : ''}</span></span></span></div>`; }).join('')}</div></div>
      <div><div class="card overflow-hidden iconed"><div class="row static"><span class="row-lead"><span class="tile" style="--t:#ff9f0a"><span data-icon="clock"></span></span><span class="row-label">Time Zone</span></span><span class="row-value small">${esc(d.timezone)}</span></div></div></div>`,
  };

  createWizard({
    screen: 'setup', title: 'Set Up', data, blank,
    steps: (d) => (d.demo ? [{ ...welcome, next: 'Start the Demo' }] : [welcome, which, connect, zone, ready]),
    async finish(d) {
      await api('POST', '/api/setup', d.demo ? { demo: true, timezone: d.timezone } : { demo: false, timezone: d.timezone, units: d.units, ...logins(d) });
      store('boot', null);         // what was kept from before the setup
      location.replace('/');       // the app starts afresh with what was just set up
    },
  });
}
