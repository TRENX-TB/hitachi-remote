'use strict';
/* Backup: the units' names and looks, the logged readings and energy use, schedules, rates and the time zone, in one JSON file.
   Never in it: passwords, tokens, logins, addresses, or your town.
   A file that comes back is not trusted: every value is checked before anything is stored, and it is stored all at once or not at all.
   What is already in the app always wins, so the same file can be imported twice. */
const { db, kvGet, kvSet, save } = require('./db');
const config = require('./config');
const settings = require('./settings');
const units = require('./units');
const scheduler = require('./scheduler');
const energy = require('./energy');
const climate = require('./climate');
const setup = require('./setup');

const FORMAT = 'hitachi-remote-backup', VERSION = 1;
const PREFS = ['currency', 'tariff', 'flatRate', 'peakRate', 'offPeakRate', 'offPeakStart', 'offPeakEnd', 'timezone'];
const CLIMATE = ['ts', 't_sum', 't_n', 't_min', 't_max', 'h_sum', 'h_n', 'h_min', 'h_max', 'o_sum', 'o_n'];
const MAX_ROWS = 1e6;   // about 50 years of two units
const isDemo = () => energy.isDemo() || climate.isDemo();

function make() {
  if (isDemo()) throw new Error('The demo’s made-up history can’t be exported. Turn Demo Mode off first');
  save();
  const s = settings.get(), short = (v) => (v == null ? null : Math.round(v * 1e4) / 1e4);
  const bySlot = (sql) => { const q = db.prepare(sql).raw(); return Object.fromEntries(units.slots().map((slot) => [slot, q.all(slot).map((r) => r.map(short))])); };
  return {
    format: FORMAT, version: VERSION, app: config.version, created: new Date().toISOString(),
    units: units.slots().map((slot) => { const u = units.view(slot); return { slot, name: u.name, tempStep: u.tempStep, facing: u.facing, swingSpeed: u.swingSpeed }; }),
    preferences: Object.fromEntries(PREFS.map((k) => [k, s[k]])),
    schedules: scheduler.list().map(({ unit, name, enabled, time, days, action }) => ({ unit, name, enabled, time, days, action })),
    energy: bySlot('SELECT hour, kwh, cost FROM energy WHERE unit = ? ORDER BY hour'),
    climate: bySlot(`SELECT ${CLIMATE.join(', ')} FROM climate WHERE unit = ? ORDER BY ts`),
  };
}

/* ---------- checking a file ---------- */
const bad = (why) => { throw Object.assign(new Error(`This backup can’t be used: ${why}`), { status: 400 }); };
const within = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;
const isTime = (v) => Number.isInteger(v) && v % 300 === 0 && within(v, 946684800, Date.now() / 1000 + 86400);   // since 2000, not in the future
const goodEnergy = (r) => r.length === 3 && isTime(r[0]) && within(r[1], 0, 1000) && within(r[2], 0, 1e6);
const goodSet = (sum, n, lo, hi) => Number.isInteger(n) && within(n, 0, 1e4) && (n === 0 ? sum === null && lo === null && hi === null : within(sum, -150 * n, 150 * n) && within(lo, -150, 150) && within(hi, -150, 150));
const goodClimate = (r) => r.length === CLIMATE.length && isTime(r[0]) && goodSet(r[1], r[2], r[3], r[4]) && goodSet(r[5], r[6], r[7], r[8]) && goodSet(r[9], r[10], r[10] ? 0 : null, r[10] ? 0 : null);

function check(b) {
  if (!b || b.format !== FORMAT) bad('it isn’t a Hitachi Remote backup');
  if (b.version !== VERSION) bad('it was made by a newer version of the app. Update first');
  if (!Array.isArray(b.units) || !b.units.length || b.units.length > 40) bad('it has no air conditioners in it');
  const seen = new Set(), names = new Set();
  const list = b.units.map((u) => {
    const name = u && typeof u.name === 'string' ? u.name.trim().slice(0, 40) : '';
    if (!name || !/^unit\d{1,3}$/.test(u.slot) || seen.has(u.slot) || names.has(name.toLowerCase())) bad('its list of air conditioners is damaged');
    seen.add(u.slot); names.add(name.toLowerCase());
    return { slot: u.slot, name, tempStep: u.tempStep, facing: u.facing, swingSpeed: u.swingSpeed };
  });
  let total = 0;
  const rows = (group, good, what) => new Map(list.map(({ slot }) => {
    const r = group && Object.hasOwn(group, slot) ? group[slot] : [];
    if (!Array.isArray(r) || (total += r.length) > MAX_ROWS || !r.every((x) => Array.isArray(x) && good(x))) bad(`its ${what} is damaged`);
    return [slot, r];
  }));
  return { units: list, energy: rows(b.energy, goodEnergy, 'energy history'), climate: rows(b.climate, goodClimate, 'temperature history'),
    schedules: Array.isArray(b.schedules) ? b.schedules.slice(0, 200) : [], preferences: b.preferences && typeof b.preferences === 'object' ? b.preferences : {} };
}

/* ---------- storing it ---------- */
const addEnergy = db.prepare('INSERT OR IGNORE INTO energy (unit, hour, kwh, cost) VALUES (?, ?, ?, ?)');
const addClimate = db.prepare(`INSERT OR IGNORE INTO climate (unit, ${CLIMATE.join(', ')}) VALUES (?${', ?'.repeat(CLIMATE.length)})`);
const hoursOf = db.prepare('SELECT DISTINCT ts / 3600 FROM climate WHERE unit = ?').pluck();

const store = db.transaction((b, replace) => {
  if (replace) { units.slots().forEach(units.erase); settings.update(Object.fromEntries(PREFS.filter((k) => b.preferences[k] !== undefined && b.preferences[k] !== '').map((k) => [k, b.preferences[k]]))); }
  const known = new Map(units.slots().map((slot) => [units.view(slot).name.toLowerCase(), slot])), to = { all: 'all' }, done = { units: 0, energy: 0, climate: 0, schedules: 0 };
  for (const u of b.units) {
    let slot = known.get(u.name.toLowerCase());   // the same name is the same air conditioner
    if (!slot) { slot = units.create(u.name); units.setLook(slot, u); done.units++; }
    to[u.slot] = slot;
    for (const r of b.energy.get(u.slot)) done.energy += addEnergy.run(slot, ...r).changes;
    const have = new Set(hoursOf.all(slot));   // older readings are kept per hour, so an hour is taken whole or not at all
    for (const r of b.climate.get(u.slot)) if (!have.has(Math.floor(r[0] / 3600))) done.climate += addClimate.run(slot, ...r).changes;
  }
  done.schedules = scheduler.add(b.schedules.filter((s) => s && Object.hasOwn(to, s.unit)).map((s) => ({ ...s, unit: to[s.unit] })));
  if (replace) kvSet('setup.keep', true);        // the setup page goes on with these
  return done;
});

async function restore(body) {
  const b = check(body), first = setup.needed();
  if (first) { energy.clearDemoHistory(); climate.clearDemo(); }
  else if (settings.get().demo || isDemo()) throw new Error('Turn Demo Mode off first, under More → Connection');
  save();   // what is already here wins, so all of it has to be in the file
  const done = store(b, first && kvGet('setup.fresh', false) && !kvGet('setup.keep', false));
  units.logEvent(null, 'system', `Imported a backup: ${done.energy + done.climate} readings`);
  await units.reload();
  scheduler.rebuild();
  return { ...done, timezone: settings.get().timezone, setup: setup.state() };
}

module.exports = { make, restore };
