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
  for (const code of [...[...r.text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1]), ...accents.map((a) => `setAccent('${a}')`), 'resetAppearance()', "setPerf('high')"]) assert.ok(scripts.includes(print(code)), code.slice(0, 40));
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

/* ---------- found by GitHub's code scanning ---------- */
const { trimSlashes, forbidden, fetchHa } = require('../server/address');

test('a huge, odd request can’t keep the server busy', async (t) => {
  const app = await start(); t.after(() => app.stop());   // one of its own: the tests above have used up the limit
  const n = 200e3, slashes = `http://x${'/'.repeat(n)}y`;
  for (const [how, url, body] of [
    ['post', '/api/sensors/list', { url: slashes, token: 't' }], ['put', '/api/settings', { ha: { url: slashes, token: 't' } }],
    ['put', '/api/settings', { units: { unit1: { ip: slashes } } }], ['put', '/api/settings', { aircloud: { accounts: [{ email: `!@${'!.'.repeat(n / 2)}@`, password: 'x' }] } }],
    ['post', '/api/connection/test', { backend: 'aircloud', aircloud: { email: 'a'.repeat(n), password: 'x' } }],
  ]) { const began = Date.now(); assert.notEqual((await app[how](url, body)).status, 429); assert.ok(Date.now() - began < 3000, `${url} took ${Date.now() - began} ms`); }   // was 27 seconds
});
test('addresses are tidied, and some are never called', async (t) => {
  const app = await start(); t.after(() => app.stop());   // one of its own: the tests above have used up the limit
  assert.deepEqual(['http://a/', ' http://a// ', '///', '', undefined].map(trimSlashes), ['http://a', 'http://a', '', '', '']);
  for (const ip of ['169.254.169.254', '::ffff:169.254.169.254', 'fe80::1', '0.0.0.0', '::', '224.0.0.1', '255.255.255.255', 'fd00:ec2::254']) assert.equal(forbidden(ip), true, ip);
  for (const ip of ['192.168.1.10', '10.0.0.1', '172.17.0.1', '127.0.0.1', '::1', 'fd00::5', '100.100.1.1', '8.8.8.8', 'homeassistant.local']) assert.equal(forbidden(ip), false, ip);
  // however it is written
  for (const url of ['http://169.254.169.254', '169.254.169.254:80', 'http://2852039166', 'http://0xA9FEA9FE', 'http://[::ffff:a9fe:a9fe]', 'http://0.0.0.0:8123']) {
    assert.equal((await app.post('/api/sensors/list', { url, token: 't' })).status, 400, url);
    assert.match((await app.put('/api/settings', { ha: { url, token: 't' } })).json.error, /can’t be used/, url);
  }
  for (const url of ['file:///etc/passwd', 'ftp://192.168.1.10', 'javascript:alert(1)', 'http://user:pw@192.168.1.10']) assert.equal((await app.post('/api/sensors/list', { url, token: 't' })).status, 400, url);
});
test('a token isn’t carried on to another address', async (t) => {
  const seen = [];
  const other = http.createServer((q, r) => { seen.push(q.headers.authorization); r.end('[]'); }).listen(0, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const first = http.createServer((q, r) => { r.writeHead(302, { Location: `http://127.0.0.1:${other.address().port}/` }); r.end(); }).listen(0, '127.0.0.1');
  await new Promise((r) => first.once('listening', r));
  t.after(() => { other.close(); first.close(); });
  await assert.rejects(fetchHa(`http://127.0.0.1:${first.address().port}`, '/api/states', { token: 'secret' }), /another one/);
  assert.equal(seen.length, 0);
});
test('email addresses are shortened in the log', () => {
  const lines = [], real = console.log; console.log = (...a) => lines.push(a.join(' '));
  try { const log = require('../server/log')('test'); log.info('someone.else@example.com: no'); log.info('a@b.co and cc@dd.example, not @this or x@y'); log.info('a'.repeat(1e6)); } finally { console.log = real; }
  assert.match(lines[0], /s\*\*\*@example\.com: no$/); assert.match(lines[1], /a\*\*\*@b\.co and c\*\*\*@dd\.example, not @this or x@y$/); assert.ok(!lines[0].includes('someone'));
});
test('every address has a limit, the ones that work hard a lower one', async (t) => {
  const limitOf = async (url, method = 'get', body) => { const one = await start(); try { for (let i = 1; i <= 620; i++) if ((await one[method](url, body)).status === 429) return i; return Infinity; } finally { await one.stop(); } };
  assert.ok(await limitOf('/') <= 601); assert.ok(await limitOf('/nothing-here') <= 601); assert.ok(await limitOf('/api/units') <= 601);
  for (const [url, method, body] of [['/api/energy/export.csv'], ['/API/climate/export.csv/'], ['/api/data/clear', 'post', {}], ['/api/reset', 'post', {}], ['/api/backup']]) assert.ok(await limitOf(url, method, body) <= 61, url);
  // guessing the password is stopped too, and so is asking without one
  const locked = await start({ APP_PASSWORD: 'right' }); t.after(() => locked.stop());
  const guess = async (i) => (await locked.get('/api/units', { headers: { Authorization: `Basic ${Buffer.from(`admin:${i}`).toString('base64')}` } })).status;
  const got = []; for (let i = 0; i < 12; i++) got.push(await guess(i));
  assert.deepEqual([got[0], got[11]], [401, 429]);
});
