'use strict';
/* Connecting, online or offline: a unit isn't called offline while the app is still trying, and not called online once it can't be reached. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Reach, FIRST, DROP } = require('../server/reach');
const { start } = require('./helpers');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ON = { online: true, raw: {} }, OFF = { online: false, raw: {} };

test('the first connection: connecting, then online, or offline when it takes too long', () => {
  const r = new Reach(), trying = { up: false, state: undefined, reports: true, ready: true };
  assert.equal(r.of('a', trying, 0), 'connecting');
  assert.equal(r.of('a', trying, FIRST - 1), 'connecting');
  assert.equal(r.of('a', trying, FIRST), 'offline');
  assert.equal(r.of('a', trying, FIRST * 10), 'offline');            // later tries don't flicker
  assert.equal(r.of('a', { ...trying, up: true, state: ON }, FIRST * 11), 'online');
  r.restart(); assert.equal(r.of('a', trying, FIRST * 12), 'connecting');
});
test('a short hiccup is not shown, a long one is', () => {
  const r = new Reach(), x = { up: true, state: ON, reports: true, ready: true };
  assert.equal(r.of('a', x, 0), 'online');
  assert.equal(r.of('a', { ...x, up: false }, 1000), 'online');
  assert.equal(r.of('a', { ...x, up: false }, 1000 + DROP - 1), 'online');
  assert.equal(r.of('a', { ...x, up: false }, 1000 + DROP), 'offline');
  assert.equal(r.of('a', x, 2000 + DROP), 'online');
  assert.equal(r.of('a', { ...x, up: false }, 3000 + DROP), 'online');   // counted afresh
});
test('a service that says the unit is off is believed at once; a silent bridge gets some time', () => {
  const r = new Reach();
  assert.equal(r.of('a', { up: true, state: OFF, reports: true, ready: true }, 0), 'offline');
  assert.equal(r.of('b', { up: true, state: OFF, reports: false, ready: true }, 0), 'connecting');
  assert.equal(r.of('b', { up: true, state: OFF, reports: false, ready: true }, FIRST), 'offline');
  assert.equal(r.of('c', { up: true, state: { online: false, raw: { note: 'not found yet' } }, reports: true, ready: true }, 0), 'connecting');
  assert.equal(r.of('d', { up: false, state: undefined, reports: true, ready: false }, 0), 'offline');   // nothing to connect to
});

test('in the app: connecting until Home Assistant answers, then what it says', async (t) => {
  let ready = false;
  const ha = http.createServer((q, r) => {
    if (!ready) return;   // no answer yet
    const id = q.url.split('/').pop();
    r.setHeader('Content-Type', 'application/json');
    r.end(JSON.stringify({ entity_id: id, state: id === 'climate.off' ? 'unavailable' : 'heat', attributes: { temperature: 21, hvac_modes: ['off', 'heat'] } }));
  }).listen(0, '127.0.0.1');
  t.after(() => { ha.closeAllConnections(); ha.close(); });
  await new Promise((r) => ha.once('listening', r));
  const app = await start({}, { setup: false }); t.after(() => app.stop());
  await app.post('/api/setup', { demo: false, ha: { url: `http://127.0.0.1:${ha.address().port}`, token: 't' }, units: [{ name: 'A', provider: 'homeassistant', link: 'climate.on' }, { name: 'B', provider: 'homeassistant', link: 'climate.off' }] });
  const now = async () => (await app.get('/api/units')).json.map((u) => (u.online ? 'online' : u.connecting ? 'connecting' : 'offline'));
  assert.deepEqual(await now(), ['connecting', 'connecting']);
  ready = true;
  await app.put('/api/settings', { pollSeconds: 5 });   // connects again
  for (let i = 0; i < 40 && (await now()).includes('connecting'); i++) await wait(100);   // they are read one after the other
  assert.deepEqual(await now(), ['online', 'offline']);
  await app.post('/api/units', { name: 'C' });          // nothing chosen for it
  assert.equal((await now())[2], 'offline');
});
