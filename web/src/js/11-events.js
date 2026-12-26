/* ------------------------------ events ------------------------------ */
document.addEventListener('click', async (e) => {
  const t = e.target;
  if (LG.edit && LG.edit.on && t.closest('#home-grid')) return;
  const goto = t.closest('[data-goto]');
  if (goto) { LG.haptic(); LG.switchTab(goto.dataset.goto); return; }

  const us = t.closest('[data-unitset]');
  if (us) { e.stopPropagation(); openUnit(us.dataset.unitset, us.closest('.row') || us); return; }
  const acf = t.closest('[data-ac-addfound]');
  if (acf) { LG.haptic(); const d = acFound.find((x) => x.id === acf.dataset.acAddfound); if (d) addFound([d]); return; }
  const acr = t.closest('[data-ac-remove]');
  if (acr) { LG.haptic(); readAcAccounts(); acAccts.splice(Number(acr.dataset.acRemove), 1); renderAcAccounts(); return; }
  const pl = t.closest('[data-place]');
  if (pl) { LG.haptic(); savePlace(JSON.parse(pl.dataset.place)); return; }
  const clr = t.closest('[data-clear]');
  if (clr) { clearData(clr); return; }
  const ipb = t.closest('[data-ip]');
  if (ipb) { LG.haptic(); $i('unit-ip').value = ipb.dataset.ip; saveIp(unitScreenSlot, ipb.dataset.ip); return; }

  const slot = S.sel, u = U(slot);
  if (t.closest('[data-power]')) { e.stopPropagation(); LG.haptic(); send(slot, { power: !u.power }); return; }
  const ts = t.closest('[data-tstep]');
  if (ts) { LG.haptic(); nudgeTemp(slot, Number(u.target) + Number(ts.dataset.tstep) * (Number(u.tempStep) || 0.5)); return; }
  const md = t.closest('[data-setmode]');
  if (md) { if (md.classList.contains('is-disabled')) return; LG.haptic(); send(slot, u.power ? { mode: md.dataset.setmode } : { mode: md.dataset.setmode, power: true }); return; }
  const fs = t.closest('[data-setfan]');
  if (fs) {
    if (fs.classList.contains('is-disabled')) { LG.toast(`${fs.textContent.trim() || 'This speed'} isn\u2019t available in ${MODE[u.mode] ? MODE[u.mode].label : 'this'} mode`, 'info'); return; }
    LG.haptic(); send(slot, { fan: fs.dataset.setfan }); return; }
  const op = t.closest('[data-opt]');
  if (op) {
    if (op.classList.contains('is-disabled')) {
      const why = op.dataset.opt === 'silent' ? 'Silent isn\u2019t available in this mode' : (u.backend === 'aircloud' || (u.device && u.device.account)) ? 'airCloud doesn\u2019t offer this for your unit' : 'Not available on this unit';
      LG.toast(why, 'info'); return;
    }
    LG.haptic();
    const k = op.dataset.opt, f = u.features || {};
    if (k === 'swing') {
      const onDir = f.swings && !f.swings.includes('horizontal') ? (f.swings.find((x) => x !== 'off') || 'horizontal') : 'horizontal';
      send(slot, { swing: u.swing && u.swing !== 'off' ? 'off' : onDir });
    } else if (k === 'silent') {
      if (u.fan === 'quiet') send(slot, { fan: lastFan[slot] && lastFan[slot] !== 'quiet' ? lastFan[slot] : 'auto' });
      else { lastFan[slot] = u.fan; send(slot, u.power ? { fan: 'quiet' } : { fan: 'quiet', power: true }); }
    } else toggleFeature(k);
    return;
  }
  const ft = t.closest('[data-feat]');
  if (ft) { featureTap(ft); return; }
  const fw = t.closest('[data-frostwash]');
  if (fw) { confirmTap(fw, 'Tap Again to Start FrostWash', () => startFrostWash(fw.dataset.frostwash)); return; }
  const rf = t.closest('[data-resetfilter]');
  if (rf) { LG.haptic(); send(rf.dataset.resetfilter, { resetFilter: true }); LG.toast('Filter reminder reset', 'ok'); return; }
  const raw = t.closest('[data-raw]');
  if (raw) { openRaw(raw.dataset.raw, raw); return; }
  const stg = t.closest('[data-schedtoggle]');
  if (stg) {
    e.stopPropagation(); LG.haptic();
    const id = Number(stg.dataset.schedtoggle), s = S.schedules.find((x) => x.id === id);
    setSwitch(stg.querySelector('.switch'), !s.enabled);
    try { await api('PUT', `/api/schedules/${id}`, { enabled: !s.enabled }); } catch (err) { fail(err); setSwitch(stg.querySelector('.switch'), s.enabled); }
    return;
  }
  const sc = t.closest('[data-sched]');
  if (sc) { openEditor(Number(sc.dataset.sched), sc); return; }
  const push = t.closest('[data-push]');
  if (push) {
    const name = push.dataset.push;
    if (name === 'rates') renderRates();
    if (name === 'conn') renderConnForm();
    if (name === 'weather') { $i('wx-results').classList.add('hidden'); loadWeather(); }
    if (name === 'sensors') openSensors();
    if (name === 'zone') { openZone(push); return; }
    if (name === 'update') renderUpdate();
    if (name === 'reset') { $i('rs-word').value = ''; $i('rs-erase').disabled = true; }
    LG.push(name, ($i(`screen-${name}`) && $i(`screen-${name}`).dataset.title) || 'Connection', push);
    return;
  }
  const day = t.closest('[data-day]');
  if (day) { LG.haptic(); const d = Number(day.dataset.day); ed.days = ed.days.includes(d) ? ed.days.filter((x) => x !== d) : [...ed.days, d]; renderEditor(); return; }
  if (t.closest('#en-tablebtn')) { LG.haptic(); S.en.table = !S.en.table; renderEnergy(); return; }
  const hit = t.closest('#en-chart .hit');
  if (hit) { LG.haptic(); const i = Number(hit.dataset.i); S.en.pick = S.en.pick === i ? null : i; renderEnergy(); return; }
});
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('div[role=button]')) { e.preventDefault(); e.target.click(); } });

// desktop: hovering a bar shows its read-out
$i('en-chart').addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const hit = e.target.closest && e.target.closest('.hit');
  const i = hit ? Number(hit.dataset.i) : null;
  if (i !== S.en.pick) { S.en.pick = i; renderEnergy(); }
});
$i('en-chart').addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && S.en.pick != null) { S.en.pick = null; renderEnergy(); } });

// temperature slider
$i('t-range').addEventListener('input', (e) => {
  const t = Number(e.target.value);
  pend[S.sel].target = { v: t, until: Date.now() + 10000, id: ++pendSeq };
  setNum(R($i('c-main'), 'target'), `${tTarget(t)}<span class="deg">°</span>`, true);
});
$i('t-range').addEventListener('change', (e) => { clearTimeout(tempT[S.sel]); send(S.sel, { target: Number(e.target.value) }); });

function toggleFeature(k) {
  const slot = S.sel, u = U(slot);
  if (!(u.features || {})[k]) { LG.toast('Not available on this connection', 'info'); return; }
  const cmd = { [k]: !u[k] };
  if (k === 'eco' && cmd.eco) cmd.powerful = false;
  if (k === 'powerful' && cmd.powerful) { cmd.eco = false; if (u.goodSleep) cmd.goodSleep = false; }
  if (k === 'goodSleep' && cmd.goodSleep && u.powerful) cmd.powerful = false;
  if (cmd[k] && !u.power) cmd.power = true;
  send(slot, cmd);
}
const armed = new Map();
function featureTap(tile) {
  const slot = S.sel, k = tile.dataset.feat, u = U(slot);
  if (!(u.features || {})[k]) { LG.toast('Not available on this connection', 'info'); return; }
  LG.haptic();
  if (k === 'frostWash') {
    if (u.frostWash && u.frostWash.status === 'running') { LG.toast('FrostWash is already running', 'info'); return; }
    if (armed.get(tile)) { clearTimeout(armed.get(tile)); armed.delete(tile); tile.classList.remove('is-armed'); startFrostWash(slot); return; }
    tile.classList.add('is-armed'); renderMain();
    armed.set(tile, setTimeout(() => { armed.delete(tile); tile.classList.remove('is-armed'); renderMain(); }, 3500));
    return;
  }
  toggleFeature(k);
}
async function startFrostWash(slot) {
  try { S.units[slot] = await api('POST', `/api/units/${slot}/frostwash`); renderUnit(slot); LG.toast(`FrostWash started on ${nm(slot)}`, 'ok'); } catch (e) { fail(e); }
}

// header: All Off (tap twice)
let allOffArm = 0;
$i('hdr-alloff').addEventListener('click', async () => {
  LG.haptic();
  if (Date.now() - allOffArm > 3000) { allOffArm = Date.now(); LG.toast(SLOTS.length > 1 ? 'Tap again to turn all units off' : 'Tap again to turn it off', 'warn'); return; }
  allOffArm = 0;
  try { const v = await api('POST', '/api/all-off'); v.forEach((u) => { S.units[u.slot] = u; renderUnit(u.slot); }); LG.toast(SLOTS.length > 1 ? 'All units off' : 'Turned off', 'ok'); } catch (e) { fail(e); }
});
$i('ac-add-all').addEventListener('click', () => { LG.haptic(); addFound(acFound.filter((d) => !acLinked(d)), true); });
// extra airCloud accounts
$i('ac-add').addEventListener('click', () => { LG.haptic(); readAcAccounts(); acAccts.push({ id: '', email: '', password: '', passwordSet: false }); renderAcAccounts(); const c = $$('#ac-accounts [data-ac-email]'); if (c.length) c[c.length - 1].focus(); });

// room sensors
$i('rs-find').addEventListener('click', () => { LG.haptic(); findSensors(false); });
$i('rs-save').addEventListener('click', () => { LG.haptic(); saveSensors(); });

// outdoor weather
$i('wx-search').addEventListener('click', () => { LG.haptic(); searchPlaces(); });
$i('wx-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchPlaces(); } });

// On / Off timer pickers
const lastFan = {};
$$('[data-timer] select').forEach((sel) => sel.addEventListener('change', async () => {
  const kind = sel.closest('[data-timer]').dataset.timer, slot = S.sel, v = sel.value;
  sel.value = '';
  LG.haptic();
  try {
    if (v === 'cancel') { const t = timerOf(slot, kind === 'on'); if (t) S.timers = await api('DELETE', `/api/timers/${t.id}`); LG.toast(`${kind === 'on' ? 'On' : 'Off'} timer cancelled`, 'ok'); }
    else if (v) { S.timers = await api('POST', '/api/timers', { unit: slot, power: kind === 'on', minutes: Number(v), replace: true }); LG.toast(`${nm(slot)} turns ${kind} in ${durText(Number(v))}`, 'ok'); }
    renderTimers();
  } catch (e) { fail(e); }
}));
$i('unit-sel').addEventListener('change', (e) => { LG.haptic(); setSel(e.target.value); });

// add / remove air conditioners (More)
$i('unit-add').addEventListener('click', async (e) => {
  LG.haptic();
  try {
    const u = await api('POST', '/api/units', { name: `Air Conditioner ${SLOTS.length + 1}` });
    S.units[u.slot] = u; if (!SLOTS.includes(u.slot)) SLOTS = [...SLOTS, u.slot];
    renderNames(); LG.toast(`${u.name} added`, 'ok');
    openUnit(u.slot, e.currentTarget);
    $i('unit-name').focus(); $i('unit-name').select();
  } catch (err) { fail(err); }
});
$i('unit-remove').addEventListener('click', (e) => { if (SLOTS.length < 2) return; confirmTap(e.currentTarget, `Tap Again to Remove ${nm(unitScreenSlot)}`, async () => {
  const slot = unitScreenSlot, name = nm(slot);
  try { setUnits(await api('DELETE', `/api/units/${slot}`)); LG.toast(`${name} removed`, 'warn'); LG.back(); } catch (err) { fail(err); }
}); });

// clear logged data (More → Clear History)
const CLEAR = { climate: ['Tap Again to Clear Temperature & Humidity', 'Temperature & humidity history cleared'], energy: ['Tap Again to Clear Energy Use', 'Energy history cleared'], all: ['Tap Again to Clear Everything', 'All logged data cleared'] };
function clearData(btn) {
  const what = btn.dataset.clear;
  confirmTap(btn, CLEAR[what][0], async () => {
    try {
      await api('POST', '/api/data/clear', { what });
      LG.toast(CLEAR[what][1], 'warn');
      S.en.data = null; S.cl.data = null; S.en.pick = S.cl.pick = null;
      renderData(); refreshSummary(); refreshAllUnits();
    } catch (err) { fail(err); }
  });
}

['unit-step', 'rt-cur', 'cn-backend', 'cn-poll', 'ed-unit', 'ed-mode', 'ed-fan'].forEach((id) => $i(id).addEventListener('change', () => { mirror($i(id)); LG.haptic(); }));

// unit screen
$i('unit-name-save').addEventListener('click', async () => {
  LG.haptic();
  try { S.units[unitScreenSlot] = await api('PATCH', `/api/units/${unitScreenSlot}`, { name: $i('unit-name').value }); $i('unit-name').blur(); renderNames(); renderUnit(unitScreenSlot); LG.toast('Name saved', 'ok'); } catch (e) { fail(e); }
});
$i('unit-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $i('unit-name-save').click(); });
$i('unit-step').addEventListener('change', async () => {
  try { S.units[unitScreenSlot] = await api('PATCH', `/api/units/${unitScreenSlot}`, { tempStep: Number($i('unit-step').value) }); renderUnit(unitScreenSlot); } catch (e) { fail(e); }
});
$i('unit-scan').addEventListener('click', () => { LG.haptic(); scanFor(unitScreenSlot); });
$i('unit-ip-save').addEventListener('click', () => { LG.haptic(); saveIp(unitScreenSlot, $i('unit-ip').value); });
$i('unit-ip').addEventListener('keydown', (e) => { if (e.key === 'Enter') $i('unit-ip-save').click(); });
$i('raw-copy').addEventListener('click', async () => { LG.haptic(); LG.toast((await copyText(JSON.stringify(rawData, null, 2))) ? 'Copied' : 'Copy failed', 'ok'); });

// rates
$i('rt-cur').addEventListener('change', () => $$('.rt-sym').forEach((e) => setText(e, $i('rt-cur').value)));
$i('rt-save').addEventListener('click', async () => {
  LG.haptic();
  const n = (id) => Number(String($i(id).value).replace(',', '.'));
  try {
    S.settings = await api('PUT', '/api/settings', { currency: $i('rt-cur').value, tariff: rateTariff, flatRate: n('rt-flat-rate'), peakRate: n('rt-peak'), offPeakRate: n('rt-off'), offPeakStart: $i('rt-off-start').value, offPeakEnd: $i('rt-off-end').value });
    LG.toast('Rates saved', 'ok'); renderEnergy(); refreshAllUnits();
  } catch (e) { fail(e); }
});
$i('rt-recalc').addEventListener('click', (e) => confirmTap(e.currentTarget, 'Tap Again to Recalculate', async () => {
  try { const r = await api('POST', '/api/energy/recalculate'); S.summary = r.summary; LG.toast(`Re-priced ${r.rows.toLocaleString()} hours`, 'ok'); loadEnergy(); } catch (err) { fail(err); }
}));

// connection
$i('cn-backend').addEventListener('change', showConnGroup);
$i('cn-demo').addEventListener('click', async () => {
  LG.haptic();
  const on = !S.settings.demo;
  setSwitch($i('sw-demo'), on);
  try { S.settings = await api('PUT', '/api/settings', { demo: on }); S.en.data = S.cl.data = null; renderConnForm(); refreshAllUnits(); LG.toast(on ? 'Demo Mode is on' : 'Demo Mode is off', 'ok'); }
  catch (e) { setSwitch($i('sw-demo'), !on); fail(e); }
});
$i('unit-provider').addEventListener('change', async (e) => {
  LG.haptic();
  const slot = unitScreenSlot, p = e.target.value;
  if (!p) return;
  try { S.settings = await api('PUT', '/api/settings', { units: { [slot]: { backend: p } } }); renderUnitScreen(); LG.toast(`${nm(slot)} now uses ${PROVIDER[p].name}`, 'ok'); }
  catch (err) { fail(err); renderUnitScreen(); }
});
$i('cn-test').addEventListener('click', async (e) => {
  LG.haptic();
  const btn = e.currentTarget; btn.disabled = true; setText(btn.lastChild, 'Testing…');
  try {
    const r = await api('POST', '/api/connection/test', { ...connPayload(), backend: $i('cn-backend').value });
    setHTML($i('dl-devices'), (r.devices || []).map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join(''));
    setHTML($i('dl-sensors'), (r.sensors || []).map((d) => `<option value="${esc(d.id)}">${esc(d.name)}${d.unit ? ` (${esc(d.unit)})` : ''}</option>`).join(''));
    const bad = (r.accounts || []).filter((a) => !a.ok), n = (r.devices || []).length;
    acFound = $i('cn-backend').value === 'aircloud' ? (r.devices || []) : []; renderAcFound();
    if (bad.length) LG.toast(`Found ${n} unit${n === 1 ? '' : 's'} · ${bad.map((a) => a.email).join(', ')} couldn’t sign in`, 'warn');
    else LG.toast(`Connected · found ${n} unit${n === 1 ? '' : 's'}${(r.accounts || []).length > 1 ? ` on ${r.accounts.length} accounts` : ''}`, 'ok');
  } catch (err) { fail(err); }
  btn.disabled = false; setText(btn.lastChild, 'Test Connection');
});
$i('cn-save').addEventListener('click', async () => {
  LG.haptic();
  try { S.settings = await api('PUT', '/api/settings', connPayload()); renderConnForm(providersInUse().length > 1 && $i('cn-backend').value); LG.toast('Saved · connecting…', 'ok'); } catch (e) { fail(e); }
});

// schedule editor
$('#sched-add-top').addEventListener('click', (e) => openEditor(null, e.currentTarget));
$i('ed-tdown').addEventListener('click', () => { LG.haptic(); ed.action.target = clamp(Number(ed.action.target) - 0.5, 16, 32); renderEditor(); });
$i('ed-tup').addEventListener('click', () => { LG.haptic(); ed.action.target = clamp(Number(ed.action.target) + 0.5, 16, 32); renderEditor(); });
$i('ed-save').addEventListener('click', async () => {
  LG.haptic();
  const on = ed.action.power !== false;
  const action = on ? { power: true, mode: $i('ed-mode').value, target: ed.action.target, fan: $i('ed-fan').value } : { power: false };
  const body = { unit: $i('ed-unit').value, name: ed.name || '', time: $i('ed-time').value, days: ed.days, enabled: ed.id ? ed.enabled : true, action };
  try {
    if (ed.id) await api('PUT', `/api/schedules/${ed.id}`, body); else await api('POST', '/api/schedules', body);
    LG.toast('Schedule saved', 'ok'); LG.back();
  } catch (e) { fail(e); }
});
$i('ed-del').addEventListener('click', (e) => confirmTap(e.currentTarget, 'Tap Again to Delete', async () => {
  try { await api('DELETE', `/api/schedules/${ed.id}`); LG.toast('Schedule deleted', 'warn'); LG.back(); } catch (err) { fail(err); }
}));

// history chart: tap / drag / hover anywhere on the chart for the nearest reading
function pickClimate(e) {
  const r = e.target.closest && e.target.closest('.hitz');
  if (!r) return;
  const box = r.getBoundingClientRect(), n = Number(r.dataset.n);
  const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - box.left) / box.width) * (n - 1))));
  if (i !== S.cl.pick) { S.cl.pick = i; renderClimate(); }
}
$i('cl-chart').addEventListener('click', (e) => { LG.haptic(); pickClimate(e); });
$i('cl-chart').addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) pickClimate(e); });
$i('cl-chart').addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && S.cl.pick != null) { S.cl.pick = null; renderClimate(); } });

// Usage and History: the previous, next and today buttons
function dateButtons(id, st, reload) {
  const go = (date) => { st.date = date; st.pick = null; reload(); };
  $i(`${id}-prev`).addEventListener('click', () => { LG.haptic(); if (st.data) go(st.data.prev); });
  $i(`${id}-next`).addEventListener('click', () => { LG.haptic(); if (st.data && st.data.canNext) go(st.data.next); });
  $i(`${id}-today`).addEventListener('click', () => { LG.haptic(); go(null); });
}
dateButtons('en', S.en, loadEnergy);
dateButtons('cl', S.cl, loadClimate);
