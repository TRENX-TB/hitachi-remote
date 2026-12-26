'use strict';
/* First-boot setup. The app starts on /setup until it has been set up once; a note in the database ('setup.done') remembers it.
   An install that already has a connection, from an earlier version or from the container's settings, never sees it. */
const { db, kvGet, kvSet } = require('./db');
const settings = require('./settings');
const units = require('./units');

const LINK = { aircloud: 'aircloudId', esphome: 'ip', homeassistant: 'climate', mqtt: 'mqttBase' };   // what ties a unit to its provider
const PAGE = '/setup';

const needed = () => !kvGet('setup.done', false);
const finished = () => kvSet('setup.done', true);
if (needed() && settings.configured()) finished();

/* what the setup page starts from: the units of an earlier version are kept, a new install starts empty */
function state() {
  if (!needed()) return { needed: false };
  const s = settings.get();
  return {
    needed: true, demo: s.demo,
    units: kvGet('setup.fresh', false) ? [] : units.views().map((u) => ({ slot: u.slot, name: u.name, provider: s.units[u.slot].backend || s.connection, link: '' })),
  };
}

/* '/' leads to the setup page while it is needed, and the setup page leads back to '/' once it isn't */
function redirect(req, res, next) {
  if (req.method !== 'GET' || needed() === (req.path === PAGE)) return next();
  res.set('Cache-Control', 'no-store').redirect(302, needed() ? PAGE : '/');
}

/* { demo: true }  or  { demo: false, units: [{ slot?, name, provider, link }], aircloud, ha, mqtt, esphome } */
async function complete(body) {
  if (!needed()) throw Object.assign(new Error('The app is already set up. Change it under More'), { status: 409 });
  if (body.demo === true) settings.update({ demo: true });
  else saveUnits(body);
  finished();
  units.logEvent(null, 'system', body.demo === true ? 'Set up with demo units' : 'Set up');
  await units.reload();
  return { ok: true };
}

/* all of it or nothing: a mistake halfway leaves the database as it was */
const saveUnits = db.transaction((body) => {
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
  const links = {};
  for (const u of list) {
    const slot = kept.includes(u.slot) ? u.slot : units.create(u.name);
    units.setName(slot, u.name);
    links[slot] = { backend: u.provider, [LINK[u.provider]]: String(u.link || '').trim() };
  }
  const { aircloud, ha, mqtt, esphome } = body, patch = { demo: false, backend: list[0].provider, units: links };
  for (const [k, v] of Object.entries({ aircloud, ha, mqtt, esphome })) if (v) patch[k] = v;
  const s = settings.update(patch);
  for (const p of new Set(list.map((u) => u.provider))) { const wrong = settings.missing(p, s); if (wrong) throw new Error(wrong); }
});

module.exports = { state, redirect, complete };
