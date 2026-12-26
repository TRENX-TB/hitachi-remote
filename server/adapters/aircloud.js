'use strict';
/* Hitachi airCloud Go (cloud) backend — one or more accounts.
   The airCloud API is not public; this follows the same endpoints as the community Home Assistant
   integration (github.com/svmironov/aircloud_ha): sign in over HTTPS, read live unit status from the
   STOMP notification WebSocket, send commands with PUT, and read cumulative energy per unit.
   Every account gets its own session; the units from all of them are pooled, and each unit in the app
   is mapped to one of them (by name or id, or simply the next one not taken). */
const WebSocket = require('ws');
const crypto = require('crypto');
const { Adapter, clampNum } = require('./base');
const config = require('../config');

const UA = 'okhttp/4.9.1';
const URN = {
  auth: 'iam/auth/sign-in',
  refresh: 'iam/auth/refresh-token',
  who: 'rac/location-controls/status',
  control: 'rac/basic-idu-control/general-control-command-status',
  frostWash: 'rac/clean/idu-frost-wash',
  energy: 'rac/energy-consumptions/summary/v3',
  racConfig: 'rac/model-wise/rac-configuration',
};
const NO_HUMIDITY = 2147483647;
const MODE_IN = { COOLING: 'cool', HEATING: 'heat', DRY: 'dry', FAN: 'fan', AUTO: 'auto' };
const MODE_OUT = { cool: 'COOLING', heat: 'HEATING', dry: 'DRY', fan: 'FAN', auto: 'AUTO' };
const FAN_IN = { AUTO: 'auto', LVA: 'auto', LV1: 'quiet', NOWIND: 'quiet', LV2: 'low', LV3: 'medium', LV4: 'high', LV5: 'high', LV6: 'high' };
const FAN_OUT = { auto: 'AUTO', quiet: 'LV1', low: 'LV2', medium: 'LV3', high: 'LV4' };
const first = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return null; };
const FAN_LEVELS = ['AUTO', 'LV1', 'LV2', 'LV3', 'LV4', 'LV5'];

/* What a model accepts in one mode (rac-configuration → racOperationModes). airCloud refuses a whole command
   (HTTP 400) whose fan speed isn't allowed in that mode: some models allow only Auto/LV1/LV2 in Dry, and no Auto
   (and no temperature) in Fan mode. */
function modeRules(cfg, appMode) {
  const m = cfg && (cfg.racOperationModes || []).find((x) => String(x.mode).toUpperCase() === MODE_OUT[appMode]);
  if (!m) return null;
  const on = (o) => FAN_LEVELS.filter((k) => o && o[k]);
  const fansOut = on(m.enableFanSpeed);
  const fans = [...new Set(fansOut.map((k) => FAN_IN[k]).filter(Boolean))];
  const defOut = on(m.defaultFanSpeed)[0] || fansOut[0] || null;
  const lo = Number(m.minTemperature), hi = Number(m.maxTemperature);
  return {
    fans, defaultFan: defOut ? FAN_IN[defOut] : null,
    temperature: !(m.enableSettings && m.enableSettings.temperature === false),
    min: Number.isFinite(lo) ? lo : null, max: Number.isFinite(hi) ? hi : null,
    range: Number.isFinite(lo) && Number.isFinite(hi) && hi > lo,
  };
}

/* every airCloud account in the settings: the main one (email/password) plus any added in the app */
function accountsOf(s) {
  const ac = s.aircloud || {}, out = [];
  if (ac.email) out.push({ id: 'main', email: ac.email, password: ac.password });
  for (const a of ac.accounts || []) if (a && a.email) out.push({ id: String(a.id || a.email), email: a.email, password: a.password });
  return out;
}

/* one signed-in airCloud account */
class Session {
  constructor(acct, log) {
    this.acct = acct; this.log = log;
    this.api = config.aircloud.api.replace(/\/?$/, '/');
    this.wss = config.aircloud.wss;
    this.token = null; this.refreshToken = null; this.tokenAt = 0;
    this.families = []; this.error = null;
    this.rulesFailed = 0;            // when airCloud last didn't say what its models accept
  }
  async http(method, urn, body, headers = {}) {
    const res = await fetch(this.api + urn, {
      method,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) {
      // include airCloud's own reason when it gives one, so a refusal says why
      const why = data && typeof data === 'object' ? (data.message || data.error || data.errorMessage || data.detail) : (typeof data === 'string' ? data.slice(0, 160) : '');
      const e = new Error(`airCloud ${method} ${urn.split('?')[0]} → HTTP ${res.status}${why ? `: ${why}` : ''}`);
      e.status = res.status; e.body = data; throw e;
    }
    return data;
  }
  authed(method, urn, body) { return this.http(method, urn, body, { Authorization: `Bearer ${this.token}` }); }
  async signIn() {
    const { email, password } = this.acct;
    if (!email || !password) throw new Error(`Enter the password for ${email || 'the airCloud account'} in More → Connection`);
    let d;
    try { d = await this.http('POST', URN.auth, { email, password }); }
    catch (e) { if (e.status === 401 || e.status === 400) throw new Error(`airCloud sign-in failed for ${email}: check the email and password`); throw e; }
    if (!d || !d.token) throw new Error(`airCloud sign-in failed for ${email}: check the email and password`);
    this.token = d.token; this.refreshToken = d.refreshToken; this.tokenAt = Date.now();
  }
  async ensureToken() {
    if (!this.token) return this.signIn();
    if (Date.now() - this.tokenAt < 5 * 60e3) return;
    try {
      const d = await this.http('POST', URN.refresh, undefined, { Authorization: `Bearer ${this.refreshToken}`, isRefreshToken: 'true' });
      if (d && d.token) { this.token = d.token; this.refreshToken = d.refreshToken || this.refreshToken; this.tokenAt = Date.now(); return; }
    } catch (e) { this.log.debug(`token refresh failed for ${this.acct.email}, signing in again:`, e.message); }
    await this.signIn();
  }
  async withAuth(fn) {
    await this.ensureToken();
    try { return await fn(); } catch (e) {
      if (e.status === 401 || e.status === 403) { await this.signIn(); return fn(); }
      throw e;
    }
  }
  readFamily(familyId) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wss, { headers: { 'User-Agent': UA } });
      const done = (err, val) => { clearTimeout(t); try { ws.close(); } catch (e) {} err ? reject(err) : resolve(val); };
      const t = setTimeout(() => done(new Error('airCloud status timed out')), 20000);
      ws.on('open', () => {
        ws.send(`CONNECT\naccept-version:1.1,1.2\nheart-beat:10000,10000\nAuthorization:Bearer ${this.token}\n\n\0\n` +
          `SUBSCRIBE\nid:${crypto.randomUUID()}\ndestination:/notification/${familyId}/${familyId}\nack:auto\n\n\0`);
      });
      ws.on('message', (buf) => {
        const msg = buf.toString();
        if (msg.startsWith('CONNECTED') && !msg.includes('user-name:')) return done(Object.assign(new Error('airCloud rejected the session'), { status: 401 }));
        if (msg.startsWith('MESSAGE') && msg.includes('{')) {
          try { done(null, JSON.parse('{' + msg.split('{').slice(1).join('{').replace(/\0/g, ''))); } catch (e) { done(e); }
        }
      });
      ws.on('error', (e) => done(e));
      ws.on('close', () => done(new Error('airCloud closed the connection')));
    });
  }
  /* all units on this account: [{ device, familyId }] */
  async units() {
    if (!this.families.length) {
      const fams = await this.withAuth(() => this.authed('GET', URN.who));
      this.families = [...new Set((fams || []).map((f) => f.familyId).filter((x) => x != null))];
    }
    const out = [];
    for (const fid of this.families) {
      const struct = await this.withAuth(() => this.readFamily(fid));
      for (const d of (struct && struct.data) || []) out.push({ device: d, familyId: fid });
    }
    return out;
  }
  /* what these models accept, or null when airCloud didn't answer */
  async racConfig(cloudIds) {
    try { return (await this.withAuth(() => this.authed('POST', URN.racConfig, cloudIds))) || []; } catch (e) { this.log.debug('rac configuration unavailable:', e.message); return null; }
  }
  async energy() {
    const values = {}; let limited = false;
    for (const fid of this.families) {
      try {
        const d = await this.withAuth(() => this.authed('POST', `${URN.energy}?familyId=${fid}`, { from: '2000-01-01', to: '2099-12-31' }));
        for (const r of (d && d.individualRacsData) || []) if (r.vendorThingId) values[r.vendorThingId] = Number(r.energyConsumed);
      } catch (e) { if (e.status === 429 || e.status === 503) limited = true; this.log.debug('energy summary unavailable:', e.message); }
    }
    return { values, limited };
  }
}

class AirCloudAdapter extends Adapter {
  constructor(settings, log, slots) {
    super('aircloud', settings, log, slots);
    this.reports = true;
    this.sessions = accountsOf(settings).map((a) => new Session(a, log));
    this.devices = new Map();        // "account:deviceId" -> { device, familyId, session }
    this.slotDevice = {};
    this.energyAt = 0; this.energy = null; this.energyEvery = 60e3;   // read the kWh meters every minute (backs off if airCloud objects)
    this.racConfig = {};
    // The last full state sent to each device. airCloud keeps reporting the old state for a minute or more after a
    // command; until it catches up (or 3 minutes pass) we trust what we sent, so a stale read is never shown, and
    // never sent back to the unit with the next command (every command carries the whole state).
    this.sent = new Map();
  }

  /* merge what we last sent over stale reads, until airCloud reports it (matches 15 s+ after sending) */
  reconcileSent() {
    const now = Date.now();
    for (const [key, s] of this.sent) {
      const e = this.devices.get(key);
      if (!e) continue;
      const d = e.device, age = now - s.at;
      const rules = modeRules(this.racConfig[d.cloudId], MODE_IN[String(s.payload.mode).toUpperCase()]);
      const same = ['power', 'mode', 'fanSpeed', 'fanSwing', 'iduTemperature'].every((k) => {
        if (k === 'iduTemperature' && rules && !rules.temperature) return true;   // Fan mode: no temperature to match
        if (k === 'iduTemperature') return Math.abs(Number(d[k]) - Number(s.payload[k])) < 0.01;
        return String(d[k]).toUpperCase() === String(s.payload[k]).toUpperCase();
      });
      if ((same && age >= 15e3) || age > 180e3) { this.sent.delete(key); continue; }
      e.device = { ...d, ...s.payload };
    }
  }

  /* read every account; an account that fails is reported but doesn't stop the others */
  async readAll() {
    const errors = [];
    for (const s of this.sessions) {
      try {
        for (const e of await s.units()) this.devices.set(`${s.acct.id}:${e.device.id}`, { ...e, session: s, key: `${s.acct.id}:${e.device.id}` });
        s.error = null;
      } catch (e) { s.error = e.message; errors.push(e.message); this.log.warn(`${s.acct.email}: ${e.message}`); }
    }
    return errors;
  }

  async discover() {
    await this.readAll();
    return [...this.devices.entries()].map(([key, { device, session }]) => ({
      id: key, name: `${device.name || `Unit ${device.id}`}${this.sessions.length > 1 ? ` · ${session.acct.email}` : ''}`, model: device.modelTypeCode || null,
      unitName: device.name || `Unit ${device.id}`, account: session.acct.email, deviceId: String(device.id),
    }));
  }

  /* which airCloud unit each app unit controls: the one named / numbered in its settings, else the next free one.
     Runs again when more units turn up (an account that didn't answer the first time): a unit that has its device keeps it. */
  mapSlots() {
    const all = [...this.devices.keys()];
    const wanted = (slot) => String((this.settings.units[slot] || {}).aircloudId || '').trim();
    const exact = (key, want) => {
      const { device, session } = this.devices.get(key);
      return key === want || String(device.id) === want || String(device.vendorThingId) === want || device.name === want || `${device.name} · ${session.acct.email}` === want;
    };
    // "account:device" saved under an account id that has since changed: match on the device part alone
    const loose = (key, want) => {
      if (!want.includes(':')) return false;
      const { device } = this.devices.get(key), tail = want.slice(want.lastIndexOf(':') + 1);
      return String(device.id) === tail || String(device.vendorThingId) === tail;
    };
    const used = new Set(Object.values(this.slotDevice).filter(Boolean));
    for (const test of [exact, loose]) {   // exact links first, so a loose one can never take a unit another slot names exactly
      for (const slot of this.slots) {
        const want = wanted(slot);
        if (!want || this.slotDevice[slot]) continue;
        const id = all.find((k) => !used.has(k) && test(k, want)) || null;
        if (id) { used.add(id); this.slotDevice[slot] = id; }
      }
    }
    for (const slot of this.slots) {
      if (this.slotDevice[slot] || wanted(slot)) continue;
      const id = all.find((k) => !used.has(k) && !this.slots.some((s) => wanted(s) && (exact(k, wanted(s)) || loose(k, wanted(s))))) || null;
      if (id) used.add(id);
      this.slotDevice[slot] = id;
    }
  }

  normalise(entry, slot) {
    const d = entry.device;
    const cfg = this.racConfig[d.cloudId] || null;
    const hum = clampNum(first(d, ['roomHumidity', 'currentHumidity', 'indoorHumidity']));
    const outdoor = clampNum(first(d, ['outdoorTemperature', 'outdoorTemp', 'oduTemperature']));
    const fws = d.iduFrostWashStatus;
    const swings = ['off'];
    if (cfg && cfg.swing) { if (cfg.swing.VERTICAL) swings.push('vertical'); if (cfg.swing.HORIZONTAL) swings.push('horizontal'); if (cfg.swing.VERTICAL && cfg.swing.HORIZONTAL) swings.push('both'); }
    const prev = this.state[slot];
    const appMode = MODE_IN[String(d.mode).toUpperCase()] || prev.mode;
    const rules = modeRules(cfg, appMode);
    return {
      online: d.online !== undefined ? !!d.online : d.isOnline !== undefined ? !!d.isOnline : true,
      power: String(d.power).toUpperCase() === 'ON',
      mode: appMode,
      // Fan mode has no temperature: keep showing (and later restoring) the last real target
      target: rules && !rules.temperature ? prev.target : (clampNum(d.iduTemperature) ?? prev.target),
      fan: FAN_IN[String(d.fanSpeed).toUpperCase()] || 'auto',
      swing: ['OFF', 'VERTICAL', 'HORIZONTAL', 'BOTH'].includes(String(d.fanSwing).toUpperCase()) ? String(d.fanSwing).toLowerCase() : 'off',
      eco: null, powerful: null, leaveHome: null,
      indoorTemp: clampNum(d.roomTemperature),
      outdoorTemp: outdoor,
      humidity: hum !== null && hum < NO_HUMIDITY ? hum : null,
      compressor: null,
      errorCode: first(d, ['errorCode', 'error', 'alarmCode']) || null,
      rssi: clampNum(first(d, ['rssi', 'wifiRssi', 'signalStrength'])),
      frostWash: { status: fws && typeof fws === 'object' ? (fws.active ? 'running' : 'idle') : null, lastRun: null },
      filter: { due: d.filterSign !== undefined ? !!d.filterSign : null, hours: null },
      features: {
        eco: false, powerful: false, leaveHome: false,
        frostWash: !!(d.iduFrostWash || fws), humidity: hum !== null && hum < NO_HUMIDITY, outdoor: outdoor !== null,
        power: false, filter: d.filterSign !== undefined,
        swings: cfg ? swings : ['off', 'vertical', 'horizontal', 'both'],
        ...(cfg ? { modes: (cfg.racOperationModes || []).map((m) => MODE_IN[String(m.mode).toUpperCase()]).filter(Boolean) } : {}),
        // fan speeds allowed in the current mode (the web app greys out the rest)
        ...(rules && rules.fans.length ? { fans: rules.fans } : {}),
      },
      limits: rules && rules.range ? { min: rules.min, max: rules.max } : { min: 16, max: 32 },
      device: { id: String(d.id), name: d.name || null, model: d.modelTypeCode || d.model || null, account: entry.session.acct.email, key: entry.key },
      raw: d,
    };
  }

  readIn(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.poll(), ms); }

  async poll() {
    if (this.stopped) return;
    this.timer = null;   // a timer set from here on is a command's, asking to be read back
    try {
      if (!this.sessions.length) throw new Error('Add an airCloud account in More → Connection');
      const known = this.devices.size;
      const errors = await this.readAll();
      if (this.devices.size > known) this.mapSlots();
      await this.loadRacConfig();
      this.reconcileSent();
      await this.loadEnergy();
      for (const slot of this.slots) {
        const id = this.slotDevice[slot];
        if (!id || !this.devices.has(id)) { this.publish(slot, { online: false, raw: { note: 'No airCloud unit mapped to this slot' } }); continue; }
        const st = this.normalise(this.devices.get(id), slot);
        const e = this.energy && this.energy[this.devices.get(id).device.vendorThingId];
        if (e != null) st.energyTotalKwh = e;
        this.publish(slot, st);
      }
      const ok = this.sessions.filter((s) => !s.error).length;
      if (!ok) throw new Error(errors[0] || 'airCloud is not answering');
      const n = this.devices.size, acc = this.sessions.length;
      this.setStatus('connected', `airCloud · ${n} unit${n === 1 ? '' : 's'}${acc > 1 ? ` on ${acc} accounts` : ''}${errors.length ? ` · ${errors.length} account${errors.length === 1 ? '' : 's'} failing` : ''}`);
    } catch (e) {
      this.log.warn('poll failed:', e.message);
      this.setStatus('error', e.message);
    } finally {
      if (!this.stopped && !this.timer) this.readIn(Math.min(this.settings.pollSeconds, 60) * 1000);   // at least once a minute, so kWh stays current
    }
  }

  /* the rules of models we don't know yet: once for each, tried again 10 minutes later if airCloud doesn't answer */
  async loadRacConfig() {
    for (const s of this.sessions) {
      const ids = [...new Set([...this.devices.values()].filter((e) => e.session === s).map((e) => e.device.cloudId))].filter((id) => id && !(id in this.racConfig));
      if (!ids.length || Date.now() - s.rulesFailed < 600e3) continue;
      const rules = await s.racConfig(ids);
      if (!rules) { s.rulesFailed = Date.now(); continue; }
      for (const id of ids) this.racConfig[id] = null;   // asked, and airCloud has none
      for (const c of rules) if (c.cloudId) this.racConfig[c.cloudId] = c;
    }
  }

  async loadEnergy() {
    if (Date.now() - this.energyAt < this.energyEvery) return;
    this.energyAt = Date.now();
    const out = {}; let limited = false;
    for (const s of this.sessions) if (!s.error) { const r = await s.energy(); limited = limited || r.limited; Object.assign(out, r.values); }
    // if airCloud starts refusing (too many requests), slow down — up to every 30 minutes — then creep back to every minute
    this.energyEvery = limited ? Math.min(30 * 60e3, this.energyEvery * 2) : Math.max(60e3, this.energyEvery * 0.75);
    if (Object.keys(out).length) this.energy = out;
  }

  async start() { this.setStatus('connecting', `Signing in to airCloud${this.sessions.length > 1 ? ` (${this.sessions.length} accounts)` : ''}…`); this.poll(); }
  async stop() { this.stopped = true; clearTimeout(this.timer); }

  entryFor(slot) {
    const id = this.slotDevice[slot];
    const entry = id && this.devices.get(id);
    if (!entry) throw new Error('No airCloud unit is mapped to this slot');
    return entry;
  }

  async command(slot, cmd) {
    const entry = this.entryFor(slot);
    const cur = this.state[slot];
    const d = entry.device;
    const power = cmd.power !== undefined ? cmd.power : cur.power;
    const mode = cmd.mode || cur.mode;
    const rules = modeRules(this.racConfig[d.cloudId], mode);
    // a fan speed this mode doesn't allow (Dry: no Med/High; Fan: no Auto) → the mode's default, or airCloud refuses it
    let fan = cmd.fan || cur.fan;
    if (rules && rules.fans.length && !rules.fans.includes(fan)) fan = rules.defaultFan || rules.fans[0];
    // temperature: none in Fan mode (send the model's value for it); otherwise kept inside this mode's range
    let temp = Number(cmd.target !== undefined ? cmd.target : cur.target);
    if (!Number.isFinite(temp)) temp = Number(d.iduTemperature) || 22;
    if (rules && !rules.temperature && rules.min !== null) temp = rules.min;
    else if (rules && rules.range) temp = Math.min(rules.max, Math.max(rules.min, temp));
    const payload = {
      power: power ? 'ON' : 'OFF',
      mode: MODE_OUT[mode] || 'COOLING',
      fanSpeed: FAN_OUT[fan] || 'AUTO',
      fanSwing: String(cmd.swing || cur.swing || 'off').toUpperCase(),
      humidity: d.humidity && Number(d.humidity) < NO_HUMIDITY ? String(d.humidity) : '0',
      iduTemperature: temp,
      relativeTemperature: mode === 'auto' ? Number(d.relativeTemperature) || 0 : 0,
    };
    const s = entry.session;
    await s.withAuth(() => s.authed('PUT', `${URN.control}/${d.id}?familyId=${entry.familyId}`, payload));
    this.sent.set(entry.key, { payload, at: Date.now() });
    entry.device = { ...d, ...payload };
    const next = this.normalise(entry, slot);
    if (rules && !rules.temperature) next.target = cur.target;   // Fan mode: remember the target to go back to
    this.publish(slot, next);
    this.readIn(4000);   // read back the real state
  }

  async frostWash(slot) {
    const entry = this.entryFor(slot), s = entry.session;
    if (!this.state[slot].features.frostWash) throw new Error('This unit does not report FrostWash');
    await s.withAuth(() => s.authed('PUT', `${URN.frostWash}/${entry.device.id}?familyId=${entry.familyId}`, { ...entry.device }));
    this.readIn(4000);
  }

  async test() {
    if (!this.sessions.length) throw new Error('Add an airCloud account first');
    this.devices.clear();
    const devices = await this.discover();
    const failed = this.sessions.filter((s) => s.error);
    if (failed.length === this.sessions.length) throw new Error(failed[0].error);
    return { ok: true, devices, accounts: this.sessions.map((s) => ({ email: s.acct.email, ok: !s.error, error: s.error })) };
  }
}

module.exports = { AirCloudAdapter };
