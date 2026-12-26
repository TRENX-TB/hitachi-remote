'use strict';
/* Room sensors: take a unit's room temperature and/or humidity from any Home Assistant sensor (for example a
   Tuya temperature & humidity sensor added with Home Assistant's Tuya integration), whichever way the air
   conditioners themselves are controlled. Uses the Home Assistant URL and token saved under Connection. */
const settings = require('./settings');
const log = require('./log')('sensors');

let vals = {}, timer = null, onChange = () => {}, lastErr = null;
const FRESH_MS = 3 * 3600e3;   // battery sensors report on change, so allow a few hours between readings

function ha() { const s = settings.get(); return { url: String((s.ha && s.ha.url) || '').replace(/\/+$/, ''), token: (s.ha && s.ha.token) || '' }; }
function inUse() {
  const ids = new Set();
  for (const u of Object.values(settings.get().units || {})) { if (u.roomTemp) ids.add(u.roomTemp); if (u.roomHumidity) ids.add(u.roomHumidity); }
  return [...ids];
}
const NOT_HA = 'That address answered with a web page, not Home Assistant. Home Assistant’s address usually ends in :8123 (e.g. http://192.168.1.10:8123)';
async function haGet(url, token, path) {
  if (!url || !token) throw new Error('Add your Home Assistant URL and token first');
  let r;
  try { r = await fetch(url + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }); }
  catch (e) { throw Object.assign(new Error(`Couldn’t reach ${url}: ${e.cause ? e.cause.code || e.cause.message : e.message}`), { unreachable: true }); }
  if (r.status === 401) throw new Error('Home Assistant refused the token');
  if (r.status === 404 && /^\/api\/states\//.test(path)) throw Object.assign(new Error('Not found in Home Assistant'), { status: 404 });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch (e) { throw Object.assign(new Error(NOT_HA), { notHa: true }); }
  if (!r.ok) throw new Error(`Home Assistant answered ${r.status}`);
  return data;
}
const toC = (v, unit) => (/F/i.test(unit || '') ? (v - 32) * 5 / 9 : v);

async function refresh() {
  const { url, token } = ha(), ids = inUse();
  if (!url || !token || !ids.length) { if (Object.keys(vals).length) { vals = {}; onChange(); } lastErr = null; return; }
  let changed = false, err = null;
  for (const id of ids) {
    try {
      const e = await haGet(url, token, `/api/states/${encodeURIComponent(id)}`);
      const n = parseFloat(e.state), a = e.attributes || {};
      const v = Number.isFinite(n) ? n : null;
      const prev = vals[id];
      vals[id] = { v, unit: a.unit_of_measurement || null, name: a.friendly_name || id, at: Date.now(), changedAt: e.last_changed ? Date.parse(e.last_changed) : Date.now() };
      if (!prev || prev.v !== v) changed = true;
    } catch (e) { err = `${id}: ${e.message}`; }
  }
  for (const id of Object.keys(vals)) if (!ids.includes(id)) { delete vals[id]; changed = true; }
  if (err !== lastErr) { lastErr = err; if (err) log.warn(err); }
  if (changed) onChange();
}
function start(cb) { if (cb) onChange = cb; clearInterval(timer); refresh(); timer = setInterval(refresh, 60e3); }

const fresh = (id) => { const x = id && vals[id]; return x && x.v != null && Date.now() - x.at < FRESH_MS ? x : null; };

/* replace a unit's room temperature / humidity with its sensor's, when one is chosen and reporting */
function apply(slot, st) {
  const u = (settings.get().units || {})[slot] || {};
  const t = fresh(u.roomTemp), h = fresh(u.roomHumidity);
  if (!t && !h) return st;
  const out = { ...st, features: { ...(st.features || {}) } };
  if (t) { out.indoorTemp = Math.round(toC(t.v, t.unit) * 10) / 10; out.indoorSource = 'sensor'; }
  if (h) { out.humidity = Math.round(h.v); out.humiditySource = 'sensor'; out.features.humidity = true; }
  return out;
}

/* every temperature and humidity sensor in Home Assistant, for picking from */
async function list(url, token) {
  const cur = ha(), typed = String(token || '').trim();
  url = String(url || cur.url).trim().replace(/\/+$/, ''); token = String(token || cur.token).trim();
  if (url && !/^https?:\/\//i.test(url)) url = `http://${url}`;
  settings.guardSecrets({ ha: { url, token: typed } });   // the saved token isn't sent to a new address
  let all;
  try { all = await haGet(url, token, '/api/states'); }
  catch (e) {
    // no port given and it isn't Home Assistant there? try Home Assistant's usual port
    const u = (() => { try { return new URL(url); } catch (x) { return null; } })();
    if (!u || u.port || !(e.notHa || e.unreachable)) throw e;
    const alt = `${u.protocol}//${u.hostname}:8123`;
    try { all = await haGet(alt, token, '/api/states'); url = alt; } catch (e2) { throw (e2.notHa || e2.unreachable) ? e : e2; }   // found it on :8123 but e.g. the token was refused: say that
  }
  const sensors = all.filter((e) => /^sensor\./.test(e.entity_id)).map((e) => {
    const a = e.attributes || {}, unit = a.unit_of_measurement || '';
    const kind = a.device_class === 'temperature' || /°[CF]/.test(unit) ? 'temp' : a.device_class === 'humidity' || (unit === '%' && /humid/i.test(`${e.entity_id} ${a.friendly_name || ''}`)) ? 'hum' : null;
    return kind && { id: e.entity_id, name: a.friendly_name || e.entity_id, kind, value: e.state, unit };
  }).filter(Boolean).sort((x, y) => x.name.localeCompare(y.name));
  return { url, sensors };
}

function status() {
  const s = settings.get(), out = {};
  for (const [slot, u] of Object.entries(s.units || {})) {
    const pick = (id) => (id ? { id, ...(vals[id] || {}), fresh: !!fresh(id) } : null);
    out[slot] = { roomTemp: pick(u.roomTemp), roomHumidity: pick(u.roomHumidity) };
  }
  return { units: out, haSet: !!(s.ha && s.ha.url && s.ha.token), error: lastErr };
}

module.exports = { start, refresh, apply, list, status };
