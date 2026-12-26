/* ------------------------------ sending commands ------------------------------ */
async function send(slot, cmd) {
  const id = ++pendSeq, until = Date.now() + 8000;
  for (const [k, v] of Object.entries(cmd)) pend[slot][k] = { v, until, id };
  renderUnit(slot);
  try {
    const v = await api('POST', `/api/units/${slot}/command`, cmd);
    // keep showing the new values until the unit reports them (cloud/MQTT units confirm a moment later)
    for (const k of Object.keys(cmd)) if (pend[slot][k] && pend[slot][k].id === id) Object.assign(pend[slot][k], { done: true, until: Date.now() + 6000 });
    S.units[slot] = v;
  } catch (e) {
    for (const k of Object.keys(cmd)) if (pend[slot][k] && pend[slot][k].id === id) delete pend[slot][k];
    fail(e);
  }
  renderUnit(slot);
}

const tempT = {};
function nudgeTemp(slot, target) {
  const u = U(slot);
  const lim = u.limits || { min: 16, max: 32 };
  const t = clamp(Math.round(target * 2) / 2, lim.min, lim.max);
  pend[slot].target = { v: t, until: Date.now() + 10000, id: ++pendSeq };
  renderUnit(slot);
  clearTimeout(tempT[slot]);
  tempT[slot] = setTimeout(() => send(slot, { target: t }), 380);
}

/* ------------------------------ live status of one unit (More → the unit) ------------------------------ */
function statusCol(slot) {
  const n = esc(nm(slot));
  const row = (key, ic, color, label, kw = '') => `<div class="row static" data-st="${key}" data-kw="${n} ${kw}"><span class="row-lead"><span class="tile" style="--t:${color}">${svg(ic)}</span><span class="row-text"><span class="row-label">${label}</span><span class="row-sub hidden" data-sub></span></span></span><span class="row-value tnum" data-v>—</span></div>`;
  return `
  <div class="stack-lg" data-unit="${slot}">
    <div class="hidden" data-r="alerts"><div class="section-label"><span>Needs Attention</span></div><div class="card overflow-hidden iconed" data-r="alertlist"></div></div>
    <div>
      <div class="section-label"><span>Climate</span></div>
      <div class="card overflow-hidden iconed">
        ${row('indoor', 'thermo', '#ff9f0a', 'Indoor', 'room temperature')}
        ${row('outdoor', 'cloud', '#30b0c7', 'Outdoor', 'outside temperature')}
        ${row('humidity', 'drop', '#0a84ff', 'Humidity', 'relative humidity')}
        ${row('target', 'thermo', '#5e5ce6', 'Target', 'setpoint')}
      </div>
    </div>
    <div>
      <div class="section-label"><span>Operation</span></div>
      <div class="card overflow-hidden iconed">
        ${row('compressor', 'cpu', '#ff375f', 'Compressor', 'inverter running')}
        ${row('power', 'bolt', '#ffcc00', 'Power Draw', 'watts consumption')}
        ${row('today', 'chart', '#30d158', 'Used Today', 'energy kwh')}
        ${row('mode', 'fan', '#8e8e93', 'Mode & Fan', 'operating')}
      </div>
    </div>
    <div>
      <div class="section-label"><span>Maintenance</span></div>
      <div class="card overflow-hidden iconed">
        ${row('filter', 'filter', '#5e5ce6', 'Filter', 'clean reminder')}
        ${row('frost', 'frost', '#30b0c7', 'FrostWash', 'clean mold guard')}
        <button class="row act accent" data-frostwash="${slot}" data-kw="${n} frostwash clean start"><span class="row-label">Start FrostWash</span></button>
        <button class="row act accent hidden" data-resetfilter="${slot}" data-kw="${n} filter reset"><span class="row-label">Reset Filter Reminder</span></button>
      </div>
    </div>
    <div>
      <div class="section-label"><span>Connection</span></div>
      <div class="card overflow-hidden iconed">
        ${row('online', 'wifi', '#30d158', 'State', 'online offline connection')}
        ${row('rssi', 'wifi', '#0a84ff', 'Wi-Fi Signal', 'rssi strength')}
        ${row('error', 'warn', '#ff453a', 'Error Code', 'fault diagnostic alarm')}
        ${row('seen', 'clock', '#8e8e93', 'Last Update', 'updated')}
        <button class="row" data-raw="${slot}" data-kw="${n} raw data json diagnostics"><span class="row-lead"><span class="tile" style="--t:#30b0c7">${svg('grid')}</span><span class="row-label">All Reported Values</span></span><span class="row-trail">${CHEV}</span></button>
      </div>
      <div class="section-foot" data-r="pfoot"></div>
    </div>
  </div>`;
}

const R = (root, key) => root && root.querySelector(`[data-r="${key}"]`);
const segSetters = {};

/* ------------------------------ the Remote card (always the unit picked in the list) ------------------------------ */
function renderMain() {
  const slot = S.sel, u = U(slot);
  if (!u) return;
  const card = $i('c-main');
  const m = MODE[u.mode] || MODE.cool;
  const on = !!u.power, f = u.features || {}, lim = u.limits || { min: 16, max: 32 }, step = Number(u.tempStep) || 0.5;
  const fw = u.frostWash || {};
  if (!card._sel) {   // a mode / fan / option button that becomes the selected one springs
    card._sel = new MutationObserver((rs) => { if (motionReady) for (const r of rs) if (r.target.classList.contains('is-active') && !/\bis-active\b/.test(r.oldValue || '')) pop(r.target, 1.1); });
    card._sel.observe(card, { subtree: true, attributeFilter: ['class'], attributeOldValue: true });
  }
  const key = `${slot}|${on ? u.mode : 'off'}`, was = card._key;   // the mode tile springs when it changes; the picture when power does
  if (was && was !== key) { pop(R(card, 'tile'), 1.18); if (was.endsWith('|off') !== !on) pop($i('ac-stage'), 0.95); }
  card._key = key;
  card.classList.toggle('is-off', !on);
  setVar(R(card, 'tile'), '--t', on ? m.color : '#8e8e93');
  setIcon(R(card, 'tile').firstElementChild, m.icon);
  setSwitch(R(card, 'sw'), on);
  setText(R(card, 'name'), u.name);
  const idle = u.compressor === 'idle' && u.mode !== 'fan' ? ' · idle' : '';
  setNum(R(card, 'cap'), !u.online ? awayText(u)
    : u.leaveHome && on ? 'Leave Home · 10° guard'
    : on ? `${m.verb}${idle} · Fan ${FAN[u.fan] || ''}${u.swing && u.swing !== 'off' ? ' · Swing' : ''}`
    : fw.status === 'running' ? 'FrostWash running' : 'Off');
  setNum(R(card, 'target'), `${tTarget(u.target)}<span class="deg">°</span>`, true);
  setNum(R(card, 'tsub'), [u.indoorTemp != null ? `Room ${t1(u.indoorTemp)}` : '', u.outdoorTemp != null ? `Out ${t1(u.outdoorTemp)}` : '', u.humidity != null ? `${u.humidity}% RH` : '', on && u.powerW != null ? watts(u.powerW) : ''].filter(Boolean).join(' · ') || '—');
  const range = $i('t-range');
  setAttr(range, 'min', lim.min); setAttr(range, 'max', lim.max); setAttr(range, 'step', step);
  if (!range.classList.contains('dragging') && Number(range.value) !== Number(u.target)) range.value = u.target;
  paintRange(range);
  card.querySelector('[data-tstep="-1"]').disabled = u.target <= lim.min;
  card.querySelector('[data-tstep="1"]').disabled = u.target >= lim.max;
  $$('[data-setmode]', card).forEach((b) => {
    b.classList.toggle('is-active', b.dataset.setmode === u.mode);
    b.classList.toggle('is-disabled', !!(f.modes && !f.modes.includes(b.dataset.setmode)));
  });
  $$('[data-setfan]', card).forEach((b) => {
    b.classList.toggle('is-active', b.dataset.setfan === u.fan);
    b.classList.toggle('is-disabled', !!(f.fans && !f.fans.includes(b.dataset.setfan)));
  });
  setNum(R(card, 'modev'), u.leaveHome && on ? 'Leave Home' : m.label);
  setNum(R(card, 'fanv'), FAN[u.fan] || '—');
  const opt = (k) => card.querySelector(`[data-opt="${k}"]`);
  opt('swing').classList.toggle('is-active', !!(u.swing && u.swing !== 'off'));
  opt('swing').classList.toggle('is-disabled', !!(f.swings && f.swings.length < 2));
  for (const k of ['eco', 'powerful', 'goodSleep']) { opt(k).classList.toggle('is-active', !!u[k]); opt(k).classList.toggle('is-disabled', !f[k]); }
  opt('silent').classList.toggle('is-active', u.fan === 'quiet');
  opt('silent').classList.toggle('is-disabled', !!(f.fans && !f.fans.includes('quiet')));
  renderTimers();
  // special modes
  for (const t of $$('[data-feat]')) {
    const k = t.dataset.feat, ok = !!f[k];
    t.classList.toggle('is-na', !ok);
    let active, val;
    if (k === 'frostWash') {
      active = fw.status === 'running';
      val = !ok ? 'Not available' : t.classList.contains('is-armed') ? 'Tap again to start' : active ? (fw.endsAt ? `${countdown(fw.endsAt - Date.now())} left` : 'Running') : fw.lastRun ? `Ran ${ago(fw.lastRun).replace(/ days ago$/, 'd ago').replace(/ h ago$/, 'h ago').toLowerCase()}` : 'Clean the coil';
    } else {
      active = !!u[k];
      val = !ok ? 'Not available' : active ? 'On · 10° guard' : 'Off';
    }
    t.classList.toggle('is-on', !!active && ok);
    setText(t.querySelector('.sc-value'), val);
  }
  AirViz.update(u, slot);
  setMood(moodNow());
  renderQuick();
}

function renderUnit(slot) {
  if (!S.units[slot]) return;
  renderUnitPicker();
  renderUnitRows();
  updateBadge();
  if (slot === S.sel) { renderMain(); if (LG.screen === 'history') renderClimate(); }
  if (LG.screen === 'unit' && unitScreenSlot === slot) { renderStatus(slot); renderUnitScreen(); }
}

const awayText = (u) => (u.connecting ? 'Connecting…' : 'Offline');   // still trying, or given up on (server/reach.js)

/* the unit picker in the header: one button, a native menu of every unit */
function unitSub(u) {
  if (!u.online) return awayText(u);
  const m = MODE[u.mode] || MODE.cool;
  return `${u.power ? `${m.verb} · ${tTarget(u.target)}°` : 'Off'}${u.indoorTemp != null ? ` · Room ${t1(u.indoorTemp)}` : ''}`;
}
function renderUnitPicker() {
  const sel = $i('unit-sel');
  const opts = SLOTS.map((s) => `<option value="${s}">${esc(nm(s))}</option>`).join('');
  if (sel.dataset.k !== opts) { sel.innerHTML = opts; sel.dataset.k = opts; }
  if (sel.value !== S.sel) sel.value = S.sel;
  // the dot is about the unit beside it: green, orange while it is being connected to (or the server is), red when it can't be reached
  const u = S.units[S.sel], state = S.conn.state === 'connecting' || !u || u.connecting ? 'off' : u.online ? '' : 'red';
  setClass($i('status-dot'), `dot ${state}`.trim());
  setText($i('status-text'), S.units[S.sel] ? nm(S.sel) : 'Connecting…');
  $i('hdr-alloff').classList.toggle('is-on', SLOTS.some((s) => S.units[s] && S.units[s].power));
}

function stRow(col, key, value, cls = '', sub = null, hidden = false) {
  const r = col.querySelector(`[data-st="${key}"]`);
  r.classList.toggle('hidden', hidden);
  const v = r.querySelector('[data-v]');
  if (key === 'online') setHTML(v, value); else setText(v, value);   // the only one with a dot in it; the rest is text from the unit
  setClass(v, `row-value tnum ${cls}`.trim());
  const s = r.querySelector('[data-sub]');
  s.classList.toggle('hidden', !sub);
  if (sub) setText(s, sub);
}

function renderStatus(slot) {
  const u = U(slot);
  const col = $(`#unit-status [data-unit="${slot}"]`);
  if (!u || !col) return;
  const f = u.features || {};
  stRow(col, 'indoor', t1(u.indoorTemp), '', u.indoorSource === 'sensor' ? 'From the room sensor' : null);
  stRow(col, 'outdoor', f.outdoor || u.outdoorTemp != null ? t1(u.outdoorTemp) : 'Not reported', '', u.outdoorSource === 'weather' ? `From the weather${S.wx && S.wx.place ? ` · ${S.wx.place.split(',')[0]}` : ''}` : null);
  stRow(col, 'humidity', u.humidity != null ? `${u.humidity}%` : 'Not reported', '', u.humiditySource === 'sensor' ? 'From the room sensor' : null);
  stRow(col, 'target', u.power ? `${tTarget(u.target)}°` : `${tTarget(u.target)}° · off`);
  stRow(col, 'compressor', u.compressor === 'running' ? 'Running' : u.compressor === 'idle' ? 'Idle' : 'Not reported', u.compressor === 'running' ? 'ok' : '');
  const src = `${u.powerMeasured ? 'Measured' : 'Estimated from the unit’s state'}${u.powerSource === 'meter' ? ' · kWh from its meter' : ''}`;
  stRow(col, 'power', watts(u.powerW), '', src);
  stRow(col, 'today', `${kwh(u.todayKwh)} · ${money(u.todayCost)}`);
  stRow(col, 'mode', u.power ? `${(MODE[u.mode] || MODE.cool).label} · ${FAN[u.fan] || ''}` : 'Off');
  const fl = u.filter || {};
  stRow(col, 'filter', fl.due == null ? 'Not reported' : fl.due ? 'Clean filter' : 'OK', fl.due ? 'warn' : fl.due === false ? 'ok' : '', fl.hours != null ? `${fl.hours} h since last clean` : null);
  const fw = u.frostWash || {};
  stRow(col, 'frost', !f.frostWash ? 'Not available' : fw.status === 'running' ? 'Running' : fw.lastRun ? ago(fw.lastRun) : 'Idle', fw.status === 'running' ? 'ok' : '', fw.status === 'running' && fw.endsAt ? `${countdown(fw.endsAt - Date.now())} left` : null);
  col.querySelector('[data-frostwash]').classList.toggle('hidden', !f.frostWash || fw.status === 'running');
  col.querySelector('[data-resetfilter]').classList.toggle('hidden', !(u.backend === 'mock' && fl.hours > 0));
  stRow(col, 'online', u.online ? '<span class="dot"></span>Online' : `<span class="dot ${u.connecting ? 'off' : 'red'}"></span>${awayText(u)}`, u.online || u.connecting ? '' : 'bad', BACKEND[u.backend] ? `via ${BACKEND[u.backend]}` : null);
  stRow(col, 'rssi', rssiText(u.rssi), u.rssi != null && u.rssi < -75 ? 'small warn' : 'small');
  stRow(col, 'error', u.errorCode ? String(u.errorCode) : 'None', u.errorCode ? 'bad' : 'ok');
  stRow(col, 'seen', ago(u.lastSeen));
  setText(R(col, 'pfoot'), u.device && (u.device.model || u.device.id) ? `${u.device.model || ''}${u.device.model && u.device.id ? ' · ' : ''}${u.device.id || ''}` : '');
  // diagnostic alerts
  const alerts = [];
  if (!u.online && !u.connecting) alerts.push(['warn', '#ff453a', 'Unit offline', 'No data from the unit — check its Wi-Fi or bridge']);
  if (u.errorCode) alerts.push(['warn', '#ff453a', `Error ${u.errorCode}`, 'Reported by the unit']);
  if (fl.due) alerts.push(['filter', '#ff9f0a', 'Clean the filter', fl.hours != null ? `${fl.hours} h of use since the last clean` : 'The unit is asking for a filter clean']);
  if (u.rssi != null && u.rssi < -78) alerts.push(['wifi', '#ff9f0a', 'Weak Wi-Fi signal', `${u.rssi} dBm`]);
  R(col, 'alerts').classList.toggle('hidden', !alerts.length);
  setHTML(R(col, 'alertlist'), alerts.map(([ic, c, l, s]) => `<div class="row static"><span class="row-lead"><span class="tile" style="--t:${c}">${svg(ic)}</span><span class="row-text"><span class="row-label">${esc(l)}</span><span class="row-sub">${esc(s)}</span></span></span></div>`).join(''));
}
const needsCare = (u) => !!(u && ((!u.online && !u.connecting) || u.errorCode || (u.filter && u.filter.due)));

function updateBadge() {
  const bad = SLOTS.some((s) => needsCare(S.units[s]));
  $i('badge-status').classList.toggle('hidden', !bad && !(S.update && S.update.newer));
}

/* names shown in many places */
function renderNames() {
  $$('[data-unitname]').forEach((e) => setText(e, nm(e.dataset.unitname)));
  fillUnitSelect($i('ed-unit'), true);
  renderUnitRows();
  renderUnitPicker();
  renderEspUnits();
}
function fillUnitSelect(sel, withAll) {
  const v = sel.value;
  setHTML(sel, SLOTS.map((s) => `<option value="${s}">${esc(nm(s))}</option>`).join('') + (withAll && SLOTS.length > 1 ? '<option value="all">All units</option>' : ''));
  if (v) sel.value = v;
  if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  mirror(sel);
}
function mirror(sel) { const lbl = sel.closest('.row') && sel.closest('.row').querySelector('.row-value'); if (lbl && sel.selectedIndex >= 0) setText(lbl, sel.options[sel.selectedIndex].text); }

function renderUnitRows() {
  const box = $i('set-units');
  if (!box) return;
  setHTML(box, SLOTS.map((s) => {
    const u = S.units[s] || {};
    const m = MODE[u.mode] || MODE.cool;
    const care = needsCare(u);
    return `<button class="row" data-unitset="${s}" data-kw="status telemetry rename name unit air conditioner filter frostwash"><span class="row-lead grow"><span class="tile" style="--t:${u.power && u.online ? m.color : '#8e8e93'}">${svg(m.icon)}</span><span class="row-text"><span class="row-label truncate">${esc(nm(s))}</span><span class="row-sub truncate">${esc(u.slot ? unitSub(u) : '—')}</span></span></span><span class="row-trail">${care ? `<span class="care" style="color:rgb(var(--ios-orange))">${svg('warn')}</span>` : ''}${CHEV}</span></button>`;
  }).join(''));
}

/* ------------------------------ which unit the Remote, Usage and History show ------------------------------ */
function setSel(slot) {
  if (!SLOTS.includes(slot)) return;
  S.sel = slot; store('sel', slot);
  renderUnitPicker(); renderMain(); loadQuick(true);
  S.en.pick = null; S.cl.pick = null;
  renderEnergy();
  if (LG.screen === 'history') loadClimate(); else S.cl.data = null;
}
