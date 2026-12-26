'use strict';
/* First-boot setup. The app starts on /setup until it has been set up once; a note in the database ('setup.done') remembers it.
   An install that already has a connection, from an earlier version or from the container's settings, never sees it. */
const { db, kvGet, kvSet, wipe } = require('./db');
const settings = require('./settings');
const units = require('./units');

const { LINK } = settings;
const scheduler = require('./scheduler');
const PAGE = '/setup';

const needed = () => !kvGet('setup.done', false);
const finished = () => { kvSet('setup.done', true); kvSet('setup.again', false); };
if (needed() && settings.configured()) finished();

/* what the setup page starts from: a new install starts empty; the units of an earlier version, of a backup, or from before the
   setup was started again are kept */
function state() {
  if (!needed()) return { needed: false };
  const s = settings.get();
  return {
    needed: true, again: kvGet('setup.again', false), demo: s.demo,
    units: kvGet('setup.fresh', false) && !kvGet('setup.keep', false) ? [] : units.slots().map((slot) => {
      const own = s.units[slot] || {}, provider = own.backend || s.connection;
      return { slot, name: units.view(slot).name, provider, link: own[LINK[provider]] || '' };
    }),
  };
}

/* '/' leads to the setup page while it is needed, and the setup page leads back to '/' once it isn't */
function redirect(req, res, next) {
  if (req.method !== 'GET' || needed() === (req.path === PAGE)) return next();
  res.set('Cache-Control', 'no-store').redirect(302, needed() ? PAGE : '/');
}

/* { demo: true, timezone? }
   or { demo: false, units: [{ slot?, key?, name, provider, link, roomTemp?, roomHumidity? }], aircloud, ha, mqtt, esphome,
        timezone?, rates?, weather?, schedules?: [{ unit: a unit's key, or 'all', time, days, action }] } */
async function complete(body) {
  if (!needed()) throw Object.assign(new Error('The app is already set up. Change it under More'), { status: 409 });
  if (body.cancel === true) {   // started again by mistake: everything is still as it was
    if (!kvGet('setup.again', false)) throw new Error('Set the app up first');
    finished();
    return { ok: true };
  }
  const zone = typeof body.timezone === 'string' ? { timezone: body.timezone } : {};
  if (body.demo === true) settings.update({ demo: true, ...zone });
  else saveUnits(body, zone);
  finished(); kvSet('setup.keep', true);
  units.logEvent(null, 'system', body.demo === true ? 'Set up with demo units' : 'Set up');
  await units.reload();
  return { ok: true };
}

const RATES = ['currency', 'tariff', 'flatRate', 'peakRate', 'offPeakRate', 'offPeakStart', 'offPeakEnd'];
/* all of it or nothing: a mistake halfway leaves the database as it was */
const saveUnits = db.transaction((body, zone) => {
  const list = body.units;
  if (!Array.isArray(list) || !list.length) throw new Error('Add at least one air conditioner');
  if (list.length > 40) throw new Error('That’s as many air conditioners as the app can hold');
  for (const u of list) {
    if (!u || typeof u.name !== 'string' || !u.name.trim()) throw new Error('Give every air conditioner a name');
    if (!LINK[u.provider]) throw new Error(`Choose how ${u.name.trim()} is connected`);
    if (u.provider !== 'aircloud' && !String(u.link || '').trim()) throw new Error(`Choose which device ${u.name.trim()} is`);   // airCloud hands out its units in order
  }
  const before = units.slots(), kept = list.map((u) => u.slot).filter((s) => before.includes(s));
  if (new Set(kept).size !== kept.length) throw new Error('An air conditioner is in the list twice');
  before.filter((s) => !kept.includes(s)).forEach(units.erase);
  const links = {}, slotOf = new Map([['all', 'all']]);
  for (const u of list) {
    const slot = kept.includes(u.slot) ? u.slot : units.create(u.name);
    units.setName(slot, u.name);
    links[slot] = { backend: u.provider, [LINK[u.provider]]: String(u.link || '').trim() };
    for (const k of ['roomTemp', 'roomHumidity']) if (typeof u[k] === 'string') links[slot][k] = u[k];
    if (u.key) slotOf.set(String(u.key), slot);
  }
  const { aircloud, ha, mqtt, esphome, weather } = body, patch = { demo: false, backend: list[0].provider, units: links, ...zone };
  for (const [k, v] of Object.entries({ aircloud, ha, mqtt, esphome, weather })) if (v) patch[k] = v;
  if (body.rates && typeof body.rates === 'object') for (const k of RATES) if (body.rates[k] !== undefined) patch[k] = body.rates[k];
  const s = settings.update(patch);
  for (const p of new Set(list.map((u) => u.provider))) { const wrong = settings.missing(p, s); if (wrong) throw new Error(wrong); }
  if (body.schedules !== undefined) {
    if (!Array.isArray(body.schedules) || body.schedules.length > 50) throw new Error('Those schedules can’t be read');
    scheduler.add(body.schedules.map((x) => ({ ...x, unit: slotOf.get(String((x || {}).unit)) })), true);
  }
});

/* 'setup': show the setup page again, with everything kept. 'everything': as if newly installed. */
async function reset({ what, confirm } = {}) {
  if (what === 'setup') { kvSet('setup.done', false); kvSet('setup.again', true); kvSet('setup.keep', true); return { ok: true }; }
  if (what !== 'everything') throw new Error('Pick what to reset');
  if (confirm !== 'ERASE') throw new Error('Type ERASE to confirm');
  units.slots().forEach(units.erase);
  wipe();
  await units.reload();
  return { ok: true };
}

module.exports = { needed, state, redirect, complete, reset };
