'use strict';
/* Owns the connections in use (an adapter for each provider, with its own units) and the live state of every unit.
   Everything that changes is broadcast to browsers over Server-Sent Events. */
const EventEmitter = require('events');
const { db, slots, save: saveReadings } = require('./db');
const settings = require('./settings');
const energy = require('./energy');
const climate = require('./climate');
const weather = require('./weather');
const sensors = require('./sensors');
const { createAdapter } = require('./adapters');
const { MODES, FANS, SWINGS } = require('./adapters/base');
const { Reach } = require('./reach');
const log = require('./log')('units');

const bus = new EventEmitter();
bus.setMaxListeners(100);

const getUnit = db.prepare('SELECT slot, name, temp_step, facing, swing_speed FROM units WHERE slot = ?');
const FACINGS = ['left', 'front', 'right'];
const SWING_SPEEDS = ['slow', 'normal', 'fast'];
const addEvent = db.prepare('INSERT INTO events (ts, unit, source, text) VALUES (?, ?, ?, ?)');
const trimEvents = db.prepare('DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT 500)');
const listEvents = db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?');

let adapters = [];          // one for each connection in use
const adapterOf = (slot) => adapters.find((a) => a.slots.includes(slot));
const live = {};            // slot -> adapter state
const lastSeen = {};        // slot -> ms
const powerSource = {};     // slot -> meter | measured | estimated
const reach = new Reach();
const told = {};            // slot -> what the open pages were last told: online, connecting or offline
function reachOf(slot) {
  const a = adapterOf(slot);
  if (!a || a.name === 'none') return 'offline';
  const s = settings.get(), ready = a.name === 'mock' || (!settings.missing(a.name, s) && (a.name === 'aircloud' || !!(s.units[slot] || {})[settings.LINK[a.name]]));
  return reach.of(slot, { up: a.status.state === 'connected', state: live[slot], reports: a.reports, ready });
}
/* time passes without anything arriving, too: tell the pages when a unit has gone from connecting to offline */
function watch() { for (const slot of slots()) if (told[slot] !== reachOf(slot)) bus.emit('event', 'unit', view(slot)); }
let sampleTimer = null, watchTimer = null;

function meta(slot) {
  const r = getUnit.get(slot);
  return { name: r ? r.name : slot, tempStep: r ? r.temp_step : 0.5, facing: r && FACINGS.includes(r.facing) ? r.facing : 'front', swingSpeed: r && SWING_SPEEDS.includes(r.swing_speed) ? r.swing_speed : 'normal' };
}

let todayCache = { t: 0, v: null };
const todayFor = (slot) => {
  if (!todayCache.v || Date.now() - todayCache.t > 10e3) todayCache = { t: Date.now(), v: energy.today() };
  return todayCache.v[slot] || { kwh: 0, cost: 0 };
};
function view(slot) {
  const st = sensors.apply(slot, weather.apply(live[slot] || {}));   // room sensor and outdoor weather, when chosen
  const m = meta(slot);
  const today = todayFor(slot);
  const at = told[slot] = reachOf(slot);
  const watts = st.powerW != null ? st.powerW : energy.estimateWatts(st);
  return {
    slot, name: m.name, tempStep: m.tempStep, facing: m.facing, swingSpeed: m.swingSpeed,
    ...st,
    online: at === 'online', connecting: at === 'connecting',
    powerW: watts,
    powerMeasured: st.powerW != null,
    powerSource: powerSource[slot] || (st.energyTotalKwh != null ? 'meter' : st.powerW != null ? 'measured' : 'estimated'),
    todayKwh: today.kwh, todayCost: today.cost,
    lastSeen: lastSeen[slot] || null,
    backend: (adapterOf(slot) || { name: null }).name,
  };
}
const views = () => slots().map(view);

function logEvent(unit, source, text) {
  const ev = { ts: Date.now(), unit, source, text };
  const r = addEvent.run(ev.ts, unit, source, text);
  if (r.lastInsertRowid % 50 === 0) trimEvents.run();
  bus.emit('event', 'log', { id: Number(r.lastInsertRowid), ...ev });
}

let starting = Promise.resolve();
const startAdapter = () => (starting = starting.then(connect, connect));   // one at a time, so no connection is left running unseen
async function connect() {
  const before = Object.fromEntries(slots().map((slot) => [slot, (adapterOf(slot) || {}).name]));
  const old = adapters; adapters = [];
  for (const a of old) { a.removeAllListeners(); try { await a.stop(); } catch (e) { log.warn(e.message); } }
  const s = settings.get();
  adapters = settings.connections(s, slots()).map((c) => createAdapter({ ...s, backend: c.backend }, c.slots));
  reach.restart();
  log.info(`backend: ${adapters.map((a) => a.name).join(' + ')}`);
  for (const adapter of adapters) {
    adapter.on('state', (slot, st) => {
      live[slot] = st;
      lastSeen[slot] = Date.now();
      bus.emit('event', 'unit', view(slot));
    });
    adapter.on('status', () => { bus.emit('event', 'connection', connection()); watch(); });
    // a unit that moves to another connection starts afresh: what the old one said (the demo, say) isn't about this one
    for (const slot of adapter.slots) if (before[slot] && before[slot] !== adapter.name) { delete live[slot]; delete lastSeen[slot]; delete powerSource[slot]; bus.emit('event', 'unit', view(slot)); }
  }
  saveReadings();   // before made-up history comes in or goes out
  if (s.backend === 'mock') {
    const n = energy.seedDemoHistory();
    if (n) log.info(`seeded ${n} hours of demo energy history`);
    const c = climate.seedDemo();
    if (c) log.info(`seeded ${c} demo temperature/humidity readings`);
  } else {
    const n = energy.clearDemoHistory();
    if (n) { log.info(`removed ${n} hours of demo energy history`); logEvent(null, 'system', 'Demo energy history cleared'); }
    const c = climate.clearDemo();
    if (c) log.info(`removed ${c} demo temperature/humidity readings`);
  }
  for (const a of adapters) await a.start();
  bus.emit('event', 'connection', connection());
}

/* one connection says how it is itself; several are summed up by the one that needs attention most */
const NAME = { mock: 'Demo', aircloud: 'airCloud', esphome: 'ESPHome', homeassistant: 'Home Assistant', mqtt: 'MQTT' };
function connection() {
  const parts = adapters.map((a) => ({ backend: a.name, ...a.status }));
  if (!parts.length) return { backend: null, state: 'connecting', message: '' };
  if (parts.length === 1) return parts[0];
  const worst = parts.find((p) => p.state === 'error') || parts.find((p) => p.state !== 'connected');
  return { ...(worst || parts[0]), message: worst ? `${NAME[worst.backend] || 'Not set up'}: ${worst.message}` : parts.map((p) => NAME[p.backend]).join(' + '), parts };
}

function startSampling() {
  clearInterval(sampleTimer);
  const tick = () => {
    // the demo only logs next to its own made-up history, never into real readings
    const demo = settings.get().demo, logEnergy = !demo || energy.isDemo(), logClimate = !demo || climate.isDemo();
    for (const slot of slots()) {
      let st = live[slot];
      if (!st || (adapterOf(slot) || { name: 'none' }).name === 'none') continue;
      if (reachOf(slot) === 'offline') st = { ...st, online: false, powerW: null };   // what it last said may be long out of date
      const measured = st.powerW != null;
      if (logEnergy) powerSource[slot] = energy.sample(slot, { energyTotalKwh: st.energyTotalKwh, watts: measured ? st.powerW : energy.estimateWatts(st), measured });
      const merged = sensors.apply(slot, weather.apply(st));
      if (logClimate && (st.online || merged.indoorSource === 'sensor')) climate.sample(slot, merged);   // a room sensor keeps logging even if the unit is offline   // temperature/humidity log (5-minute averages in data.db)
    }
  };
  tick();
  sampleTimer = setInterval(tick, 60e3);
  clearInterval(watchTimer); watchTimer = setInterval(watch, 5000);
}

/* Validate and apply a command. source: user | schedule | timer */
async function command(slot, cmd, source = 'user', label) {
  if (!slots().includes(slot)) throw new Error('Unknown unit');
  if (!adapterOf(slot)) throw new Error('Not connected');
  const st = live[slot] || {};
  const c = {};
  if (cmd.power !== undefined) c.power = !!cmd.power;
  if (cmd.mode !== undefined) { if (!MODES.includes(cmd.mode)) throw new Error('Unknown mode'); c.mode = cmd.mode; }
  if (cmd.fan !== undefined) { if (!FANS.includes(cmd.fan)) throw new Error('Unknown fan speed'); c.fan = cmd.fan; }
  if (cmd.swing !== undefined) { if (!SWINGS.includes(cmd.swing)) throw new Error('Unknown louver setting'); c.swing = cmd.swing; }
  if (cmd.target !== undefined) {
    const t = Number(cmd.target);
    const lim = st.limits || { min: 16, max: 32 };
    if (!isFinite(t)) throw new Error('Bad temperature');
    c.target = Math.round(Math.min(lim.max, Math.max(lim.min, t)) * 2) / 2;
  }
  for (const k of ['eco', 'powerful', 'leaveHome', 'goodSleep']) if (cmd[k] !== undefined) {
    if (st.features && st.features[k] === false) throw new Error('This unit does not support that mode');
    c[k] = !!cmd[k];
  }
  if (cmd.resetFilter) c.resetFilter = true;
  if (!Object.keys(c).length) throw new Error('Nothing to change');
  await dispatch(slot, c);
  logEvent(slot, source, label || describe(c));
  return view(slot);
}

/* One command at a time per unit. A cloud unit is sent its whole state on every change, so two changes made close
   together (mode, then fan) must not overlap: the second would be built from the state before the first and undo it.
   Changes that arrive while one is on its way are merged and go out together as a single command when it finishes. */
const cmdQ = {};
function dispatch(slot, c) {
  const q = cmdQ[slot] || (cmdQ[slot] = { busy: false, next: null });
  if (q.busy) {
    if (!q.next) { const n = { cmd: {} }; n.p = new Promise((res, rej) => { n.res = res; n.rej = rej; }); q.next = n; }
    Object.assign(q.next.cmd, c);
    return q.next.p;
  }
  q.busy = true;
  return adapterOf(slot).command(slot, c).finally(() => {
    q.busy = false;
    const n = q.next; q.next = null;
    if (n) { if (adapterOf(slot)) dispatch(slot, n.cmd).then(n.res, n.rej); else n.rej(new Error('Not connected')); }
  });
}

const MODE_TXT = { cool: 'Cool', heat: 'Heat', dry: 'Dry', fan: 'Fan', auto: 'Auto' };
function describe(c) {
  const p = [];
  if (c.power === true) p.push('Turned on'); if (c.power === false) p.push('Turned off');
  if (c.mode) p.push(`${MODE_TXT[c.mode]} mode`);
  if (c.target !== undefined) p.push(`${c.target}°`);
  if (c.fan) p.push(`fan ${c.fan}`);
  if (c.swing) p.push(`louver ${c.swing}`);
  if (c.eco !== undefined) p.push(`Eco ${c.eco ? 'on' : 'off'}`);
  if (c.powerful !== undefined) p.push(`Powerful ${c.powerful ? 'on' : 'off'}`);
  if (c.leaveHome !== undefined) p.push(`Leave Home ${c.leaveHome ? 'on' : 'off'}`);
  if (c.goodSleep !== undefined) p.push(`GoodSleep ${c.goodSleep ? 'on' : 'off'}`);
  if (c.resetFilter) p.push('Filter reminder reset');
  const s = p.join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function frostWash(slot, source = 'user') {
  if (!adapterOf(slot)) throw new Error('Not connected');
  await adapterOf(slot).frostWash(slot);
  logEvent(slot, source, 'FrostWash started');
  return view(slot);
}

/* add / remove air conditioners */
function createUnit(name) {
  const n = String(name || '').trim().slice(0, 40) || 'New Air Conditioner';
  if (slots().length >= 40) throw new Error('That’s as many air conditioners as the app can hold');
  const ids = new Set(slots());
  let i = 1; while (ids.has(`unit${i}`)) i++;
  const slot = `unit${i}`;
  const pos = (db.prepare('SELECT MAX(pos) m FROM units').get().m || 0) + 1;
  db.prepare("INSERT INTO units (slot, name, pos, facing) VALUES (?, ?, ?, 'front')").run(slot, n, pos);
  settings.forgetUnit(slot);   // older versions left a removed unit's link behind
  logEvent(slot, 'system', `Added ${n}`);
  return slot;
}
/* after units are added or removed: reconnect, and tell every open page which units there are and what they are linked to */
async function unitsChanged() {
  todayCache = { t: 0, v: null };
  await startAdapter();
  bus.emit('event', 'settings', settings.publicView());
  bus.emit('event', 'units', views());
}
async function addUnit(name) {
  const slot = createUnit(name);
  await unitsChanged();
  return view(slot);
}
/* add several at once, each already linked to a cloud unit (e.g. every airCloud unit found on all accounts) */
async function addUnits(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('Nothing to add');
  if (list.length > 20) throw new Error('That’s too many at once');
  const links = {};
  for (const it of list) {
    const slot = createUnit(it && it.name);
    if (it && it.aircloudId) links[slot] = { backend: 'aircloud', aircloudId: String(it.aircloudId).slice(0, 80) };
  }
  if (Object.keys(links).length) settings.update({ units: links });
  await unitsChanged();
  return views();
}
function erase(slot) {   // the unit and everything saved about it
  saveReadings();
  for (const [table, column] of [['units', 'slot'], ['energy', 'unit'], ['climate', 'unit'], ['schedules', 'unit'], ['timers', 'unit']]) db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(slot);
  db.prepare('DELETE FROM kv WHERE key = ?').run(`energy.meta.${slot}`);
  settings.forgetUnit(slot);
  delete live[slot]; delete lastSeen[slot]; delete powerSource[slot]; delete told[slot];
}
async function removeUnit(slot) {
  const all = slots();
  if (!all.includes(slot)) throw new Error('Unknown unit');
  if (all.length < 2) throw new Error('Keep at least one air conditioner');
  const name = meta(slot).name;
  db.transaction(() => erase(slot))();
  logEvent(null, 'system', `Removed ${name}`);
  await unitsChanged();
  return views();
}

/* a unit's own settings: save one and tell every open page */
function save(slot, column, value) {
  db.prepare(`UPDATE units SET ${column} = ? WHERE slot = ?`).run(value, slot);
  const v = view(slot);
  bus.emit('event', 'unit', v);
  return v;
}
function oneOf(choices, value, message) {
  if (!choices.includes(value)) throw Object.assign(new Error(message), { status: 400 });
  return value;
}
const goodName = (name) => { const n = String(name || '').trim().slice(0, 40); if (!n) throw new Error('Enter a name'); return n; };
const rename = (slot, name) => save(slot, 'name', goodName(name));
const setName = (slot, name) => { db.prepare('UPDATE units SET name = ? WHERE slot = ?').run(goodName(name), slot); };   // the same, without telling anyone yet
const setTempStep = (slot, step) => save(slot, 'temp_step', Number(step) === 1 ? 1 : 0.5);
/* which way the picture of the unit faces on the Remote: left, front or right */
const setFacing = (slot, facing) => save(slot, 'facing', oneOf(FACINGS, facing, 'Facing must be left, front or right'));
/* all of it at once, from a backup; what isn't known is left as it is on a new unit */
function setLook(slot, { tempStep, facing, swingSpeed }) {
  db.prepare('UPDATE units SET temp_step = ?, facing = ?, swing_speed = ? WHERE slot = ?').run(tempStep === 1 ? 1 : 0.5, FACINGS.includes(facing) ? facing : 'front', SWING_SPEEDS.includes(swingSpeed) ? swingSpeed : 'normal', slot);
}
/* how fast the flap swings in the app's picture of the unit (the unit itself sets its own pace) */
const setSwingSpeed = (slot, speed) => save(slot, 'swing_speed', oneOf(SWING_SPEEDS, speed, 'Swing speed must be slow, normal or fast'));

module.exports = {
  slots, addUnit, addUnits, removeUnit, create: createUnit, erase, setName, setLook, reload: unitsChanged, bus, views, view, startAdapter, startSampling, connection, command, frostWash, rename, setTempStep, setFacing, setSwingSpeed, logEvent,
  events: (n = 50) => listEvents.all(n),
  test: async (s) => { const a = createAdapter(s, slots()); try { return await a.test(); } finally { try { await a.stop(); } catch (e) {} } },
  stop: async () => { clearInterval(sampleTimer); clearInterval(watchTimer); for (const a of adapters) await a.stop(); },
  names: () => Object.fromEntries(slots().map((s) => [s, meta(s).name])),
};
