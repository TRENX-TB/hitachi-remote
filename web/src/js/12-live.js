/* ------------------------------ data loading & live updates ------------------------------ */
async function refreshAllUnits() { try { setUnits(await api('GET', '/api/units')); } catch (e) {} }
/* the server's list of units is the truth: units can be added and removed */
function setUnits(list) {
  const before = SLOTS.join(',');
  S.units = {};
  list.forEach((u) => { S.units[u.slot] = u; });
  SLOTS = list.map((u) => u.slot);
  if (!SLOTS.includes(S.sel)) setSel(SLOTS[0]);
  if (SLOTS.join(',') !== before) { renderNames(); if (LG.screen === 'conn') renderConnForm(); }
  SLOTS.forEach(renderUnit);
  updateBadge();
}
async function refreshSummary() { try { S.summary = await api('GET', '/api/energy/summary'); renderSummary(); renderQuick(); } catch (e) {} }

/* Everything for the first screen arrives in one answer. It is also kept on the device, so the next time the app
   opens it paints at once from what was there last time and is brought up to date a moment later. */
async function bootstrap() { applyBoot(await api('GET', '/api/bootstrap'), false); }
function applyBoot(b, cached) {
  if (!cached) store('boot', b);
  S.units = {}; b.units.forEach((u) => { S.units[u.slot] = cached && !u.online ? { ...u, connecting: true } : u; });   // kept from last time: it may be back by now
  SLOTS = b.units.map((u) => u.slot);
  if (!SLOTS.includes(S.sel)) { S.sel = SLOTS[0]; store('sel', S.sel); }
  Object.assign(S, { conn: b.connection, settings: b.settings, schedules: b.schedules, timers: b.timers, log: b.log, summary: b.summary, server: b.server, update: b.update });
  setText($i('ab-version'), b.server.version); setText($i('ab-tz'), b.server.tz); setText($i('ab-db'), b.server.db);
  if (!cached && LG.screen === 'history') loadClimate();
  if (!cached && LG.screen === 'settings') renderData();
  renderNames(); SLOTS.forEach(renderUnit); updateBadge(); renderConn(); renderSchedules(); renderHistory(); renderSummary(); renderEnergy();
  if (cached) return;
  renderUpdate();
  if (b.setup && b.setup.needed) { if (LG.screen !== 'setup') startSetup(b.setup); return; }
  if (LG.screen === 'energy') loadEnergy();
  if (LG.screen === 'home') loadQuick(true);
  loadWeather(); loadSensors();
}

/* No word from the server itself for a while: nothing on screen can be trusted as live any more. */
let lostT = 0;
function lost() {
  lostT = lostT || setTimeout(() => {
    if (document.hidden) { lostT = 0; return; }
    S.conn = { ...S.conn, state: 'error', message: 'Can’t reach your server' }; renderConn();
    SLOTS.forEach((s) => { S.units[s] = { ...S.units[s], online: false, connecting: false }; renderUnit(s); });
  }, 45000);
}
function found() { clearTimeout(lostT); lostT = 0; }

let es = null, esWasOpen = false;
function connectStream() {
  try { if (es) es.close(); } catch (e) {}
  es = new EventSource('/api/stream');
  es.addEventListener('hello', () => { found(); if (esWasOpen) bootstrap().catch(() => {}); esWasOpen = true; });
  es.addEventListener('unit', (e) => { const v = JSON.parse(e.data); if (!SLOTS.includes(v.slot)) return; const old = S.units[v.slot]; S.units[v.slot] = v; LG.whenIdle(() => { renderUnit(v.slot); if (!old || old.name !== v.name) renderNames(); }); });
  es.addEventListener('sensors', (e) => { S.rs = JSON.parse(e.data); LG.whenIdle(() => { renderSensorsSub(); }); });
  es.addEventListener('weather', (e) => { S.wx = JSON.parse(e.data); LG.whenIdle(renderWeather); });
  es.addEventListener('units', (e) => { const list = JSON.parse(e.data); LG.whenIdle(() => setUnits(list)); });
  es.addEventListener('connection', (e) => { S.conn = JSON.parse(e.data); renderConn(); });
  es.addEventListener('timers', (e) => { S.timers = JSON.parse(e.data); LG.whenIdle(renderTimers); });
  es.addEventListener('schedules', (e) => { S.schedules = JSON.parse(e.data); LG.whenIdle(renderSchedules); });
  es.addEventListener('settings', (e) => { S.settings = JSON.parse(e.data); LG.whenIdle(() => { renderEnergy(); renderConn(); renderUnitRows(); renderEspUnits(); }); });
  es.addEventListener('update', (e) => { S.update = JSON.parse(e.data); LG.whenIdle(renderUpdate); });
  es.addEventListener('log', (e) => { S.log.unshift(JSON.parse(e.data)); S.log = S.log.slice(0, 50); LG.whenIdle(renderHistory); });
  es.onerror = () => { if (S.conn.state !== 'error') { S.conn = { ...S.conn, state: 'connecting' }; renderConn(); } lost(); };
}

LG.on('show', (screen) => {
  if (screen === 'energy') { refreshSummary(); loadEnergy(); }
  if (screen === 'home') { refreshSummary(); loadQuick(); }
  if (screen === 'schedule') { renderSchedules(); renderHistory(); }
  if (screen === 'settings') { renderUnitRows(); renderData(); }
  if (screen === 'history') loadClimate();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) bootstrap().catch(() => {}); });

// slow clocks: "last update", FrostWash countdown, history times, energy refresh
setInterval(() => {
  LG.whenIdle(() => {
    if (LG.screen === 'schedule') renderHistory();
    if (LG.screen === 'home') renderMain();
    if (LG.screen === 'unit') renderStatus(unitScreenSlot);
  });
}, 15000);
setInterval(() => {
  if (document.hidden) return;
  if (LG.screen === 'energy' && S.en.data && S.en.data.current) { refreshSummary(); loadEnergy(); }
  if (LG.screen === 'history' && S.cl.data && S.cl.data.current) loadClimate();
  if (LG.screen === 'home') { refreshSummary(); loadQuick(true); }
}, 60000);
let rsT = 0;
addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { if (LG.screen === 'energy') renderEnergy(); if (LG.screen === 'history') renderClimate(); if (LG.screen === 'home') renderQuick(); }, 150); });

/* ------------------------------ boot ------------------------------ */
segSetters.enView = initSeg($i('en-view'), S.en.view, (v) => { S.en.view = v; S.en.pick = null; store('ev', v); loadEnergy(); });
segSetters.enMetric = initSeg($i('en-metric'), S.en.metric, (v) => { S.en.metric = v; store('em', v); renderEnergy(); });
segSetters.clView = initSeg($i('cl-view'), S.cl.view, (v) => { S.cl.view = v; S.cl.pick = null; store('cv', v); loadClimate(); });
segSetters.clMetric = initSeg($i('cl-metric'), S.cl.metric, (v) => { S.cl.metric = v; S.cl.pick = null; store('cm', v); renderClimate(); });
segSetters.rtTariff = initSeg($i('rt-tariff'), 'flat', (v) => { rateTariff = v; showTariff(); });
// how the unit's picture looks: shown at once, then saved
const pictureSetting = (key) => async (v) => {
  const slot = unitScreenSlot;
  if (S.units[slot]) S.units[slot][key] = v;
  if (slot === S.sel) renderMain();
  try { S.units[slot] = await api('PATCH', `/api/units/${slot}`, { [key]: v }); } catch (e) { fail(e); }
};
segSetters.unitFacing = initSeg($i('unit-facing'), 'front', pictureSetting('facing'));
segSetters.unitSwSpeed = initSeg($i('unit-swspeed'), 'normal', pictureSetting('swingSpeed'));
segSetters.theme = initSeg($i('seg-theme'), currentTheme(), (t) => setAppTheme(t));
segSetters.ctone = initSeg($i('seg-ctone'), html.classList.contains('dark') ? 'dark' : 'light', (t) => setColourTone(t));
segSetters.wxMode = initSeg($i('wx-mode'), 'fallback', async (m) => {
  try { S.settings = await api('PUT', '/api/settings', { weather: { mode: m } }); loadWeather(); refreshAllUnits(); } catch (e) { fail(e); }
});
segSetters.edPower = initSeg($i('ed-power'), 'on', (v) => { ed.action.power = v === 'on'; renderEditor(); });
buildConnUnits();

LG.start();
rise(LG.screen);
AirViz.init();
syncThemeUi();
try { const c = load('boot', null); if (c && c.server && c.units && c.units.length) applyBoot({ ...c, connection: { ...c.connection, state: 'connecting' } }, true); } catch (e) {}
(function boot(n) {   // if the server can't be reached, keep what's on screen and keep trying, a little less often each time
  bootstrap().then(() => { found(); connectStream(); }).catch((e) => { lost(); if (!n) fail(e); setTimeout(() => boot(n + 1), Math.min(15000, 1500 * (n + 1))); });
})(0);
