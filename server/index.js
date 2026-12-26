'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const dbm = require('./db');
const settings = require('./settings');
const units = require('./units');
const weather = require('./weather');
const sensors = require('./sensors');
const energy = require('./energy');
const scheduler = require('./scheduler');
const climate = require('./climate');
const setup = require('./setup');
const zone = require('./timezone');
const updates = require('./updates');
const backup = require('./backup');
const { guard } = require('./security');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const log = require('./log')('server');

const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.use(guard(html.toString()));
// requests are small, except a backup that is imported
const small = express.json({ limit: '256kb' }), large = express.json({ limit: '32mb' });
app.use((req, res, next) => (req.method === 'POST' && req.path === '/api/backup' ? large : small)(req, res, next));

// answers are small; the larger ones (history, the first-screen bundle) are gzipped, which matters over a VPN or mobile data
const sendJson = (req, res, out) => {
  const body = JSON.stringify(out);
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  if (body.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    res.set({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    return res.end(zlib.gzipSync(body, { level: 4 }));
  }
  res.end(body);
};
/* What went wrong, in words for the person using the app. A mistake in the app itself goes to the log, not to the browser. */
const BUGS = [TypeError, RangeError, ReferenceError, SyntaxError, dbm.Error];
function sendError(req, res, e) {
  if (res.headersSent) return res.end();
  if (e instanceof TypeError && e.message === 'fetch failed') return res.status(502).json({ error: 'Couldn’t reach it. Check the address, and that it’s switched on' });
  if (e.name === 'TimeoutError') return res.status(504).json({ error: 'It didn’t answer in time' });
  if (!e.status && BUGS.some((B) => e instanceof B)) { log.error(req.method, req.path, e); return res.status(500).json({ error: 'Something went wrong. The container’s log says what' }); }
  log.debug(req.method, req.path, e.message);
  res.status(e.status >= 400 && e.status < 500 ? e.status : 400).json({ error: e.message || 'Error' });
}
const wrap = (fn) => async (req, res) => {
  try { const out = await fn(req, res); if (out !== undefined && !res.headersSent) sendJson(req, res, out); }
  catch (e) { sendError(req, res, e); }
};
const slotOf = (req) => { const s = req.params.slot; if (!units.slots().includes(s)) throw Object.assign(new Error('Unknown unit'), { status: 404 }); return s; };
const started = Date.now();

/* ---------- state ---------- */
app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/bootstrap', wrap(() => ({
  units: units.views(),
  connection: units.connection(),
  settings: settings.publicView(),
  schedules: scheduler.list(),
  timers: scheduler.timers(),
  log: units.events(30),
  summary: energy.summary(),
  setup: setup.state(),
  update: updates.status(),
  server: { version: config.version, tz: zone.current(), containerTz: config.tz, now: Date.now(), started, db: dbm.file, mockLocked: false, subnet: require('./adapters/esphome').suggestSubnet() },
})));

let streams = 0;
app.get('/api/stream', (req, res) => {
  if (streams >= 100) return res.status(503).json({ error: 'Too many pages are open' });
  streams += 1;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  send('hello', { now: Date.now() });
  const on = (type, data) => send(type, data);
  units.bus.on('event', on);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { streams -= 1; clearInterval(ping); units.bus.off('event', on); });
});

/* ---------- units ---------- */
app.get('/api/units', wrap(() => units.views()));
app.get('/api/units/:slot/raw', wrap((req) => { const v = units.view(slotOf(req)); return { raw: v.raw || {}, device: v.device }; }));
app.post('/api/units/:slot/command', wrap((req) => units.command(slotOf(req), req.body || {}, 'user')));
app.post('/api/units/:slot/frostwash', wrap((req) => units.frostWash(slotOf(req))));
app.patch('/api/units/:slot', wrap((req) => {
  const slot = slotOf(req);
  const b = req.body || {};
  let v = units.view(slot);
  if (b.name !== undefined) v = units.rename(slot, b.name);
  if (b.tempStep !== undefined) v = units.setTempStep(slot, b.tempStep);
  if (b.facing !== undefined) v = units.setFacing(slot, b.facing);
  if (b.swingSpeed !== undefined) v = units.setSwingSpeed(slot, b.swingSpeed);
  return v;
}));
app.post('/api/units', wrap((req) => (Array.isArray((req.body || {}).units) ? units.addUnits(req.body.units) : units.addUnit((req.body || {}).name))));
app.delete('/api/units/:slot', wrap((req) => units.removeUnit(slotOf(req))));
app.post('/api/all-off', wrap(async () => {
  const errors = [];
  for (const s of units.slots()) { try { await units.command(s, { power: false }, 'user', 'Turned off (All Off)'); } catch (e) { errors.push(e.message); } }
  if (errors.length === units.slots().length) throw new Error(errors[0]);
  return units.views();
}));

/* ---------- schedules & timers ---------- */
app.get('/api/schedules', wrap(() => scheduler.list()));
app.post('/api/schedules', wrap((req) => scheduler.create(req.body || {})));
app.put('/api/schedules/:id', wrap((req) => scheduler.update(Number(req.params.id), req.body || {})));
app.delete('/api/schedules/:id', wrap((req) => { scheduler.remove(Number(req.params.id)); return { ok: true }; }));
app.post('/api/schedules/:id/run', wrap(async (req) => { await scheduler.runSchedule(Number(req.params.id)); return { ok: true }; }));
app.get('/api/timers', wrap(() => scheduler.timers()));
app.post('/api/timers', wrap((req) => scheduler.addTimer(req.body || {})));
app.delete('/api/timers/:id', wrap((req) => scheduler.cancelTimer(Number(req.params.id))));
app.get('/api/log', wrap((req) => units.events(Math.min(200, Number(req.query.limit) || 50))));

/* ---------- energy ---------- */
app.get('/api/energy', wrap((req) => {
  const view = ['day', 'week', 'month', 'year'].includes(req.query.view) ? req.query.view : 'day';
  return energy.series(view, req.query.date);
}));
app.get('/api/energy/summary', wrap(() => energy.summary()));
app.post('/api/energy/recalculate', wrap(() => ({ rows: energy.recalculateCosts(), summary: energy.summary() })));
app.get('/api/energy/export.csv', (req, res) => {
  const unit = units.slots().includes(req.query.unit) ? req.query.unit : null;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="usage-${unit || 'all'}-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send(energy.csv(units.names(), unit));
});

/* ---------- temperature & humidity history ---------- */
app.get('/api/climate', wrap((req) => {
  const unit = units.slots().includes(req.query.unit) ? req.query.unit : units.slots()[0];
  return climate.series(unit, req.query.view, req.query.date);
}));
app.get('/api/climate/export.csv', (req, res) => {
  const unit = units.slots().includes(req.query.unit) ? req.query.unit : null;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="climate-${unit || 'all'}-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send(climate.csv(unit, units.names()));
});
app.post('/api/data/clear', wrap((req) => {
  const what = (req.body || {}).what;
  if (!['climate', 'energy', 'all'].includes(what)) throw new Error('Pick what to clear');
  let n = 0;
  if (what === 'climate' || what === 'all') n += climate.clear();
  if (what === 'energy' || what === 'all') { n += dbm.db.prepare('DELETE FROM energy').run().changes; dbm.db.prepare("DELETE FROM kv WHERE key LIKE 'energy.meta.%' OR key = 'energy.demo'").run(); }
  if (what === 'all') dbm.db.prepare('DELETE FROM events').run();
  dbm.db.exec('VACUUM'); dbm.db.pragma('wal_checkpoint(TRUNCATE)');
  units.logEvent(null, 'system', `Cleared ${what === 'all' ? 'all history' : what === 'climate' ? 'temperature & humidity history' : 'energy history'}`);
  return { removed: n };
}));
app.get('/api/data', wrap(() => {
  let size = 0;
  for (const f of [dbm.file, dbm.file + '-wal']) { try { size += fs.statSync(f).size; } catch (e) {} }
  const e = dbm.db.prepare('SELECT COUNT(*) n, MIN(hour) first FROM energy').get();
  return { file: dbm.file, bytes: size, energyHours: e.n, energySince: e.first ? e.first * 1000 : null, events: dbm.db.prepare('SELECT COUNT(*) n FROM events').get().n, ...climate.stats() };
}));

/* ---------- first-boot setup ---------- */
app.post('/api/setup', wrap(async (req) => {
  const out = await setup.complete(req.body || {});
  follow();
  weather.refresh().catch(() => {}); sensors.refresh().catch(() => {});   // the first readings, without waiting for them
  return out;
}));
app.post('/api/reset', wrap(async (req) => { const out = await setup.reset(req.body || {}); follow(); await weather.refresh(); return out; }));
/* after a change of time zone or units: the schedules are planned again */
function follow() { zone.apply(); scheduler.rebuild(); units.bus.emit('event', 'timers', scheduler.timers()); }

/* ---------- backup ---------- */
app.get('/api/backup', wrap((req, res) => {
  const out = backup.make();
  res.set('Content-Disposition', `attachment; filename="hitachi-remote-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  return out;
}));
app.post('/api/backup', wrap(async (req) => { const out = await backup.restore(req.body); follow(); return out; }));

/* ---------- a newer version ---------- */
app.get('/api/update', wrap(() => updates.status()));
app.post('/api/update/check', wrap(() => updates.check()));

/* ---------- settings ---------- */
app.get('/api/settings', wrap(() => settings.publicView()));
/* ---------- outdoor weather ---------- */
app.get('/api/weather', wrap(() => weather.status()));
app.get('/api/weather/search', wrap((req) => weather.search(req.query.q)));
/* ---------- room sensors (from Home Assistant) ---------- */
app.get('/api/sensors', wrap(() => sensors.status()));
app.post('/api/sensors/list', wrap((req) => sensors.list((req.body || {}).url, (req.body || {}).token)));
app.post('/api/weather/refresh', wrap(async () => { await weather.refresh(); return weather.status(); }));
app.put('/api/settings', wrap(async (req) => {
  const before = settings.get();
  const after = settings.update(req.body || {});
  const connKeys = ['backend', 'aircloud', 'ha', 'mqtt', 'esphome', 'units', 'pollSeconds'];
  if (connKeys.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))) {
    if (before.demo !== after.demo) units.logEvent(null, 'system', `Demo Mode ${after.demo ? 'on' : 'off'}`);
    else units.logEvent(null, 'system', `Connection changed to ${settings.connections(after).map((c) => c.backend).join(' and ')}`);
    await units.startAdapter();
  }
  if (zone.apply()) { scheduler.rebuild(); units.logEvent(null, 'system', `Time zone changed to ${zone.current()}`); }
  if (JSON.stringify(before.weather) !== JSON.stringify(after.weather)) await weather.refresh();
  if (JSON.stringify([before.ha, before.units]) !== JSON.stringify([after.ha, after.units])) await sensors.refresh();
  units.bus.emit('event', 'settings', settings.publicView());
  return settings.publicView();
}));
app.post('/api/connection/test', wrap(async (req) => {
  const cur = settings.get();
  const b = settings.clean(req.body);
  const merge = (a, p) => { const o = { ...a }; for (const [k, v] of Object.entries(p || {})) if (v !== '' && v != null) o[k] = v; return o; };
  const s = { ...cur, backend: b.backend || cur.connection, aircloud: merge(cur.aircloud, b.aircloud), ha: merge(cur.ha, b.ha), mqtt: merge(cur.mqtt, b.mqtt) };
  if (b.aircloud && Array.isArray(b.aircloud.accounts)) s.aircloud.accounts = settings.fillAccounts(b.aircloud.accounts, cur.aircloud.accounts);
  return units.test(s);
}));

app.get('/api/esphome/scan', wrap(async (req) => {
  const esp = require('./adapters/esphome');
  const s = settings.get();
  const subnet = req.query.subnet || s.esphome.subnet || esp.suggestSubnet();
  const auth = s.esphome.username ? { Authorization: 'Basic ' + Buffer.from(`${s.esphome.username}:${s.esphome.password || ''}`).toString('base64') } : {};
  const known = Object.values(s.units).map((u) => u.ip).filter(Boolean);
  return { subnet, devices: await esp.scan(subnet, auth, known) };
}));

/* ---------- web app ---------- */
/* The app is one page. It is read once at start-up and, once the server is listening, compressed in the background
   (Brotli at its best setting, and gzip), kept in memory and sent with a validator, so a phone that already has it
   gets a 304 and nothing else. A request that arrives before the compression has finished gets the best copy ready. */
const page = (() => {
  const raw = html;
  const p = { raw, br: null, gz: null, etag: `"${crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 20)}"` };
  p.compress = () => {
    zlib.gzip(raw, { level: 9 }, (e, b) => { if (!e) p.gz = b; });
    zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (e, b) => { if (!e) p.br = b; });
  };
  return p;
})();
function sendPage(req, res) {
  const p = page, enc = String(req.headers['accept-encoding'] || '');
  res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: p.etag, Vary: 'Accept-Encoding' });
  if (req.headers['if-none-match'] === p.etag) return res.status(304).end();
  if (p.br && /\bbr\b/.test(enc)) return res.set('Content-Encoding', 'br').end(p.br);
  if (p.gz && /\bgzip\b/.test(enc)) return res.set('Content-Encoding', 'gzip').end(p.gz);
  res.end(p.raw);
}
app.get(['/', '/index.html', '/setup'], setup.redirect, sendPage);
app.use(express.static(pub, {
  index: false,
  // pictures are requested with a version (?v=…) that changes when they do, so they can be kept for good
  setHeaders: (res) => { res.set('Cache-Control', res.req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'); },
}));
app.use((req, res) => (req.path.startsWith('/api/') ? res.status(404).json({ error: 'Not found' }) : sendPage(req, res)));
app.use((e, req, res, next) => sendError(req, res, /^entity\./.test(e.type || '') ? Object.assign(new Error('That request can’t be read'), { status: e.status }) : e));

/* ---------- start ---------- */
/* Open every port the app may be looked for at. One that is taken is no problem as long as another opens. */
async function listen() {
  const old = config.oldPort && (!dbm.kvGet('setup.fresh', false) || dbm.kvGet('port.old', false)) ? [config.oldPort] : [];
  const servers = [];
  for (const port of new Set([...config.ports, ...old])) {
    try { servers.push(await new Promise((resolve, reject) => { const s = app.listen(port, (e) => (e ? reject(e) : resolve(s))); })); }
    catch (e) { log.warn(`port ${port}: ${e.code === 'EADDRINUSE' ? 'already in use' : e.message}`); }
  }
  if (!servers.length) throw new Error('No port could be opened. Set another one in PORT');
  for (const s of servers) { s.keepAliveTimeout = 75000; s.headersTimeout = 80000; }   // the phone keeps its connection open between taps: no new handshake per command
  const port = servers[0].address().port;
  const own = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => `http://${a.address}:${port}`);
  log.info(`listening on ${servers.map((s) => `:${s.address().port}`).join(' and ')}${own.length ? ` · with a network address of its own (br0, host), open ${own.join(' or ')}` : ''}`);
  setTimeout(page.compress, 500).unref();   // once start-up has settled
  return servers;
}

(async () => {
  log.info(`Hitachi Remote ${config.version} · TZ ${zone.current()} · data ${dbm.file}${config.login.password ? ' · login on' : ''}`);
  const servers = await listen();   // first of all, so the page opens whatever happens to a connection
  await units.startAdapter();
  units.startSampling();
  sensors.start(() => { units.bus.emit('event', 'sensors', sensors.status()); units.views().forEach((v) => units.bus.emit('event', 'unit', v)); });
  weather.start(() => { units.bus.emit('event', 'weather', weather.status()); units.views().forEach((v) => units.bus.emit('event', 'unit', v)); });
  scheduler.start();
  updates.start(() => units.bus.emit('event', 'update', updates.status()));
  const tidy = () => { try { const n = climate.compact(); if (n) log.info(`compacted ${n} old 5-minute readings into hourly rows`); } catch (e) { log.warn('compact:', e.message); } };
  tidy(); setInterval(tidy, 6 * 3600e3);
  const shutdown = async (sig) => {
    log.info(`${sig} received, shutting down`);
    scheduler.stop();
    try { await units.stop(); } catch (e) {}
    servers.forEach((s) => s.close());
    dbm.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
})().catch((e) => { log.error(e); process.exit(1); });
