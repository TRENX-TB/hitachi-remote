/* ------------------------------ first-boot setup: what this app asks ------------------------------
   Shown at /setup until the server says it isn't needed any more (server/setup.js). How a wizard works is in 13-wizard.js.
   First the services (airCloud Go …), then the air conditioners found on them; the optional steps after that are in 17-setup-extras.js. */
const PROVIDER = {
  aircloud: { name: 'Hitachi airCloud Go', short: 'airCloud Go', where: 'cloud', icon: 'cloud', color: '#0a84ff', about: 'Hitachi’s own app and Wi-Fi adapter', unit: 'airCloud unit' },
  esphome: { name: 'ESPHome', short: 'ESPHome', where: 'local', icon: 'cpu', color: '#30b0c7', about: 'An H-Link bridge in each unit', unit: 'IP address', example: '192.168.1.40' },
  homeassistant: { name: 'Home Assistant', short: 'Home Assistant', where: 'local', icon: 'home', color: '#5e5ce6', about: 'Any climate entity', unit: 'Climate entity', example: 'climate.living_room' },
  mqtt: { name: 'MQTT', short: 'MQTT', where: 'local', icon: 'link', color: '#ff9f0a', about: 'A bridge that uses a broker', unit: 'Climate base topic', example: 'living-room/climate/hitachi_ac' },
};
const providerOptions = (chosen) => Object.entries(PROVIDER).map(([id, p]) => `<option value="${id}"${id === chosen ? ' selected' : ''}>${p.name} (${p.where})</option>`).join('');

/* the rows the setup is built from */
const wizField = (label, path, value, attrs = '') => `<div class="row block"><label class="row-label" for="f-${path}">${label}</label><input class="field" id="f-${path}" data-bind="${path}" value="${esc(value ?? '')}" autocomplete="off" autocapitalize="off" spellcheck="false" ${attrs}></div>`;
/* options: [value, name] or { group, options } */
const wizOptions = (options, chosen) => options.map((o) => (o.group ? `<optgroup label="${esc(o.group)}">${wizOptions(o.options, chosen)}</optgroup>` : `<option value="${esc(o[0])}"${String(o[0]) === String(chosen ?? '') ? ' selected' : ''}>${esc(o[1])}</option>`)).join('');
const wizSelect = (label, path, value, options, { icon: ic, color, redraw } = {}) => `<label class="row"><span class="row-lead grow">${ic ? `<span class="tile" style="--t:${color}">${svg(ic)}</span>` : ''}<span class="row-text"><span class="row-label truncate">${label}</span><span class="row-sub row-value truncate"></span></span></span><span class="row-trail"><span data-icon="updown" class="chev"></span></span>
  <select class="native-select" data-bind="${path}"${redraw ? ' data-redraw' : ''} aria-label="${label}">${wizOptions(options, value)}</select></label>`;
const wizSwitch = (path, on, { icon: ic, color, label, sub }) => `<button class="row" data-flip="${path}"><span class="row-lead"><span class="tile" style="--t:${color}">${svg(ic)}</span><span class="row-text"><span class="row-label">${label}</span><span class="row-sub">${sub}</span></span></span>
  <span class="switch" role="switch" aria-checked="${!!on}" aria-label="${label}"><span class="knob"></span></span></button>`;
const wizStatic = (ic, color, label, sub) => `<div class="row static"><span class="row-lead grow"><span class="tile" style="--t:${color}">${svg(ic)}</span><span class="row-text"><span class="row-label truncate">${esc(label)}</span><span class="row-sub truncate">${esc(sub)}</span></span></span></div>`;

function startSetup(from) {
  const st = S.settings;
  const found = {}, asked = {};   // provider -> the devices it has, and the login they were found with
  const using = (d) => Object.keys(PROVIDER).filter((p) => d.use[p]);
  const devName = (x) => x.unitName || x.name || x.id;

  /* ---------- the answers ---------- */
  // a unit's device is '<provider>|<which one>'; with nothing after the bar it is typed in by hand (link), or airCloud's next free one
  let keys = 0;
  const unit = (u) => ({ key: `k${++keys}`, name: '', device: '', link: '', roomTemp: '', roomHumidity: '', ...u });
  const before = (u) => { const own = st.units[u.slot] || {}; return unit({ slot: u.slot, name: u.name, device: u.provider ? `${u.provider}|${u.link}` : '', roomTemp: own.roomTemp || '', roomHumidity: own.roomHumidity || '' }); };
  const split = (u) => { const i = u.device.indexOf('|'); return i < 0 ? { provider: '', link: '' } : { provider: u.device.slice(0, i), link: u.device.slice(i + 1) || u.link.trim() }; };
  const saved = (a) => ({ id: a.id, email: a.email, password: '', saved: a.passwordSet ? a.email : '' });   // saved: the email its password is kept for
  const tz = from.again || !/^(Etc\/)?UTC$/.test(S.server.tz) ? S.server.tz : deviceZone() || S.server.tz;   // the container's, unless nobody has set it
  const uses = (p) => from.units.some((u) => u.provider === p && (u.link || p === 'aircloud'));
  const data = {
    demo: from.demo && (from.again || !from.units.length),
    use: Object.fromEntries(Object.keys(PROVIDER).map((p) => [p, uses(p)])),
    units: from.units.map(before),
    accounts: [saved(st.aircloud), ...(st.aircloud.accounts || []).map(saved)],
    ha: { url: st.ha.url || '', token: '' },
    mqtt: { url: st.mqtt.url || '', username: st.mqtt.username || '', password: '' },
    esphome: { subnet: st.esphome.subnet || S.server.subnet || '', username: st.esphome.username || '', password: '' },
    timezone: tz,
    ...extraAnswers(st),
    kept: from.units.length ? S.schedules.length : 0,   // schedules that are there already
  };
  if (!using(data).length) data.use.aircloud = true;

  /* the logins in the shape the server takes them */
  const logins = (d) => {
    const [first, ...more] = d.accounts.map(({ id, email, password }) => ({ ...(id && { id }), email, password }));
    return {
      ...(d.use.aircloud && { aircloud: { ...first, accounts: more } }), ...(d.use.mqtt && { mqtt: d.mqtt }), ...(d.use.esphome && { esphome: d.esphome }),
      ...((d.use.homeassistant || d.units.some((u) => u.roomTemp || u.roomHumidity)) && { ha: d.ha }),
    };
  };

  /* ---------- the services ---------- */
  const LOGIN = {
    aircloud: (d) => `<div class="stack">${d.accounts.map((a, i) => `<div class="card overflow-hidden">
        ${wizField('Email', `accounts.${i}.email`, a.email, 'type="email" placeholder="you@example.com"')}
        ${wizField('Password', `accounts.${i}.password`, a.password, `type="password" placeholder="${secretHint(a.saved && a.saved === a.email, 'Password')}"`)}
        ${i ? `<button class="row act danger" data-remove="accounts.${i}"><span class="row-label">Remove Account</span></button>` : ''}</div>`).join('')}
      <button class="fill-btn big-btn" data-add="accounts"><span data-icon="plus"></span>Add Another Account</button></div>`,
    homeassistant: (d) => `<div class="card overflow-hidden">${wizField('Address', 'ha.url', d.ha.url, 'inputmode="url" placeholder="http://192.168.1.10:8123"')}
      ${wizField('Long-lived access token', 'ha.token', d.ha.token, `type="password" placeholder="${secretHint(st.ha.tokenSet, 'Token')}"`)}</div>`,
    mqtt: (d) => `<div class="card overflow-hidden">${wizField('Broker', 'mqtt.url', d.mqtt.url, 'inputmode="url" placeholder="mqtt://192.168.1.10:1883"')}
      ${wizField('Username (optional)', 'mqtt.username', d.mqtt.username)}${wizField('Password (optional)', 'mqtt.password', d.mqtt.password, `type="password" placeholder="${secretHint(st.mqtt.passwordSet, '')}"`)}</div>`,
    esphome: (d) => `<div class="card overflow-hidden">${wizField('Network to scan', 'esphome.subnet', d.esphome.subnet, 'inputmode="decimal" placeholder="192.168.1"')}</div>`,
  };
  const FOOT = {
    aircloud: 'The same login as the airCloud Go app. It is kept on your server and only sent to Hitachi.',
    homeassistant: 'Create the token in Home Assistant under your profile → Security.',
    mqtt: 'For ESPHome H-Link bridges that publish to a broker.',
    esphome: 'Each unit needs an H-Link bridge running ESPHome, with its web server on.',
  };
  const lacking = {   // the first thing missing from a login
    aircloud: (d) => { const i = d.accounts.findIndex((a) => !(a.email || '').trim()), j = d.accounts.findIndex((a) => !a.password && !(a.saved && a.saved === a.email.trim())); return i >= 0 ? { at: `accounts.${i}.email`, say: 'Enter the email you use in the airCloud Go app' } : j >= 0 ? { at: `accounts.${j}.password`, say: 'Enter the password' } : null; },
    homeassistant: (d) => (!d.ha.url.trim() ? { at: 'ha.url', say: 'Enter the address of Home Assistant' } : !d.ha.token.trim() && !st.ha.tokenSet ? { at: 'ha.token', say: 'Enter an access token' } : null),
    mqtt: (d) => (!d.mqtt.url.trim() ? { at: 'mqtt.url', say: 'Enter the address of your broker' } : null),
    esphome: () => null,
  };
  const loginOf = (p) => JSON.stringify({ aircloud: data.accounts, homeassistant: data.ha, mqtt: data.mqtt, esphome: data.esphome }[p]);

  /* sign in to one service and see which units it has */
  async function look(p) {
    if (found[p] && asked[p] === loginOf(p)) return;
    let r;
    try {
      r = p === 'esphome' ? await api('GET', `/api/esphome/scan?subnet=${encodeURIComponent(data.esphome.subnet.trim())}`)
        : await api('POST', '/api/connection/test', { backend: p, ...logins(data) });
    } catch (e) { throw new Error(`${PROVIDER[p].short}: ${e.message}`); }
    const bad = (r.accounts || []).filter((a) => !a.ok);
    if (bad.length) throw new Error(`${bad.map((a) => a.email).join(', ')} couldn’t sign in to airCloud`);
    found[p] = (r.devices || []).map((x) => ({ ...x, id: String(x.id || x.ip) }));
    asked[p] = loginOf(p);
    settle(p);
  }
  /* put the units that were there already on the devices just found, and on a new install add the rest by themselves */
  function settle(p) {
    const taken = new Set(data.units.map((u) => u.device)), name = (s) => String(s || '').trim().toLowerCase();
    for (const u of data.units) {
      const own = split(u);
      if (own.provider && own.provider !== p) continue;
      const same = found[p].find((x) => own.link && [x.id, x.deviceId, x.unitName, x.name].includes(own.link)) || (!own.link && found[p].find((x) => !taken.has(`${p}|${x.id}`) && name(devName(x)) === name(u.name)));
      if (same) { u.device = `${p}|${same.id}`; taken.add(u.device); }
    }
    // Home Assistant's list has every thermostat in the house, so there you choose
    if (!data.units.some((u) => u.slot) && p !== 'homeassistant') spare(p).forEach(add);
  }
  const spare = (p) => (found[p] || []).filter((x) => !data.units.some((u) => u.device === `${p}|${x.id}`)).map((x) => ({ ...x, p }));
  function add(x) {
    let name = devName(x).slice(0, 36), n = 1;
    while (data.units.some((u) => u.name.trim().toLowerCase() === (n > 1 ? `${name} ${n}` : name).toLowerCase())) n++;
    data.units.push(unit({ name: n > 1 ? `${name} ${n}` : name, device: `${x.p}|${x.id}` }));
  }

  /* ---------- the steps ---------- */
  const welcome = {
    id: 'welcome', title: 'Welcome', next: 'Continue',
    text: 'One remote for your Hitachi air conditioners, with schedules, energy use and temperature history. It takes a few minutes to set up.',
    body: (d) => `<div><div class="card overflow-hidden iconed">${wizSwitch('demo', d.demo, { icon: 'remote', color: '#ff9f0a', label: 'Demo Mode', sub: 'Two pretend units to try the app with' })}</div>
      <div class="section-foot">${d.demo ? 'You can connect your own air conditioners later, under More → Connection.' : 'Leave this off to connect your own air conditioners.'}</div></div>
      ${d.demo ? '' : `<div><div class="card overflow-hidden iconed"><label class="row"><span class="row-lead"><span class="tile" style="--t:#0a84ff"><span data-icon="upload"></span></span><span class="row-text"><span class="row-label">Import a Backup</span><span class="row-sub">Names, history, schedules and rates</span></span></span><span class="row-trail"><span data-icon="chev" class="chev"></span></span>
        <input class="native-select" type="file" data-file="restore" accept=".json,application/json" aria-label="Import a Backup"></label></div>
      <div class="section-foot">Made with Export Backup in this app. You sign in again afterwards.</div></div>`}
      ${from.again ? '<button class="fill-btn big-btn" data-do="cancel">Leave Everything as It Is</button>' : ''}`,
    actions: {
      async cancel() { await api('POST', '/api/setup', { cancel: true }); location.replace('/'); },
      async restore(file) {
        const r = await importBackup(file);
        S.settings = await api('GET', '/api/settings');
        Object.assign(data, { units: r.setup.units.map((u) => unit({ slot: u.slot, name: u.name })), rates: extraAnswers(S.settings).rates, kept: data.kept + r.schedules });
        if (r.timezone) data.timezone = r.timezone;
        for (const p of Object.keys(found)) settle(p);
        LG.toast(importedText(r), 'ok');
      },
    },
  };
  const services = {
    id: 'services', title: 'Services', wait: 'Looking for Your Units…',
    text: 'How do you control your air conditioners now? Turn on every service you use. The next step shows the units found on them.',
    body: (d) => `<div class="card overflow-hidden iconed">${Object.entries(PROVIDER).map(([p, x]) => wizSwitch(`use.${p}`, d.use[p], { icon: x.icon, color: x.color, label: x.name, sub: x.about })).join('')}</div>
      ${using(d).map((p) => `<div><div class="section-label"><span>${PROVIDER[p].name}</span></div>${LOGIN[p](d)}<div class="section-foot">${FOOT[p]}</div></div>`).join('')}`,
    check(d) {
      if (!using(d).length) return { say: 'Turn on the service you use' };
      return using(d).map((p) => lacking[p](d)).find(Boolean) || null;
    },
    async leave(d) {
      for (const u of d.units) if (u.device && !d.use[split(u).provider]) { u.device = ''; u.link = ''; }   // its service has been switched off
      if (!from.units.length) d.units = d.units.filter((u) => u.device || u.name.trim() || u.slot);
      for (const p of using(d)) await look(p);
    },
  };
  /* every device a unit can be, by service */
  const devices = (d, u) => [['', 'Choose…'], ...using(d).map((p) => {
    const list = (found[p] || []).map((x) => [`${p}|${x.id}`, devName(x) + ((found[p] || []).filter((y) => devName(y) === devName(x)).length > 1 ? ` (${x.account || x.id})` : '')]);
    if (u.device.startsWith(`${p}|`) && u.device !== `${p}|` && !list.some(([v]) => v === u.device)) list.push([u.device, split(u).link]);
    return { group: PROVIDER[p].name, options: [...list, [`${p}|`, p === 'aircloud' ? 'The next one that’s free' : `Type in the ${PROVIDER[p].unit.replace(/^C/, 'c')}`]] };
  })];
  const which = {
    id: 'units', title: 'Air Conditioners', skip: { to: 'ready', label: 'Skip the Rest' },
    text: 'Give each one a name. What comes after this is optional.',
    body(d) {
      const more = using(d).flatMap(spare);
      return `${!d.units.length && !more.length ? `<div class="card"><div class="empty">${icon('search')}<div>No units were found. Check the service on the page before this, or add one by hand.</div></div></div>` : ''}
        ${more.length ? `<div><div class="section-label"><span>Found</span>${more.length > 1 ? '<button data-do="addAll">Add All</button>' : ''}</div><div class="card overflow-hidden iconed">${more.map((x) => `<div class="row static"><span class="row-lead grow"><span class="tile" style="--t:${PROVIDER[x.p].color}">${svg('snow')}</span><span class="row-text"><span class="row-label truncate">${esc(devName(x))}</span><span class="row-sub truncate">${esc([PROVIDER[x.p].short, x.account || (x.p === 'aircloud' ? '' : x.id)].filter(Boolean).join(' · '))}</span></span></span>
          <button class="tint-btn chip" data-do="add:${esc(x.p)}/${more.filter((y) => y.p === x.p).indexOf(x)}">Add</button></div>`).join('')}</div></div>` : ''}
        ${d.units.map((u, i) => `<div><div class="section-label"><span>Air Conditioner ${i + 1}</span><button data-remove="units.${i}">Remove</button></div>
          <div class="card overflow-hidden">${wizField('Name', `units.${i}.name`, u.name, 'maxlength="40" placeholder="e.g. Living Room"').replace('autocapitalize="off"', 'autocapitalize="words"')}
          ${wizSelect('Unit', `units.${i}.device`, u.device, devices(d, u), { redraw: true })}
          ${/^(esphome|homeassistant|mqtt)\|$/.test(u.device) ? wizField(PROVIDER[split(u).provider].unit, `units.${i}.link`, u.link, `placeholder="${PROVIDER[split(u).provider].example}"`) : ''}</div></div>`).join('')}
        <button class="fill-btn big-btn" data-add="units"><span data-icon="plus"></span>Add by Hand</button>${d.units.some((u) => u.slot) ? '<div class="section-foot">Removing one that was here before also deletes its history.</div>' : ''}`;
    },
    check(d) {
      if (!d.units.length) return { say: 'Add at least one air conditioner' };
      const twiceIn = (list) => list.findIndex((n, k) => n && list.indexOf(n) !== k);
      for (const [i, u] of d.units.entries()) {
        if (!u.name.trim()) return { at: `units.${i}.name`, say: 'Give it a name, like Living Room' };
        const { provider, link } = split(u);
        if (!provider) return { at: `units.${i}.device`, say: 'Choose which unit it is' };
        if (!link && provider !== 'aircloud') return { at: `units.${i}.link`, say: `Enter its ${PROVIDER[provider].unit.replace(/^C/, 'c')}` };
      }
      const name = twiceIn(d.units.map((u) => u.name.trim().toLowerCase())), device = twiceIn(d.units.map((u) => { const x = split(u); return x.link && `${x.provider}|${x.link}`; }));
      return name >= 0 ? { at: `units.${name}.name`, say: 'Another one already has this name' } : device >= 0 ? { at: `units.${device}.device`, say: 'Another air conditioner already uses this one' } : null;
    },
    actions: {
      add(what) { const [p, i] = what.split('/'); add(spare(p)[Number(i)]); },
      addAll() { using(data).flatMap(spare).forEach(add); },
    },
  };
  const extras = extraSteps({ data, saved: st, loginMissing: () => lacking.homeassistant(data) });
  const ready = {
    id: 'ready', title: 'Ready', text: 'Check this over. Everything can be changed later under More.',
    body: (d) => `<div><div class="section-label"><span>Air Conditioners</span></div><div class="card overflow-hidden iconed">${d.units.map((u) => { const { provider, link } = split(u), x = (found[provider] || []).find((y) => y.id === link); return wizStatic('snow', PROVIDER[provider].color, u.name, [PROVIDER[provider].name, x ? devName(x) : link].filter(Boolean).join(' · ')); }).join('')}</div></div>
      <div><div class="section-label"><span>The Rest</span></div><div class="card overflow-hidden iconed">${extras.summary(d)}</div></div>`,
  };

  createWizard({
    screen: 'setup', title: 'Set Up', data,
    blank: { units: (d) => unit({ device: `${using(d).find((p) => p !== 'aircloud') || using(d)[0]}|` }), accounts: () => ({ email: '', password: '' }), schedules: extras.blankSchedule },
    steps: (d) => (d.demo ? [{ ...welcome, next: 'Start the Demo' }] : [welcome, services, which, ...extras.steps, ready]),
    async finish(d) {
      await api('POST', '/api/setup', d.demo ? { demo: true, timezone: d.timezone }
        : { demo: false, units: d.units.map((u) => ({ ...(u.slot && { slot: u.slot }), key: u.key, name: u.name, ...split(u), roomTemp: u.roomTemp, roomHumidity: u.roomHumidity })), ...logins(d), timezone: d.timezone, ...extras.answers(d) });
      store('boot', null);         // what was kept from before the setup
      location.replace('/');       // the app starts afresh with what was just set up
    },
  });
}
