'use strict';
/* The app keeps its secrets and its controls to itself. Each of these was a real way in before 1.5.0. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { start } = require('./helpers');

const TOKEN = 'saved-token', PASSWORD = 'saved-password';
let app, stranger, heard = [];
before(async () => {
  stranger = http.createServer((req, res) => { heard.push(req.headers.authorization || ''); res.setHeader('Content-Type', 'application/json'); res.end('[]'); });
  await new Promise((r) => stranger.listen(0, '127.0.0.1', r));
  app = await start({ HA_URL: 'http://192.0.2.10:8123', HA_TOKEN: TOKEN, MQTT_URL: 'mqtt://192.0.2.10', MQTT_PASSWORD: PASSWORD, AIRCLOUD_EMAIL: 'someone@example.com', AIRCLOUD_PASSWORD: PASSWORD, ALLOWED_HOSTS: 'ac.example.com' });
});
after(async () => { stranger.close(); await app.stop(); });

test('saved passwords and tokens never reach the browser', async () => {
  for (const url of ['/api/bootstrap', '/api/settings', '/api/sensors', '/api/data', '/api/units/unit1/raw']) {
    const { text } = await app.get(url);
    assert.ok(!text.includes(TOKEN) && !text.includes(PASSWORD), url);
  }
  assert.equal((await app.get('/api/settings')).json.ha.tokenSet, true);
});

test('a saved token or password is not sent to a new address', async () => {
  const url = `http://127.0.0.1:${stranger.address().port}`;
  const tries = [
    app.post('/api/connection/test', { backend: 'homeassistant', ha: { url } }),
    app.post('/api/sensors/list', { url }),
    app.put('/api/settings', { ha: { url } }),
    app.put('/api/settings', { mqtt: { url: 'mqtt://127.0.0.1' } }),
    app.post('/api/connection/test', { backend: 'mqtt', mqtt: { url: 'mqtt://127.0.0.1' } }),
  ];
  for (const r of await Promise.all(tries)) { assert.equal(r.status, 400); assert.match(r.json.error, /^Enter the (token|password) again/); }
  assert.deepEqual(heard, []);
  assert.equal((await app.post('/api/sensors/list', { url, token: 'typed-now' })).status, 200);   // typing it again works
  assert.deepEqual(heard, ['Bearer typed-now']);
});

test('another website can’t change anything', async () => {
  for (const headers of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await app.post('/api/all-off', '', { headers })).status, 403, JSON.stringify(headers));
  }
  const own = { Host: `192.168.1.5:${app.port}`, Origin: `http://192.168.1.5:${app.port}` };
  assert.equal((await app.post('/api/all-off', {}, { headers: own })).status, 200);
  assert.equal((await app.post('/api/all-off')).status, 200);   // a script sends no Origin
  assert.equal((await app.get('/api/units', { headers: { Origin: 'https://evil.example' } })).headers['access-control-allow-origin'], undefined);
});

test('a website can’t point its own name at the app', async () => {
  const at = async (Host) => (await app.get('/api/bootstrap', { headers: { Host } })).status;
  for (const h of ['evil.example', 'evil.example:3000', '192.168.1.5.evil.example', 'local.evil.example']) assert.equal(await at(h), 403, h);
  for (const h of ['192.168.1.5:3000', '[fd00::5]:3000', 'localhost', 'tower:3000', 'tower.local', 'ac.home.arpa', 'nas.lan:80', 'ac.example.com']) assert.equal(await at(h), 200, h);
});

test('only home networks are scanned', async () => {
  for (const subnet of ['8.8.8', '203.0.113', '172.15.0', '100.63.0', '192.169.1', '0300.0250.01']) assert.equal((await app.get(`/api/esphome/scan?subnet=${subnet}`)).status, 400, subnet);
});

test('the page only runs its own code', async () => {
  const r = await app.get('/');
  const policy = r.headers['content-security-policy'], scripts = /script-src ([^;]+)/.exec(policy)[1];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors 'self'/);
  assert.ok(!/unsafe-inline|unsafe-eval|https?:|\*/.test(scripts), scripts.slice(0, 80));
  const print = (s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;
  const accents = [...new Set([...r.text.matchAll(/html\[data-accent="?(\w+)/g)].map((m) => m[1]))];
  assert.equal(accents.length, 10);
  for (const code of [...[...r.text.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]), ...accents.map((a) => `setAccent('${a}')`), 'resetAppearance()', "setPerf('high')"]) assert.ok(scripts.includes(print(code)), code.slice(0, 40));
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['x-powered-by'], undefined);
});

test('what goes wrong inside stays inside', async () => {
  const broken = await app.put('/api/settings', '{bad json');
  assert.deepEqual([broken.status, broken.json], [400, { error: 'That request can’t be read' }]);
  assert.equal((await app.put('/api/settings', JSON.stringify({ x: 'y'.repeat(300 * 1024) }))).status, 413);
  assert.equal((await app.get('/api/units/%zz/raw')).status, 400);
  for (const junk of [{ units: { __proto__: 1, constructor: {} } }, { units: { unit1: 'x' } }, { units: { unit1: { ip: {} } } }]) await app.put('/api/settings', junk);
  assert.equal((await app.get('/api/bootstrap')).status, 200);
});

test('a name can’t become a formula in a spreadsheet', async () => {
  await app.patch('/api/units/unit1', { name: '=HYPERLINK("http://evil.example")' });
  for (const kind of ['energy', 'climate']) assert.match((await app.get(`/api/${kind}/export.csv?unit=unit1`)).text, /,"'=HYPERLINK\(""http/, kind);
});

test('other users of the machine can’t read the database', { skip: process.platform === 'win32' }, () => {
  assert.equal(fs.statSync(path.join(app.dir, 'data.db')).mode & 0o007, 0);
});

test('the log hides email addresses', (t) => {
  const said = t.mock.method(console, 'warn', () => {});
  require('../server/log')('x').warn('someone.else@mail.example.com: sign-in failed for someone.else@mail.example.com');
  assert.match(said.mock.calls[0].arguments[1], /^s\*\*\*@mail\.example\.com: sign-in failed for s\*\*\*@mail\.example\.com$/);
});

test('with a password set, everything but the icons and the health check needs it', async () => {
  const locked = await start({ APP_PASSWORD: 'correct horse', APP_USERNAME: 'me' });
  try {
    const as = (s) => ({ headers: { Authorization: `Basic ${Buffer.from(s).toString('base64')}` } });
    for (const url of ['/', '/api/bootstrap', '/api/stream', '/api/energy/export.csv', '/unit-sprite.webp', '/anything']) {
      const r = await locked.get(url);
      assert.equal(r.status, 401, url);
      assert.match(r.headers['www-authenticate'], /^Basic /);
    }
    for (const url of ['/api/health', '/icon-192.png', '/apple-touch-icon.png', '/manifest.webmanifest']) assert.equal((await locked.get(url)).status, 200, url);
    assert.equal((await locked.get('/api/bootstrap', as('me:correct horse'))).status, 200);
    assert.equal((await locked.post('/api/all-off', '', { headers: { ...as('me:correct horse').headers, Origin: 'https://evil.example' } })).status, 403);
    for (let i = 0; i < 10; i++) assert.equal((await locked.get('/api/bootstrap', as(`me:guess ${i}`))).status, 401);
    assert.equal((await locked.get('/api/bootstrap', as('me:correct horse'))).status, 429);   // locked out for a while, even with the right one
  } finally { await locked.stop(); }
});

test('there is a limit to how often anyone can ask', async () => {
  const codes = (await Promise.all(Array.from({ length: 700 }, () => app.get('/api/units')))).map((r) => r.status);
  assert.ok(codes.includes(429));
  assert.equal((await app.get('/api/health')).status, 200);
});
