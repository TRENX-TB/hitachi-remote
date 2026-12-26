'use strict';
/* The app does its job: units, commands, schedules, timers, history, settings that survive a restart. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start } = require('./helpers');

let app;
before(async () => { app = await start(); });
after(() => app.stop());

test('the page and its pictures are served', async () => {
  const page = await app.get('/');
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>Hitachi Remote<\/title>/);
  assert.equal((await app.get('/', { headers: { 'If-None-Match': page.headers.etag } })).status, 304);
  for (const f of ['/manifest.webmanifest', '/icon-512.png', '/unit-sprite.webp']) assert.equal((await app.get(f)).status, 200, f);
});

test('the first request brings everything the page needs', async () => {
  const { json } = await app.get('/api/bootstrap');
  assert.equal(json.server.version, require('../package.json').version);
  assert.deepEqual(json.units.map((u) => u.slot), ['unit1', 'unit2']);
  for (const k of ['connection', 'settings', 'schedules', 'timers', 'log', 'summary']) assert.ok(k in json, k);
});

test('a unit does what it is told, and refuses nonsense', async () => {
  const r = await app.post('/api/units/unit1/command', { power: true, mode: 'cool', target: 21.4, fan: 'quiet', swing: 'both' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.power, r.json.mode, r.json.target, r.json.fan, r.json.swing], [true, 'cool', 21.5, 'quiet', 'both']);
  assert.equal((await app.post('/api/units/unit1/command', { target: 99 })).json.target, 32);   // kept within the unit's limits
  for (const bad of [{ mode: 'x' }, { fan: 'x' }, { swing: 'x' }, { target: 'x' }, {}]) assert.equal((await app.post('/api/units/unit1/command', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await app.post('/api/units/nope/command', { power: true })).status, 404);
});

test('a new unit is drawn face on, and a chosen angle is kept', async () => {
  assert.deepEqual((await app.get('/api/units')).json.map((u) => u.facing), ['front', 'front']);
  assert.equal((await app.patch('/api/units/unit2', { facing: 'left' })).json.facing, 'left');
  assert.equal((await app.get('/api/units')).json[1].facing, 'left');
});

test('units can be named, added and removed', async () => {
  assert.equal((await app.patch('/api/units/unit1', { name: 'Study' })).json.name, 'Study');
  assert.equal((await app.patch('/api/units/unit1', { name: ' ' })).status, 400);
  assert.equal((await app.post('/api/units', { name: 'Loft' })).json.slot, 'unit3');
  assert.equal((await app.get('/api/units')).json.length, 3);
  assert.equal((await app.del('/api/units/unit3')).json.length, 2);
});

test('schedules and timers', async () => {
  const made = await app.post('/api/schedules', { unit: 'unit1', time: '22:00', days: [1, 2, 3], name: 'Night', action: { power: true, mode: 'cool', target: 20 } });
  assert.equal(made.status, 200);
  assert.ok(made.json.nextRun > Date.now());
  assert.equal((await app.put(`/api/schedules/${made.json.id}`, { enabled: false })).json.nextRun, null);
  assert.equal((await app.del(`/api/schedules/${made.json.id}`)).status, 200);
  for (const bad of [{ time: '25:00' }, { days: [] }, { days: 'x' }, { unit: 'x' }]) assert.equal((await app.post('/api/schedules', { unit: 'unit1', time: '08:00', days: [1], ...bad })).status, 400, JSON.stringify(bad));
  const timers = await app.post('/api/timers', { unit: 'unit1', power: false, minutes: 30 });
  assert.equal(timers.json.length, 1);
  assert.equal((await app.del(`/api/timers/${timers.json[0].id}`)).json.length, 0);
  assert.equal((await app.post('/api/timers', { unit: 'unit1', minutes: 0 })).status, 400);
});

test('energy and temperature history, for every period and as CSV', async () => {
  for (const [view, n] of [['day', 24], ['week', 7], ['year', 12]]) {
    const e = await app.get(`/api/energy?view=${view}`);
    assert.equal(e.json.labels.length, n, view);
    assert.equal((await app.get(`/api/climate?unit=unit1&view=${view}`)).status, 200, view);
  }
  assert.match((await app.get('/api/energy/export.csv?unit=unit1')).text, /^hour_start_local,unit,unit_name,kwh,cost\n/);
  assert.match((await app.get('/api/climate/export.csv')).text, /^time_local,unit,/);
});

test('settings are checked, and survive a restart', async () => {
  for (const bad of [{ flatRate: -1 }, { tariff: 'x' }, { offPeakStart: '9' }, { backend: 'x' }, { currency: '<b>' }, { ha: 'x' }, { ha: { url: 'file:///etc/passwd' } }, { mqtt: { url: 'http://x' } }]) {
    assert.equal((await app.put('/api/settings', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await app.put('/api/settings', { currency: '€', flatRate: 0.31, ha: { url: 'homeassistant.local:8123' } })).json.ha.url, 'http://homeassistant.local:8123');
  await app.stop();
  app = await start({ CONFIG_DIR: app.dir });
  const s = (await app.get('/api/settings')).json;
  assert.deepEqual([s.currency, s.flatRate, s.ha.url], ['€', 0.31, 'http://homeassistant.local:8123']);
  assert.equal((await app.get('/api/units')).json[0].name, 'Study');
});

test('.env.example lists every setting the server reads, and the README explains them', () => {
  const root = path.join(__dirname, '..');
  const sources = ['server', 'server/adapters'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(root, d, f), 'utf8')));
  const read = new Set(sources.flatMap((s) => [...s.matchAll(/env(?:\.([A-Z][A-Z0-9_]+)|\[`UNIT\$\{n\}_([A-Z_]+)`\])/g)].map((m) => m[1] || `UNIT1_${m[2]}`)));
  // MOCK_MODE is only read for containers from before 1.6
  const listed = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const missing = [...read].filter((k) => k !== 'MOCK_MODE' && !new RegExp(`^#? ?${k}=`, 'm').test(listed));
  assert.deepEqual(missing, []);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const names = [...listed.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1].replace(/^UNIT2_/, 'UNIT1_'));
  const explained = (k) => readme.includes(`\`${k}\``) || (/^UNIT1_(HA|MQTT)_/.test(k) && readme.includes(`\`${k.replace(/^UNIT1_(HA|MQTT)/, '')}\``));
  assert.deepEqual(names.filter((k) => !explained(k)), []);
});
