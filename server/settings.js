'use strict';
/* Settings = environment defaults, overridden by anything saved from the UI (kv "settings").
   Secrets are never sent back to the browser — only whether they are set. */
const crypto = require('crypto');
const config = require('./config');
const { kvGet, kvSet, slots } = require('./db');
const { trimSlashes, forbidden, REFUSED } = require('./address');

const SECRET = [['aircloud', 'password'], ['ha', 'token'], ['mqtt', 'password'], ['esphome', 'password']];

function defaults() {
  const u = (s) => ({ ...config.units[s] });
  return {
    timezone: '',                    // '' = the container's TZ
    updateCheck: true,               // look for a new version once a day (updates.js)
    currency: config.defaults.currency,
    tariff: 'flat',                 // flat | tou
    flatRate: config.defaults.rate,
    peakRate: config.defaults.rate,
    offPeakRate: Math.round(config.defaults.rate * 0.5 * 1000) / 1000,
    offPeakStart: '00:30',
    offPeakEnd: '07:30',
    backend: config.backend,
    pollSeconds: config.pollSeconds,
    aircloud: { email: config.aircloud.email, password: config.aircloud.password, accounts: [] },   // accounts: extra airCloud logins [{ id, email, password }]
    ha: { url: config.ha.url, token: config.ha.token },
    mqtt: { url: config.mqtt.url, username: config.mqtt.username, password: config.mqtt.password },
    esphome: { username: config.esphome.username, password: config.esphome.password, subnet: config.esphome.subnet },
    units: { unit1: u('unit1'), unit2: u('unit2') },
    weather: { mode: config.weather.mode, lat: config.weather.lat, lon: config.weather.lon, place: config.weather.place },
  };
}

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    if (k === '__proto__') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object') out[k] = merge(a[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

const LINK = { aircloud: 'aircloudId', esphome: 'ip', homeassistant: 'climate', mqtt: 'mqttBase' };   // what ties a unit to its provider
const PROVIDERS = ['aircloud', 'esphome', 'homeassistant', 'mqtt'];

/* connection: the provider that is set up ('' = none yet). demo: the app's own switch. backend: what is in use, so 'mock' in the demo.
   A unit can have a provider of its own in units[slot].backend; the others use the connection. */
function get() {
  const saved = kvGet('settings', {}), s = merge(defaults(), saved);
  s.connection = PROVIDERS.includes(s.backend) ? s.backend : '';
  // before 1.6 the demo was the connection 'mock', MOCK_MODE, or what you got with nothing set
  s.demo = typeof saved.demo === 'boolean' ? saved.demo : config.mockMode || s.backend === 'mock' || (!s.connection && kvGet('energy.demo', false));
  s.backend = s.demo ? 'mock' : s.connection;
  return s;
}
const providerOf = (s, slot) => (s.demo ? 'mock' : (s.units[slot] || {}).backend || s.connection);
/* which connections are in use, and for which units: [{ backend, slots }] */
function connections(s, all = slots()) {
  const by = new Map();
  for (const slot of all) { const p = providerOf(s, slot); by.set(p, [...(by.get(p) || []), slot]); }
  return [...by].map(([backend, list]) => ({ backend, slots: list }));
}
/* what a provider still needs before it can work, in words, or '' */
function missing(provider, s = get()) {
  if (provider === 'aircloud') return (s.aircloud.email && s.aircloud.password) || s.aircloud.accounts.some((a) => a.password) ? '' : 'Enter your airCloud Go email and password';
  if (provider === 'homeassistant') return !s.ha.url ? 'Enter the address of Home Assistant' : !s.ha.token ? 'Enter a Home Assistant access token' : '';
  if (provider === 'mqtt') return s.mqtt.url ? '' : 'Enter the address of your MQTT broker';
  if (provider === 'esphome') return Object.values(s.units).some((u) => u.ip) ? '' : 'Enter the IP address of an ESPHome unit';
  return 'Choose a connection';
}
const configured = () => { const s = get(); return [s.connection, ...Object.values(s.units).map((u) => u.backend)].some((p) => p && !missing(p, s)); };

/* one @, something before it, and a dot in what comes after */
function isEmail(s) {
  const [name, domain, more] = s.split('@');
  return s.length <= 254 && more === undefined && !!name && !!domain && !/\s/.test(s) && domain.indexOf('.') > 0 && !domain.endsWith('.');
}

/* Extra airCloud accounts: tidy them up, and keep each saved password when the field was left blank */
function fillAccounts(list, savedList) {
  if (!Array.isArray(list)) return undefined;
  const saved = Array.isArray(savedList) ? savedList : [];
  const seen = new Set();
  return list.filter((a) => a && String(a.email || '').trim()).map((a) => {
    const email = String(a.email).trim();
    if (!isEmail(email)) throw new Error(`“${email.slice(0, 80)}” doesn’t look like an email address`);
    if (seen.has(email.toLowerCase())) throw new Error(`${email} is added twice`);
    seen.add(email.toLowerCase());
    // The id is stable: the one it already has, or the saved one for this email, or one made from the email.
    // (It used to be random, so units found while testing were linked to an id the save then replaced.)
    const prior = saved.find((x) => String(x.email || '').toLowerCase() === email.toLowerCase());
    const made = 'acct' + crypto.createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 10);
    const id = String(a.id || (prior && prior.id) || made).replace(/[^\w-]/g, '').slice(0, 24) || made;
    const old = saved.find((x) => x.id === id) || prior;
    return { id, email, password: a.password ? String(a.password) : (old && old.password) || '' };
  });
}

/* A saved token or password only ever goes to the machine it was saved for. With a new address it has to be typed again,
   so nobody can make the app send it somewhere else. */
const hasKind = (s) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s);   // http://, mqtt://…
const machine = (url) => { const s = String(url || ''); try { return new URL(hasKind(s) ? s : `http://${s}`).hostname.toLowerCase(); } catch (e) { return s; } };
function guardSecrets(p) {
  const cur = get();
  for (const [grp, key, what] of [['ha', 'token', 'token'], ['mqtt', 'password', 'password']]) {
    const n = p[grp];
    if (n && n.url && !n[key] && cur[grp][key] && machine(n.url) !== machine(cur[grp].url)) throw new Error(`Enter the ${what} again to use it with a new address`);
  }
}
/* the addresses of Home Assistant and the MQTT broker: tidied, and only of a kind the app can use */
function address(v, kinds, example) {
  let s = trimSlashes(v);
  if (!s) return '';
  if (!hasKind(s)) s = `${kinds[0]}://${s}`;
  let u; try { u = new URL(s); } catch (e) { u = null; }
  if (!u || !u.hostname || !kinds.includes(u.protocol.slice(0, -1))) throw new Error(`Enter an address like ${example}`);
  if (forbidden(u.hostname.replace(/^\[|\]$/g, ''))) throw new Error(REFUSED);
  if (u.username || u.password) throw new Error('Leave the name and password out of the address: they have their own fields');
  return s;
}
const haAddress = (v) => address(v, ['http', 'https'], 'http://192.168.1.10:8123');
/* tidy what was sent before anything uses it: groups are groups, the rest is text or numbers */
function clean(patch) {
  const p = JSON.parse(JSON.stringify(patch || {}));
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const flat = (g, skip) => { for (const [k, v] of Object.entries(g)) if (k !== skip) g[k] = typeof v === 'number' ? v : typeof v === 'string' ? v.slice(0, 4000) : ''; };
  for (const k of ['aircloud', 'ha', 'mqtt', 'esphome', 'units', 'weather']) if (k in p) {
    if (!plain(p[k])) throw new Error('Those settings can’t be read');
    if (k !== 'units') flat(p[k], 'accounts');
  }
  for (const slot of Object.keys(p.units || {})) { if (!/^unit\d{1,3}$/.test(slot) || !plain(p.units[slot])) delete p.units[slot]; else flat(p.units[slot]); }
  if (p.ha && p.ha.url) p.ha.url = haAddress(p.ha.url);
  if (p.mqtt && p.mqtt.url) p.mqtt.url = address(p.mqtt.url, ['mqtt', 'mqtts', 'ws', 'wss', 'tcp', 'ssl', 'tls'], 'mqtt://192.168.1.10:1883');
  guardSecrets(p);
  return p;
}

/* a name from the time zone database, like Europe/London */
function isZone(z) {
  if (typeof z !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{1,49}$/.test(z)) return false;
  try { return !!new Intl.DateTimeFormat('en', { timeZone: z }); } catch (e) { return false; }
}

/* Save a partial update. Blank secrets mean "keep the saved one". */
function update(patch) {
  const saved = kvGet('settings', {});
  const p = clean(patch);
  if (p.aircloud && 'accounts' in p.aircloud) p.aircloud.accounts = fillAccounts(p.aircloud.accounts, ((saved.aircloud || {}).accounts)) || [];
  for (const [grp, key] of SECRET) {
    if (p[grp] && (p[grp][key] === '' || p[grp][key] == null)) delete p[grp][key];
  }
  const allowed = ['timezone', 'updateCheck', 'currency', 'tariff', 'flatRate', 'peakRate', 'offPeakRate', 'offPeakStart', 'offPeakEnd',
    'backend', 'demo', 'pollSeconds', 'aircloud', 'ha', 'mqtt', 'esphome', 'units', 'weather'];
  for (const k of Object.keys(p)) if (!allowed.includes(k)) delete p[k];
  for (const k of ['flatRate', 'peakRate', 'offPeakRate']) if (k in p) {
    const n = Number(p[k]); if (!(n >= 0) || n > 100) throw new Error('Rates must be a number between 0 and 100');
    p[k] = n;
  }
  for (const k of ['offPeakStart', 'offPeakEnd']) if (k in p && !/^([01]\d|2[0-3]):[0-5]\d$/.test(p[k])) throw new Error('Times must look like 23:30');
  if ('currency' in p) {
    p.currency = String(p.currency ?? '').trim();
    if (!p.currency || p.currency.length > 6 || /[<>&"'`]/.test(p.currency)) throw new Error('Pick a currency symbol');
  }
  if ('tariff' in p && !['flat', 'tou'].includes(p.tariff)) throw new Error('Unknown tariff');
  if ('backend' in p && p.backend !== 'mock' && !PROVIDERS.includes(p.backend)) throw new Error('Unknown connection type');
  if ('updateCheck' in p && typeof p.updateCheck !== 'boolean') throw new Error('Checking for updates is on or off');
  if ('timezone' in p && p.timezone !== '' && !isZone(p.timezone)) throw new Error('Unknown time zone');
  if ('demo' in p && typeof p.demo !== 'boolean') throw new Error('Demo Mode is on or off');
  if (p.backend === 'mock') { p.demo = true; delete p.backend; }                    // choosing 'mock' switches the demo on, and keeps the connection for later
  else if (p.backend && !('demo' in p)) p.demo = false;
  if ('pollSeconds' in p) p.pollSeconds = Math.max(5, Math.min(600, Number(p.pollSeconds) || 30));
  if (p.weather) {
    const w = p.weather;
    if ('mode' in w && !['off', 'fallback', 'always'].includes(w.mode)) throw new Error('Unknown weather setting');
    for (const [k, lim] of [['lat', 90], ['lon', 180]]) if (k in w && w[k] !== '' && w[k] != null) {
      const n = Number(w[k]); if (!(Math.abs(n) <= lim)) throw new Error('That location doesn’t look right'); w[k] = Math.round(n * 1e4) / 1e4;
    }
    if ('place' in w) w.place = String(w.place || '').slice(0, 80);
  }
  for (const slot of Object.keys(p.units || {})) {
    for (const k of ['roomTemp', 'roomHumidity']) {
      const v = p.units[slot] && p.units[slot][k];
      if (v !== undefined && v !== '' && !/^sensor\.[a-z0-9_]+$/i.test(String(v).trim())) throw new Error('Pick a sensor from Home Assistant (sensor.…)');
      if (typeof v === 'string') p.units[slot][k] = v.trim();
    }
    if (p.units[slot].backend && !PROVIDERS.includes(p.units[slot].backend)) throw new Error('Unknown connection type');
    const ip = p.units && p.units[slot] && p.units[slot].ip;
    if (ip !== undefined && ip !== '') {
      const clean = trimSlashes(ip).replace(/^https?:\/\//, '');
      if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(clean)) throw new Error('Enter an IP address like 192.168.1.40');
      p.units[slot].ip = clean;
    }
  }
  kvSet('settings', tidyProviders(merge(saved, p)));
  return get();
}

/* A unit only keeps a provider of its own while it differs from the connection. When every unit has ended up with the same one,
   that becomes the connection. */
function tidyProviders(saved) {
  const all = slots(), of = (s) => ((saved.units || {})[s] || {}).backend || '';
  if (!all.some(of)) return saved;
  const base = PROVIDERS.includes(saved.backend) ? saved.backend : PROVIDERS.includes(config.backend) ? config.backend : '';
  const used = new Set(all.map((s) => of(s) || base).filter(Boolean));
  const main = !base || used.size === 1 ? of(all.find(of)) : base;
  if (main !== base || PROVIDERS.includes(saved.backend)) saved.backend = main;
  for (const s of all) if (of(s) === main) delete saved.units[s].backend;
  return saved;
}

/* A removed unit's link, address and sensors go with it: its place can be taken by the next unit that is added. */
function forgetUnit(slot) {
  const saved = kvGet('settings', {});
  if (!saved.units || !saved.units[slot]) return;
  delete saved.units[slot];
  kvSet('settings', saved);
}

function publicView() {
  const s = JSON.parse(JSON.stringify(get()));
  for (const [grp, key] of SECRET) { s[grp][key + 'Set'] = !!s[grp][key]; delete s[grp][key]; }
  s.aircloud.accounts = (s.aircloud.accounts || []).map((a) => ({ id: a.id, email: a.email, passwordSet: !!a.password }));
  s.mockLocked = false;   // before 1.6 MOCK_MODE could lock the demo on
  return s;
}

/* Price of one kWh at a moment, for the configured tariff */
function isOffPeak(ts, s = get()) {
  if (s.tariff !== 'tou') return false;
  const d = new Date(ts);
  const m = d.getHours() * 60 + d.getMinutes();
  const toMin = (hm) => { const [h, mm] = String(hm).split(':').map(Number); return h * 60 + mm; };
  const a = toMin(s.offPeakStart), b = toMin(s.offPeakEnd);
  return a <= b ? (m >= a && m < b) : (m >= a || m < b);   // the window may cross midnight
}
function rateAt(ts, s = get()) {
  if (s.tariff !== 'tou') return Number(s.flatRate) || 0;
  return Number(isOffPeak(ts, s) ? s.offPeakRate : s.peakRate) || 0;
}

module.exports = { LINK, haAddress, get, connections, missing, configured, update, clean, guardSecrets, forgetUnit, publicView, rateAt, isOffPeak, fillAccounts };
