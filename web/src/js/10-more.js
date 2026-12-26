/* ------------------------------ sub screens ------------------------------ */
let unitScreenSlot = 'unit1';
function openUnit(slot, origin) {
  unitScreenSlot = slot;
  $i('unit-scan-list').classList.add('hidden');
  setHTML($i('unit-status'), statusCol(slot));
  renderStatus(slot); renderUnitScreen();
  LG.push('unit', nm(slot), origin);
}
function renderUnitScreen() {
  const u = S.units[unitScreenSlot];
  if (!u) return;
  $i('unit-remove').disabled = SLOTS.length < 2;
  setText($i('unit-remove-foot'), SLOTS.length < 2 ? 'The last air conditioner can’t be removed. Add another first.' : 'Removes the unit and its logged history from this app. The unit itself is not changed.');
  setText($i('unit-title'), u.name);
  if (document.activeElement !== $i('unit-name')) $i('unit-name').value = u.name;
  $i('unit-step').value = String(u.tempStep === 1 ? 1 : 0.5); mirror($i('unit-step'));
  segSetters.unitFacing(u.facing || 'front');
  segSetters.unitSwSpeed(u.swingSpeed || 'normal');
  setText($i('unit-model'), (u.device && u.device.model) || '—');
  setText($i('unit-devid'), u.device ? [u.device.id, u.device.account].filter(Boolean).join(' · ') || '—' : '—');
  const ipNow = (S.settings && S.settings.units[unitScreenSlot] && S.settings.units[unitScreenSlot].ip) || '';
  if (document.activeElement !== $i('unit-ip')) $i('unit-ip').value = ipNow;
  const own = providerOf(unitScreenSlot), esp = own === 'esphome';
  setHTML($i('unit-provider'), (own ? '' : '<option value="">Choose…</option>') + providerOptions(own));
  $i('unit-provider').value = own; mirror($i('unit-provider'));
  setText($i('unit-provider-foot'), S.settings && S.settings.demo ? 'Demo Mode is on, so this isn’t used until you turn it off under More → Connection.' : 'Which device this is comes from More → Connection.');
  setHTML($i('unit-ip-foot'), esp ? 'Tap Scan to find ESPHome units on your network and pick one, or type the address.'
    : 'Only used with <b>ESPHome</b>. Saving an address here connects this unit that way.');
}

/* pick an IP address: scan the network for ESPHome units */
async function scanFor(slot) {
  const list = $i('unit-scan-list');
  const subnet = (S.settings && S.settings.esphome && S.settings.esphome.subnet) || S.server.subnet || '192.168.1';
  list.classList.remove('hidden');
  setHTML(list, `<div class="row static"><span class="row-lead"><span class="tile" style="--t:#0a84ff">${svg('search')}</span><span class="row-text"><span class="row-label">Scanning ${esc(subnet)}.1–254…</span><span class="row-sub">Takes a few seconds</span></span></span></div>`);
  try {
    const r = await api('GET', `/api/esphome/scan?subnet=${encodeURIComponent(subnet)}`);
    const cur = (S.settings.units[slot] || {}).ip;
    const taken = (ip) => SLOTS.find((s) => s !== slot && (S.settings.units[s] || {}).ip === ip);
    setHTML(list, r.devices.length ? r.devices.map((d) => `<button class="row" data-ip="${esc(d.ip)}">
      <span class="row-lead grow"><span class="tile" style="--t:${d.ip === cur ? 'rgb(var(--accent))' : '#30b0c7'}">${svg('wifi')}</span><span class="row-text"><span class="row-label truncate">${esc(d.name)}</span><span class="row-sub mono truncate">${esc(d.ip)}${taken(d.ip) ? ` · used by ${esc(nm(taken(d.ip)))}` : ''}${d.auth ? ' · needs password' : ''}</span></span></span>
      <span class="row-trail">${d.ip === cur ? `<span class="check">${svg('check')}</span>` : CHEV}</span></button>`).join('')
      : `<div class="row static"><span class="row-lead"><span class="tile" style="--t:#8e8e93">${svg('info')}</span><span class="row-text"><span class="row-label">Nothing found on ${esc(r.subnet)}</span><span class="row-sub">Check the network under Settings → Connection, or type the IP</span></span></span></div>`);
  } catch (e) { list.classList.add('hidden'); fail(e); }
}
async function saveIp(slot, ip) {
  const patch = { units: { [slot]: { ip: String(ip || '').trim() } } };
  if (patch.units[slot].ip && providerOf(slot) !== 'esphome') patch.units[slot].backend = 'esphome';
  try {
    S.settings = await api('PUT', '/api/settings', patch);
    LG.toast(`${nm(slot)} → ${ip}`, 'ok');
    renderUnitScreen(); renderEspUnits(); renderUnitRows();
    if (!$i('unit-scan-list').classList.contains('hidden')) scanFor(slot);
  } catch (e) { fail(e); }
}
/* how each unit is reached: its own provider, or the connection they share */
const providerOf = (slot) => { const st = S.settings; return st ? (st.units[slot] || {}).backend || st.connection : ''; };
const providersInUse = () => [...new Set(SLOTS.map(providerOf).filter(Boolean))];
const slotsOn = (p) => (providersInUse().length > 1 ? SLOTS.filter((s) => providerOf(s) === p) : SLOTS);
function renderEspUnits() {
  const box = $i('cn-esp-units');
  if (!box || !S.settings) return;
  setHTML(box, slotsOn('esphome').map((s) => { const ip = (S.settings.units[s] || {}).ip; return `<button class="row" data-unitset="${s}"><span class="row-lead grow"><span class="tile" style="--t:#30b0c7">${svg('remote')}</span><span class="row-text"><span class="row-label truncate">${esc(nm(s))}</span><span class="row-sub mono">${esc(ip || 'No IP address yet')}</span></span></span><span class="row-trail">${CHEV}</span></button>`; }).join(''));
}


function flatten(o, pre = '', out = []) {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    const keys = Object.keys(o);
    if (!keys.length && pre) out.push([pre, '{}']);
    for (const k of keys) flatten(o[k], pre ? `${pre}.${k}` : k, out);
  } else if (Array.isArray(o)) out.push([pre, JSON.stringify(o)]);
  else out.push([pre, o === null ? 'null' : String(o)]);
  return out;
}
let rawData = null;
async function openRaw(slot, origin) {
  setText($i('raw-title'), `${nm(slot)}`);
  setHTML($i('raw-list'), '<div class="row static"><span class="row-label" style="color:var(--label2)">Loading…</span></div>');
  LG.push('raw', 'Reported Values', origin);
  try {
    rawData = await api('GET', `/api/units/${slot}/raw`);
    const u = S.units[slot] || {};
    const norm = { power: u.power, mode: u.mode, target: u.target, fan: u.fan, swing: u.swing, indoorTemp: u.indoorTemp, outdoorTemp: u.outdoorTemp, humidity: u.humidity, powerW: u.powerW, energyTotalKwh: u.energyTotalKwh, rssi: u.rssi, errorCode: u.errorCode };
    const rows = flatten({ reported: rawData.raw, normalised: norm });
    setHTML($i('raw-list'), rows.length ? rows.map(([k, v]) => `<div class="row static" data-kw="raw"><span class="raw-key mono truncate">${esc(k)}</span><span class="raw-val mono">${esc(v)}</span></div>`).join('') : '<div class="row static"><span class="row-label">No data reported</span></div>');
  } catch (e) { fail(e); }
}

function renderRates() {
  const st = S.settings;
  if (!st) return;
  $i('rt-cur').value = st.currency; if ($i('rt-cur').value !== st.currency) { const o = document.createElement('option'); o.value = o.textContent = st.currency; $i('rt-cur').appendChild(o); $i('rt-cur').value = st.currency; }
  mirror($i('rt-cur'));
  $$('.rt-sym').forEach((e) => setText(e, st.currency));
  $i('rt-flat-rate').value = st.flatRate; $i('rt-peak').value = st.peakRate; $i('rt-off').value = st.offPeakRate;
  $i('rt-off-start').value = st.offPeakStart; $i('rt-off-end').value = st.offPeakEnd;
  rateTariff = st.tariff; segSetters.rtTariff(st.tariff); showTariff();
}
let rateTariff = 'flat';
function showTariff() { $i('rt-flat').classList.toggle('hidden', rateTariff !== 'flat'); $i('rt-tou').classList.toggle('hidden', rateTariff !== 'tou'); }

const HA_FIELDS = [
  ['climate', 'Climate entity', 'climate.living_room', 'dl-devices', true],
  ['power', 'Power sensor (W)', 'sensor.ac_power', 'dl-sensors'], ['energy', 'Energy sensor (kWh, total)', 'sensor.ac_energy', 'dl-sensors'],
  ['outdoor', 'Outdoor temperature', 'sensor.ac_outdoor_temperature', 'dl-sensors'], ['humidity', 'Humidity', 'sensor.ac_humidity', 'dl-sensors'],
  ['filter', 'Filter reminder (binary)', 'binary_sensor.ac_filter', 'dl-sensors'], ['error', 'Error code', 'sensor.ac_error', 'dl-sensors'],
  ['rssi', 'Wi-Fi signal (dBm)', 'sensor.ac_wifi_signal', 'dl-sensors'], ['frostwash', 'FrostWash button / script', 'button.ac_frost_wash', 'dl-sensors'],
];
const MQ_FIELDS = [
  ['mqttBase', 'Climate base topic', 'hitachi-living/climate/hitachi_ac', null, true],
  ['mqttPower', 'Power topic (W)', 'hitachi-living/sensor/power/state'], ['mqttEnergy', 'Energy topic (kWh, total)', 'hitachi-living/sensor/energy/state'],
  ['mqttOutdoor', 'Outdoor temperature topic', 'hitachi-living/sensor/outdoor_temperature/state'], ['mqttHumidity', 'Humidity topic', ''],
  ['mqttRssi', 'Wi-Fi signal topic', 'hitachi-living/sensor/wifi_signal/state'], ['mqttError', 'Error code topic', ''], ['mqttAvailability', 'Availability topic', 'hitachi-living/status'],
];
function unitFieldGroup(slot, fields, prefix) {
  const [main, ...extra] = fields;
  const nameTag = `<span data-unitname="${slot}">`;
  const f = ([k, label, ph, list]) => `<div class="row block"><span class="row-label" style="font-size:15px">${label}</span><input class="field mono" data-${prefix}="${slot}.${k}" placeholder="${ph}" ${list ? `list="${list}"` : ''} autocapitalize="off" spellcheck="false"></div>`;
  return `<div><div class="section-label">${nameTag}${esc(nm(slot))}</span></div>
    <div class="card overflow-hidden">${f(main)}${extra.map(f).join('')}</div>
    <div class="section-foot">Only the first field is required. The others add telemetry when your setup has them.</div></div>`;
}
function buildConnUnits() {
  const k = SLOTS.map((s) => s + providerOf(s)).join(',');
  if ($i('ac-units').dataset.k === k) return;
  $i('ac-units').dataset.k = k;
  setHTML($i('ac-units'), slotsOn('aircloud').map((s) => `<div class="row block"><span class="row-label" data-unitname="${s}">${esc(nm(s))}</span><input class="field mono" data-ac="${s}" list="dl-devices" placeholder="Next free unit" autocapitalize="off" spellcheck="false"></div>`).join(''));
  setHTML($i('ha-units'), slotsOn('homeassistant').map((s) => unitFieldGroup(s, HA_FIELDS, 'ha')).join(''));
  setHTML($i('mq-units'), slotsOn('mqtt').map((s) => unitFieldGroup(s, MQ_FIELDS, 'mq')).join(''));
}

/* extra airCloud accounts, edited in place; passwords are never sent back, so a blank one keeps the saved one */
let acAccts = [];
function readAcAccounts() {
  $$('#ac-accounts [data-acct]').forEach((card) => {
    const a = acAccts[Number(card.dataset.acct)]; if (!a) return;
    a.email = card.querySelector('[data-ac-email]').value.trim(); a.password = card.querySelector('[data-ac-pass]').value;
  });
  return acAccts;
}
function renderAcAccounts() {
  setHTML($i('ac-accounts'), acAccts.map((a, i) => `<div class="card overflow-hidden" data-acct="${i}">
    <div class="row block"><span class="row-label">Email</span><input class="field" data-ac-email type="email" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="someone@example.com" value="${esc(a.email || '')}"></div>
    <div class="row block"><span class="row-label">Password</span><input class="field" data-ac-pass type="password" autocomplete="off" placeholder="${secretHint(a.passwordSet, 'Password')}" value="${esc(a.password || '')}"></div>
    <button class="row act danger" data-ac-remove="${i}"><span class="row-label">Remove Account</span></button>
  </div>`).join(''));
}
/* units found on all airCloud accounts (from Test Connection), and whether each is already in the app */
let acFound = [];
function acLinked(d) {
  return SLOTS.find((s) => {
    const u = S.units[s] || {}, want = String(((S.settings && S.settings.units[s]) || {}).aircloudId || '').trim();
    return (u.device && u.device.key === d.id) || (want && [d.id, d.deviceId, d.unitName, d.name].includes(want));
  });
}
function renderAcFound() {
  const wrap = $i('ac-found-wrap');
  wrap.classList.toggle('hidden', !acFound.length);
  if (!acFound.length) return;
  const missing = acFound.filter((d) => !acLinked(d));
  $i('ac-add-all').classList.toggle('hidden', !missing.length);
  setHTML($i('ac-found'), acFound.map((d) => {
    const s = acLinked(d);
    return `<div class="row static"><span class="row-lead grow"><span class="tile" style="--t:${s ? '#30d158' : '#8e8e93'}">${svg('remote')}</span><span class="row-text"><span class="row-label truncate">${esc(d.unitName || d.name)}</span><span class="row-sub truncate">${esc(d.account || '')}${s ? ` · in the app as ${esc(nm(s))}` : ''}</span></span></span>
      <span class="row-trail">${s ? `<span class="check" style="visibility:visible;color:rgb(var(--ios-green))">${svg('check')}</span>` : `<button class="tint-btn chip" data-ac-addfound="${esc(d.id)}">Add</button>`}</span></div>`;
  }).join(''));
}
/* add found units: save the connection first (so nothing typed is lost and airCloud is switched on), then add them linked */
async function addFound(list, fillExisting) {
  if (!list.length) return;
  try {
    const payload = connPayload();
    // Add All: link your existing air conditioners that aren't linked to anything yet first (same name first, then in order)
    const linkNow = {};
    if (fillExisting) {
      const free = slotsOn('aircloud').filter((s) => !String((payload.units[s] || {}).aircloudId || '').trim() && !(S.units[s] && S.units[s].device && S.units[s].device.key));
      const left = [...list];
      for (const s of [...free]) {
        const i = left.findIndex((d) => (d.unitName || '').toLowerCase() === nm(s).toLowerCase());
        if (i >= 0) { linkNow[s] = left[i].id; left.splice(i, 1); free.splice(free.indexOf(s), 1); }
      }
      while (free.length && left.length) linkNow[free.shift()] = left.shift().id;
      list = left;
      for (const [s2, id] of Object.entries(linkNow)) (payload.units[s2] = payload.units[s2] || {}).aircloudId = id;
    }
    S.settings = await api('PUT', '/api/settings', payload);
    const views = list.length ? await api('POST', '/api/units', { units: list.map((d) => ({ name: d.unitName || d.name, aircloudId: d.id })) }) : await api('GET', '/api/units');
    setUnits(views);
    S.settings = await api('GET', '/api/settings');
    const nl = Object.keys(linkNow).length;
    LG.toast([nl ? `${nl} linked` : '', list.length ? `${list.length} added` : ''].filter(Boolean).join(' · ') || 'Saved', 'ok');
    renderConnForm(); renderAcFound();
  } catch (e) { fail(e); }
}
function renderConnForm(show) {   // show: the connection to have open, if not the one in use
  const st = S.settings;
  if (!st) return;
  setSwitch($i('sw-demo'), st.demo);
  $i('cn-backend').value = show || st.connection; mirror($i('cn-backend'));
  $i('cn-poll').value = String(st.pollSeconds); if (!$i('cn-poll').value) $i('cn-poll').value = '30'; mirror($i('cn-poll'));
  $i('ac-email').value = st.aircloud.email || '';
  blankSecret('ac-password', st.aircloud.passwordSet, 'Password');
  acAccts = (st.aircloud.accounts || []).map((a) => ({ id: a.id, email: a.email, password: '', passwordSet: a.passwordSet })); renderAcAccounts();
  buildConnUnits();
  $$('[data-ac]').forEach((i) => { i.value = (st.units[i.dataset.ac] || {}).aircloudId || ''; });
  $i('ha-url').value = st.ha.url || '';
  blankSecret('ha-token', st.ha.tokenSet, 'Token');
  $i('mq-url').value = st.mqtt.url || ''; $i('mq-user').value = st.mqtt.username || '';
  blankSecret('mq-pass', st.mqtt.passwordSet, 'Password');
  const es = st.esphome || {};
  $i('es-subnet').value = es.subnet || ''; $i('es-subnet').placeholder = S.server.subnet || '192.168.1';
  $i('es-user').value = es.username || '';
  blankSecret('es-pass', es.passwordSet, 'Password');
  renderEspUnits();
  $$('[data-ha]').forEach((i) => { const [s, k] = i.dataset.ha.split('.'); i.value = (st.units[s] || {})[k] || ''; });
  $$('[data-mq]').forEach((i) => { const [s, k] = i.dataset.mq.split('.'); i.value = (st.units[s] || {})[k] || ''; });
  showConnGroup();
}
function showConnGroup() {
  const b = $i('cn-backend').value;
  if (b !== 'aircloud') { acFound = []; renderAcFound(); }
  $$('.conn-group').forEach((g) => g.classList.toggle('hidden', g.dataset.backend !== b));
  $i('cn-poll-row').classList.toggle('hidden', !b || b === 'mqtt' || b === 'esphome');
  ['cn-test', 'cn-save'].forEach((id) => $i(id).classList.toggle('hidden', !b));
  const several = providersInUse();
  const foot = S.settings && S.settings.demo ? 'The pretend units have a year of made-up history, which is deleted when you turn this off. Your own history and connection are kept, but your air conditioners can’t be controlled and their schedules don’t run while the demo is on.'
    : !b ? 'Choose how the app reaches your air conditioners.'
    : several.length > 1 ? `Your air conditioners use ${several.map((p) => PROVIDER[p].name).join(' and ')}. Choose one here to change its login; which one an air conditioner uses is on its own page.`
    : b === 'esphome' ? 'Local control by IP address: each unit needs an ESP32 H-Link bridge running ESPHome with its web server on. No cloud or broker needed.'
    : b === 'aircloud' ? 'Cloud control through Hitachi’s airCloud Go service. Eco, Powerful and Leave Home are not exposed by this API.'
    : b === 'homeassistant' ? 'Local control through any Home Assistant climate entity (airCloud integration, ESPHome H-Link bridge, IR blaster…).'
    : 'Local control over MQTT using ESPHome’s climate topics, e.g. an H-Link ESP32 bridge.';
  setText($i('cn-foot'), foot);
}
function connPayload() {
  const units = Object.fromEntries(SLOTS.map((s) => [s, {}]));
  $$('[data-ac]').forEach((i) => { units[i.dataset.ac].aircloudId = i.value.trim(); });
  $$('[data-ha]').forEach((i) => { const [s, k] = i.dataset.ha.split('.'); units[s][k] = i.value.trim(); });
  $$('[data-mq]').forEach((i) => { const [s, k] = i.dataset.mq.split('.'); units[s][k] = i.value.trim(); });
  // with several connections in use, saving one's login doesn't move the other units to it
  return {
    backend: providersInUse().length > 1 ? S.settings.connection : $i('cn-backend').value, demo: S.settings.demo, pollSeconds: Number($i('cn-poll').value) || 30,
    aircloud: { email: $i('ac-email').value.trim(), password: $i('ac-password').value, accounts: readAcAccounts().filter((a) => a.email).map((a) => ({ id: a.id, email: a.email, password: a.password })) },
    ha: { url: $i('ha-url').value.trim(), token: $i('ha-token').value.trim() },
    mqtt: { url: $i('mq-url').value.trim(), username: $i('mq-user').value.trim(), password: $i('mq-pass').value },
    esphome: { subnet: $i('es-subnet').value.trim(), username: $i('es-user').value.trim(), password: $i('es-pass').value },
    units,
  };
}

/* schedule editor */
let ed = null;
function openEditor(id, origin) {
  const s = id ? S.schedules.find((x) => x.id === id) : null;
  ed = s ? JSON.parse(JSON.stringify(s)) : { id: null, unit: S.sel, name: '', time: '22:00', days: [1, 2, 3, 4, 5], enabled: true, action: { power: true, mode: 'cool', target: 22, fan: 'auto' } };
  if (ed.action.power !== false) { ed.action.mode = ed.action.mode || 'cool'; ed.action.target = ed.action.target ?? 22; ed.action.fan = ed.action.fan || 'auto'; }
  else Object.assign(ed.action, { mode: 'cool', target: 22, fan: 'auto' });
  setText($i('ed-title'), s ? 'Edit Schedule' : 'New Schedule');
  fillUnitSelect($i('ed-unit'), true); $i('ed-unit').value = ed.unit; mirror($i('ed-unit'));
  $i('ed-time').value = ed.time;
  $i('ed-mode').value = ed.action.mode; mirror($i('ed-mode'));
  $i('ed-fan').value = ed.action.fan; mirror($i('ed-fan'));
  $i('ed-del-wrap').classList.toggle('hidden', !s);
  renderEditor();
  LG.push('sched', s ? 'Edit Schedule' : 'New Schedule', origin);
}
function renderEditor() {
  setHTML($i('ed-days'), DAY_ORDER.map((d) => `<button class="chip${ed.days.includes(d) ? ' is-active' : ''}" data-day="${d}" aria-pressed="${ed.days.includes(d)}">${DOW[d].slice(0, 2)}</button>`).join(''));
  const on = ed.action.power !== false;
  segSetters.edPower(on ? 'on' : 'off');
  $$('.ed-on').forEach((r) => r.classList.toggle('hidden', !on));
  setText($i('ed-temp'), `${tTarget(ed.action.target)}°`);
}
