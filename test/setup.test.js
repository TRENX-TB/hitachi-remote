'use strict';
/* The first start: the setup page, several providers at once, the demo switch, the ports, and installs from before all this. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { start } = require('./helpers');

const backends = async (app) => (await app.get('/api/units')).json.map((u) => `${u.name}: ${u.backend}`);
const answers = (port) => new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: '/api/health' }, (r) => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false)));
const MIX = {
  demo: false, ha: { url: 'http://127.0.0.1:1', token: 'very-secret' },
  units: [{ name: 'Study', provider: 'esphome', link: '127.0.0.1:1' }, { name: 'Loft', provider: 'homeassistant', link: 'climate.loft' }],
};

test('a new install leads to the setup page, once', async (t) => {
  const app = await start({}, { setup: false }); t.after(() => app.stop());
  let r = await app.get('/');
  assert.equal(r.status, 302); assert.equal(r.headers.location, '/setup');
  assert.equal((await app.get('/setup')).status, 200);
  assert.deepEqual((await app.get('/api/bootstrap')).json.setup, { needed: true, again: false, demo: false, units: [] });

  // a mistake changes nothing
  for (const bad of [{}, { units: [] }, { units: [{ name: ' ', provider: 'mqtt', link: 'a/b' }] }, { units: [{ name: 'A', provider: 'x' }] }, { units: [{ name: 'A', provider: 'esphome' }] }, { ...MIX, ha: { url: 'http://127.0.0.1:1' } }]) {
    r = await app.post('/api/setup', bad);
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.ok(r.json.error);
  }
  assert.equal((await app.get('/')).status, 302);
  assert.equal((await app.get('/api/units')).json.length, 2);

  assert.equal((await app.post('/api/setup', MIX)).status, 200);
  assert.equal((await app.get('/')).status, 200);
  r = await app.get('/setup'); assert.equal(r.status, 302); assert.equal(r.headers.location, '/');
  assert.equal((await app.post('/api/setup', MIX)).status, 409);
  assert.deepEqual(await backends(app), ['Study: esphome', 'Loft: homeassistant']);
  assert.ok(!(await app.get('/api/bootstrap')).text.includes('very-secret'));
});

test('the demo is a switch, and keeps the real connections and history', async (t) => {
  const app = await start({}, { setup: false }); t.after(() => app.stop());
  await app.post('/api/setup', MIX);
  let s = (await app.put('/api/settings', { demo: true })).json;
  assert.equal(s.demo, true); assert.equal(s.backend, 'mock'); assert.equal(s.connection, 'esphome');
  assert.deepEqual(await backends(app), ['Study: mock', 'Loft: mock']);
  assert.ok((await app.get('/api/data')).json.energyHours > 1000);
  s = (await app.put('/api/settings', { demo: false })).json;
  assert.equal(s.ha.tokenSet, true);
  assert.deepEqual(await backends(app), ['Study: esphome', 'Loft: homeassistant']);
  assert.equal((await app.get('/api/data')).json.energyHours, 0);
  assert.equal((await app.put('/api/settings', { demo: 'yes' })).status, 400);
});

test('units that end up on the same provider share it again', async (t) => {
  const app = await start({}, { setup: false }); t.after(() => app.stop());
  await app.post('/api/setup', MIX);
  const s = (await app.put('/api/settings', { units: { unit1: { backend: 'homeassistant', climate: 'climate.study' } } })).json;
  assert.equal(s.connection, 'homeassistant');
  assert.ok(!s.units.unit1.backend && !s.units.unit2.backend);
  assert.equal((await app.put('/api/settings', { units: { unit1: { backend: 'x' } } })).status, 400);
});

/* the database as 1.5 left it */
function oldInstall(settings, demo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hitachi-remote-old-')), db = new Database(path.join(dir, 'data.db'));
  db.exec(`CREATE TABLE units (slot TEXT PRIMARY KEY, name TEXT NOT NULL, temp_step REAL NOT NULL DEFAULT 0.5, facing TEXT NOT NULL DEFAULT 'right', pos INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE energy (unit TEXT NOT NULL, hour INTEGER NOT NULL, kwh REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, PRIMARY KEY (unit, hour));
    INSERT INTO units (slot, name, pos) VALUES ('unit1', 'Kitchen', 1), ('unit2', 'Attic', 2);
    INSERT INTO energy VALUES ('unit1', 1700000000, 1.5, 0.3);
    INSERT INTO kv VALUES ('units.seeded', 'true'), ('energy.demo', '${!!demo}');`);
  db.prepare("INSERT INTO kv VALUES ('settings', ?)").run(JSON.stringify(settings));
  db.close();
  return dir;
}
test('an install from before this, with a connection, goes on as it was', async (t) => {
  const app = await start({ CONFIG_DIR: oldInstall({ backend: 'esphome', units: { unit1: { ip: '127.0.0.1:1' } } }) }, { setup: false }); t.after(() => app.stop());
  assert.equal((await app.get('/')).status, 200);
  assert.deepEqual(await backends(app), ['Kitchen: esphome', 'Attic: esphome']);
  assert.equal((await app.get('/api/data')).json.energyHours, 1);
  // its history is not mixed with the demo's, or lost when the demo is over
  await app.put('/api/settings', { demo: true });
  assert.equal((await app.get('/api/data')).json.energyHours, 1);
  await app.put('/api/settings', { demo: false });
  assert.equal((await app.get('/api/data')).json.energyHours, 1);
});
test('an install that only ever showed the demo keeps its units when it is set up', async (t) => {
  const app = await start({ CONFIG_DIR: oldInstall({}, true) }, { setup: false }); t.after(() => app.stop());
  const { setup } = (await app.get('/api/bootstrap')).json;
  assert.equal(setup.needed, true); assert.equal(setup.demo, true);
  assert.deepEqual(setup.units.map((u) => u.name), ['Kitchen', 'Attic']);
  await app.post('/api/setup', { demo: false, units: [{ ...setup.units[1], name: 'Top Floor', provider: 'esphome', link: '127.0.0.1:1' }] });
  const { json } = await app.get('/api/units');
  assert.deepEqual(json.map((u) => [u.slot, u.name, u.facing]), [['unit2', 'Top Floor', 'right']]);
});
test('MOCK_MODE from an old container starts the demo, until the switch is used', async (t) => {
  const app = await start({ MOCK_MODE: 'true', CONFIG_DIR: oldInstall({ backend: 'esphome', units: { unit1: { ip: '127.0.0.1:1' } } }) }, { setup: false }); t.after(() => app.stop());
  assert.equal((await app.get('/api/settings')).json.demo, true);
  assert.equal((await app.put('/api/settings', { demo: false })).json.demo, false);
});

test('Unraid’s "Web UI Port" works on a network of its own', async (t) => {
  const extra = await new Promise((resolve) => { const s = http.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  const app = await start({ TCP_PORT_24726: String(extra) }); t.after(() => app.stop());
  assert.ok(await answers(app.port)); assert.ok(await answers(extra));
});
