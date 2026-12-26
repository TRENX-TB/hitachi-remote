'use strict';
/* Backup, reset, time zone and the check for updates: they work, and a hostile file, website or answer gets nowhere. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { start } = require('./helpers');

const SECRET = 'S3cret-token-value', MAIL = 'someone@example.com';
const HOUR = 1700002800;   // a whole hour
const SETUP = { demo: false, timezone: 'Europe/London', ha: { url: 'http://127.0.0.1:1', token: SECRET }, aircloud: { email: MAIL, password: SECRET }, units: [{ name: 'Study', provider: 'homeassistant', link: 'climate.study' }, { name: 'Loft', provider: 'homeassistant', link: 'climate.loft' }] };
/* an app that is set up and has some history */
async function lived(t) {
  const app = await start({}, { setup: false }); t.after(() => app.stop());
  assert.equal((await app.post('/api/setup', SETUP)).status, 200);
  const db = new Database(path.join(app.dir, 'data.db'));
  for (let i = 0; i < 50; i++) { db.prepare('INSERT INTO energy VALUES (?, ?, ?, ?)').run('unit1', HOUR + i * 3600, 0.5, 0.12); db.prepare('INSERT INTO climate VALUES (?, ?, 40, 2, 19.5, 20.5, 100, 2, 49, 51, NULL, 0)').run('unit2', HOUR + i * 3600); }
  db.close();
  await app.post('/api/schedules', { unit: 'unit2', time: '07:00', days: [1, 2], action: { power: true, mode: 'heat', target: 21 } });
  await app.put('/api/settings', { currency: '€', flatRate: 0.3 });
  return app;
}
const amounts = async (app) => { const d = (await app.get('/api/data')).json; return [d.energyHours, d.climateRows]; };

test('a backup brings everything back in a new install, and holds no secrets', async (t) => {
  const app = await lived(t), r = await app.get('/api/backup');
  assert.equal(r.status, 200); assert.match(r.headers['content-disposition'], /^attachment; filename="hitachi-remote-backup-[\d-]+\.json"$/);
  for (const s of [SECRET, MAIL, '127.0.0.1', 'climate.study', 'password', 'token']) assert.ok(!r.text.includes(s), s);

  const other = await start({}, { setup: false }); t.after(() => other.stop());
  const back = await other.post('/api/backup', r.json);
  assert.equal(back.status, 200, back.text);
  assert.deepEqual([back.json.units, back.json.energy, back.json.climate, back.json.schedules], [2, 50, 50, 1]);
  assert.deepEqual(back.json.setup.units.map((u) => u.name), ['Study', 'Loft']);
  assert.equal((await other.get('/')).status, 302);   // still to be connected
  await other.post('/api/setup', { ...SETUP, units: back.json.setup.units.map((u) => ({ ...u, provider: 'homeassistant', link: 'climate.x' + u.slot })) });
  assert.deepEqual(await amounts(other), [50, 50]);
  const s = (await other.get('/api/settings')).json;
  assert.deepEqual([s.currency, s.flatRate, s.timezone], ['€', 0.3, 'Europe/London']);
  const sch = (await other.get('/api/schedules')).json;
  assert.deepEqual(sch.map((x) => [x.unit, x.time]), [['unit2', '07:00']]);

  // the same file again adds nothing, and what is here already wins
  const twice = await other.post('/api/backup', { ...r.json, preferences: { currency: '$' }, energy: { unit1: r.json.energy.unit1.map(([h]) => [h, 9, 9]) } });
  assert.deepEqual([twice.json.units, twice.json.energy, twice.json.climate, twice.json.schedules], [0, 0, 0, 0]);
  assert.equal((await other.get('/api/settings')).json.currency, '€');
});

test('a damaged or hostile backup changes nothing', async (t) => {
  const app = await lived(t), good = (await app.get('/api/backup')).json, before = (await app.get('/api/backup')).json;
  const u = (x) => ({ ...good, units: [{ slot: 'unit1', name: 'New', ...x }, ...good.units.slice(1)] }), e = (row) => ({ ...good, energy: { unit1: [[HOUR + 9e6, 1, 1], row] } }), c = (row) => ({ ...good, climate: { unit1: [row] } });
  const files = {
    nothing: {}, text: '"x"', list: [], 'another format': { ...good, format: 'x' }, 'a newer format': { ...good, version: 2 }, 'no units': { ...good, units: [] }, 'too many units': { ...good, units: Array(41).fill(good.units[0]) },
    'a slot with SQL': u({ slot: "unit1'; DROP TABLE units;--" }), 'the same slot twice': u({ slot: 'unit2' }), 'no name': u({ name: ' ' }), 'a name that is an object': u({ name: { a: 1 } }),
    'text for energy': e([HOUR, '1', 1]), 'negative energy': e([HOUR, -1, 0]), 'too much energy': e([HOUR, 1e9, 0]), 'no number': e([HOUR, null, 0]), 'the future': e([4e9 - (4e9 % 300), 1, 1]), 'a long row': e([HOUR, 1, 1, 1]), 'an odd time': e([HOUR + 7, 1, 1]), 'an object for a row': e({ 0: HOUR, length: 3 }),
    'a wild temperature': c([HOUR, 40, 2, 19, 999, null, 0, null, null, null, 0]), 'a sum that can’t be': c([HOUR, 1e9, 2, 19, 20, null, 0, null, null, null, 0]), 'history that is text': { ...good, energy: { unit1: 'x' } },
  };
  for (const [what, body] of Object.entries(files)) { const r = await app.post('/api/backup', body); assert.equal(r.status, 400, `${what}: ${r.text}`); assert.ok(r.json.error, what); }
  const proto = await app.post('/api/backup', `{"format":"hitachi-remote-backup","version":1,"units":[{"slot":"unit1","name":"Study"}],"__proto__":{"x":1},"energy":{"__proto__":{"unit1":[["x"]]}},"schedules":[{"unit":"constructor"},{"unit":"unit1","time":"99:99"},null]}`);
  assert.equal(proto.status, 200, proto.text); assert.equal(proto.json.schedules, 0);
  const after = (await app.get('/api/backup')).json;
  assert.deepEqual({ ...after, created: 0 }, { ...before, created: 0 });
  assert.equal((await app.post('/api/settings/x', 'x'.repeat(300e3))).status, 413);               // only a backup may be big
  assert.equal((await app.post('/api/backup', JSON.stringify({ x: 'x'.repeat(33 * 1024 * 1024) }))).status, 413);
});

test('another website can’t import, export into itself, or reset', async (t) => {
  const app = await lived(t), evil = { headers: { Origin: 'http://evil.example' } };
  for (const [url, body] of [['/api/backup', {}], ['/api/reset', { what: 'everything', confirm: 'ERASE' }], ['/api/setup', { demo: true }], ['/api/update/check', {}]]) assert.equal((await app.post(url, body, evil)).status, 403, url);
  const r = await app.get('/api/backup', evil); assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.equal((await app.get('/api/backup', { headers: { Host: 'evil.example' } })).status, 403);
  assert.deepEqual(await amounts(app), [50, 50]);
  const locked = await start({ APP_PASSWORD: 'x' }); t.after(() => locked.stop());
  assert.equal((await locked.get('/api/backup')).status, 401); assert.equal((await locked.post('/api/reset', { what: 'everything', confirm: 'ERASE' })).status, 401);
});

test('the demo’s made-up history is never exported, and nothing is imported into it', async (t) => {
  const app = await start(); t.after(() => app.stop());
  assert.equal((await app.get('/api/backup')).status, 400);
  assert.equal((await app.post('/api/backup', { format: 'hitachi-remote-backup', version: 1, units: [{ slot: 'unit1', name: 'A' }] })).status, 400);
});

test('setup can be started again, left, or finished with everything kept', async (t) => {
  const app = await lived(t);
  assert.equal((await app.post('/api/setup', { cancel: true })).status, 409);
  await app.post('/api/reset', { what: 'setup' });
  assert.equal((await app.get('/')).status, 302);
  const { setup } = (await app.get('/api/bootstrap')).json;
  assert.equal(setup.again, true); assert.deepEqual(setup.units.map((u) => [u.name, u.provider, u.link]), [['Study', 'homeassistant', 'climate.study'], ['Loft', 'homeassistant', 'climate.loft']]);
  await app.post('/api/setup', { cancel: true }); assert.equal((await app.get('/')).status, 200);
  await app.post('/api/reset', { what: 'setup' });
  assert.equal((await app.post('/api/setup', { demo: false, ha: { url: 'http://127.0.0.1:1', token: '' }, units: setup.units })).status, 200);   // the saved token is kept
  assert.deepEqual(await amounts(app), [50, 50]); assert.equal((await app.get('/api/schedules')).json.length, 1);
});

test('erasing needs the word, and leaves nothing behind in the file', async (t) => {
  const app = await lived(t);
  for (const bad of [{}, { what: 'everything' }, { what: 'everything', confirm: 'yes' }, { what: 'x', confirm: 'ERASE' }]) assert.equal((await app.post('/api/reset', bad)).status, 400);
  assert.deepEqual(await amounts(app), [50, 50]);
  assert.equal((await app.post('/api/reset', { what: 'everything', confirm: 'ERASE' })).status, 200);
  const { setup, settings, schedules, units } = (await app.get('/api/bootstrap')).json;
  assert.deepEqual([setup.needed, setup.units, settings.connection, settings.ha.tokenSet, settings.timezone, schedules.length, units.length], [true, [], '', false, '', 0, 2]);
  assert.deepEqual(await amounts(app), [0, 0]);
  for (const f of fs.readdirSync(app.dir)) { const raw = fs.readFileSync(path.join(app.dir, f)); for (const s of [SECRET, MAIL, 'climate.study', 'Study']) assert.ok(!raw.includes(s), `${s} in ${f}`); }
});

test('the time zone can be chosen, and schedules follow it at once', async (t) => {
  const app = await lived(t);
  const next = async () => { const d = new Date((await app.get('/api/schedules')).json[0].nextRun); return d.getUTCHours(); };
  await app.put('/api/settings', { timezone: 'Asia/Tokyo' });
  assert.equal(await next(), 22);   // 07:00 in Tokyo
  assert.equal((await app.get('/api/bootstrap')).json.server.tz, 'Asia/Tokyo');
  await app.put('/api/settings', { timezone: 'America/Phoenix' }); assert.equal(await next(), 14);
  for (const bad of ['Mars/Base', '../../etc/passwd', '+05:00', ':/etc/localtime', 5, null, 'x'.repeat(100)]) assert.equal((await app.put('/api/settings', { timezone: bad })).status, 400, String(bad));
  await app.stop();
  const again = await start({ CONFIG_DIR: app.dir }, { setup: false }); t.after(() => again.stop());
  assert.equal((await again.get('/api/bootstrap')).json.server.tz, 'America/Phoenix');
});

test('the check for updates trusts nothing it is told', async (t) => {
  let answer; const asked = [];
  const github = http.createServer((q, r) => { asked.push(q); answer(q, r); }).listen(0, '127.0.0.1'); t.after(() => github.close());
  await new Promise((r) => github.once('listening', r));
  const check = async (fn) => { answer = fn; const app = await start({ UPDATE_URL: `http://127.0.0.1:${github.address().port}` }); try { return (await app.post('/api/update/check')).json; } finally { await app.stop(); } };
  const say = (v, log = '') => (q, r) => r.end(q.url === '/package.json' ? JSON.stringify({ version: v }) : log);
  const now = require('../package.json').version;

  let u = await check(say('99.0.0', `# Changelog\n\n## 99.0.0\n\n- **Big** <img src=x onerror=alert(1)>\n\n## ${now}\n\n- old`));
  assert.equal(u.newer, true); assert.equal(u.latest, '99.0.0'); assert.match(u.notes, /^99\.0\.0\n\n- Big <img/); assert.ok(!u.notes.includes('old'));
  assert.ok(asked.every((q) => !q.headers.cookie && !q.headers.authorization && !q.headers.referer && q.headers['user-agent'] === 'hitachi-remote'));
  for (const same of [now, '0.0.1']) { u = await check(say(same)); assert.equal(u.newer, false); assert.equal(u.error, null); }
  for (const wrong of ['<script>', '1.2', '1.2.3-x', '999999.1.1', { a: 1 }]) { u = await check(say(wrong)); assert.equal(u.newer, false); assert.equal(u.latest, null); assert.ok(u.error); }
  u = await check((q, r) => { r.writeHead(302, { Location: 'http://127.0.0.1:1/x' }); r.end(); }); assert.ok(u.error && !u.newer);   // no redirects
  u = await check((q, r) => r.end('x'.repeat(1e6))); assert.ok(u.error && !u.newer);
  u = await check((q, r) => { r.statusCode = 404; r.end(); }); assert.match(u.error, /404/);
});
