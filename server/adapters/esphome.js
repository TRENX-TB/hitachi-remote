'use strict';
/* ESPHome by IP (local, no cloud, no broker).
   Works with an ESP32/ESP8266 H-Link bridge running ESPHome with the `web_server` component
   (e.g. github.com/lumixen/esphome-hlink-ac). For each unit you give its IP address; the app
   listens to the device's live event stream (http://IP/events) and sends commands to
   http://IP/climate/<id>/set. Sensors on the device (outdoor temperature, power, energy,
   Wi-Fi signal, filter, error…) are picked up automatically by name. */
const { Adapter, clampNum, lc, compressorOf, CLIMATE_MODES, MODES } = require('./base');
const { trimSlashes } = require('../address');

const MODE_OUT = { cool: 'COOL', heat: 'HEAT', dry: 'DRY', fan: 'FAN_ONLY', auto: 'HEAT_COOL' };
const FAN_IN = { auto: 'auto', quiet: 'quiet', diffuse: 'quiet', low: 'low', medium: 'medium', middle: 'medium', high: 'high', focus: 'high', on: 'auto' };

/* sensors are matched by their id/name */
const SENSOR_RULES = [
  ['outdoor', /outdoor|outside|odu/],
  ['energy', /energy|kwh|consumption/],
  ['power', /power|watt/],
  ['humidity', /humid/],
  ['rssi', /wifi|rssi|signal/],
  ['error', /error|fault|alarm/],
];

class EspHomeAdapter extends Adapter {
  constructor(settings, log, slots) {
    super('esphome', settings, log, slots);
    this.dev = {};      // slot -> { ip, entities: Map(id -> state), title, ctrl: AbortController }
  }

  auth() {
    const { username, password } = this.settings.esphome || {};
    return username ? { Authorization: 'Basic ' + Buffer.from(`${username}:${password || ''}`).toString('base64') } : {};
  }
  ipOf(slot) { return trimSlashes((this.settings.units[slot] || {}).ip).replace(/^https?:\/\//, ''); }

  async start() {
    const any = this.slots.some((s) => this.ipOf(s));
    this.setStatus(any ? 'connecting' : 'error', any ? 'Connecting to units…' : 'Set an IP address for each unit (tap the unit → IP Address)');
    for (const slot of this.slots) {
      const ip = this.ipOf(slot);
      if (!ip) { this.publish(slot, { online: false, raw: { note: 'No IP address set for this unit' } }); continue; }
      this.dev[slot] = { ip, entities: new Map(), title: null, online: false };
      this.listen(slot);
    }
  }
  async stop() { this.stopped = true; for (const d of Object.values(this.dev)) { try { d.ctrl && d.ctrl.abort(); } catch (e) {} clearTimeout(d.retry); } }

  /* Server-Sent Events from the device: an initial burst with every entity, then changes */
  async listen(slot) {
    const d = this.dev[slot];
    if (!d || this.stopped) return;
    d.ctrl = new AbortController();
    try {
      const res = await fetch(`http://${d.ip}/events`, { headers: { Accept: 'text/event-stream', ...this.auth() }, signal: d.ctrl.signal });
      if (res.status === 401) throw new Error(`${d.ip} asks for a username and password`);
      if (!res.ok || !res.body) throw new Error(`${d.ip} → HTTP ${res.status}`);
      d.online = true;
      this.refreshStatus();
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0 || (i = buf.indexOf('\r\n\r\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + (buf[i] === '\r' ? 4 : 2));
          let ev = 'message', data = '';
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          this.onEvent(slot, ev, data);
        }
      }
      throw new Error(`${d.ip} closed the connection`);
    } catch (e) {
      if (this.stopped) return;
      d.online = false;
      this.log.warn(`${slot} (${d.ip}):`, e.message);
      this.publish(slot, { online: false });
      this.refreshStatus(e.message);
      d.retry = setTimeout(() => this.listen(slot), 5000);
    }
  }

  refreshStatus(err) {
    const devs = Object.values(this.dev);
    const up = devs.filter((d) => d.online).length;
    if (up && up === devs.length) this.setStatus('connected', `ESPHome · ${devs.map((d) => d.ip).join(', ')}`);
    else if (up) this.setStatus('connected', `ESPHome · ${up} of ${devs.length} units reachable`);
    else this.setStatus('error', err || 'Units not reachable');
  }

  onEvent(slot, ev, data) {
    const d = this.dev[slot];
    if (!data) return;
    let j; try { j = JSON.parse(data); } catch (e) { return; }
    if (ev === 'ping' && j.title) { d.title = j.title; return; }
    if (ev !== 'state' || !j.id) return;
    d.entities.set(j.id, { ...(d.entities.get(j.id) || {}), ...j });
    clearTimeout(d.pubT);
    d.pubT = setTimeout(() => this.emitUnit(slot), 80);   // the initial burst arrives as many events
  }

  climateOf(slot) {
    const d = this.dev[slot];
    const want = (this.settings.units[slot] || {}).esphomeClimate;
    for (const [id, st] of d.entities) if (id.startsWith('climate-') && (!want || id === `climate-${want}` || id === want)) return st;
    return null;
  }
  sensors(slot) {
    const out = {};
    for (const [id, st] of this.dev[slot].entities) {
      const key = lc(`${id} ${st.name || ''}`);
      if (id.startsWith('sensor-') || id.startsWith('text_sensor-')) {
        for (const [k, re] of SENSOR_RULES) if (!out[k] && re.test(key)) { out[k] = st; break; }
      }
      if (id.startsWith('binary_sensor-') && /filter/.test(key)) out.filter = st;
      if (id.startsWith('button-') && /frost|clean|wash/.test(key)) out.frostwash = { id, ...st };
    }
    return out;
  }

  emitUnit(slot) {
    const d = this.dev[slot];
    const c = this.climateOf(slot);
    if (!c) { this.publish(slot, { online: d.online, raw: { note: `No climate entity found on ${d.ip}`, entities: Object.fromEntries(d.entities) } }); return; }
    const s = this.sensors(slot);
    const num = (e) => (e ? clampNum(e.value ?? e.state) : null);
    const mode = lc(c.mode);
    const on = mode !== '' && mode !== 'off';
    const preset = lc(c.preset || c.custom_preset);
    const presets = (c.presets || []).map(lc);
    const action = lc(c.action);
    let powerW = num(s.power);
    if (powerW !== null && /kw\b/.test(lc(s.power.state))) powerW *= 1000;
    let energy = num(s.energy);
    if (energy !== null && /\bwh\b/.test(lc(s.energy.state))) energy /= 1000;
    const errVal = s.error ? String(s.error.value ?? s.error.state ?? '') : '';
    const fanModes = (c.fan_modes || []).map(lc);
    const swingModes = (c.swing_modes || []).map(lc);
    this.publish(slot, {
      online: true,
      power: on,
      mode: CLIMATE_MODES[mode] || this.state[slot].mode,
      target: clampNum(c.target_temperature) ?? this.state[slot].target,
      fan: FAN_IN[lc(c.fan_mode || c.custom_fan_mode)] || 'auto',
      swing: ['off', 'vertical', 'horizontal', 'both'].includes(lc(c.swing_mode)) ? lc(c.swing_mode) : 'off',
      eco: presets.length ? preset === 'eco' : null,
      powerful: presets.length ? preset === 'boost' : null,
      leaveHome: presets.length ? preset === 'away' : null,
      goodSleep: presets.length ? preset === 'sleep' : null,
      indoorTemp: clampNum(c.current_temperature),
      outdoorTemp: num(s.outdoor),
      humidity: num(s.humidity) ?? clampNum(c.current_humidity),
      compressor: compressorOf(action),
      powerW, energyTotalKwh: energy,
      errorCode: errVal && !['0', 'none', 'ok', 'off', 'normal', 'nan'].includes(lc(errVal)) ? errVal : null,
      rssi: num(s.rssi),
      filter: { due: s.filter ? /on|true|problem/.test(lc(s.filter.state ?? s.filter.value)) : null, hours: null },
      frostWash: { status: null, lastRun: null },
      features: {
        eco: presets.includes('eco'), powerful: presets.includes('boost'), leaveHome: presets.includes('away'), goodSleep: presets.includes('sleep'),
        frostWash: !!s.frostwash, humidity: !!s.humidity || c.current_humidity !== undefined, outdoor: !!s.outdoor,
        power: !!(s.power || s.energy), filter: !!s.filter,
        modes: c.modes ? [...new Set(c.modes.map((m) => CLIMATE_MODES[lc(m)]).filter(Boolean))] : MODES,
        fans: fanModes.length ? ['auto', 'quiet', 'low', 'medium', 'high'].filter((f) => fanModes.some((m) => FAN_IN[m] === f)) : undefined,
        swings: swingModes.length ? ['off', 'vertical', 'horizontal', 'both'].filter((x) => swingModes.includes(x)) : undefined,
      },
      limits: { min: clampNum(c.min_temp) ?? 16, max: clampNum(c.max_temp) ?? 32 },
      device: { id: d.ip, name: d.title || c.name || d.ip, model: 'ESPHome (local)' },
      raw: { ip: d.ip, device: d.title, climate: c, sensors: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.state ?? v.value])) },
    });
  }

  async post(slot, path) {
    const d = this.dev[slot];
    if (!d) throw new Error('No IP address set for this unit');
    const res = await fetch(`http://${d.ip}${path}`, { method: 'POST', headers: this.auth(), signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`${d.ip} refused the command (HTTP ${res.status})`);
  }

  async command(slot, cmd) {
    const c = this.climateOf(slot);
    if (!c) throw new Error('This unit has no climate entity yet');
    const id = encodeURIComponent(c.id.replace(/^climate-/, ''));
    const q = new URLSearchParams();
    if (cmd.power === false) q.set('mode', 'OFF');
    else if (cmd.mode || cmd.power === true) q.set('mode', MODE_OUT[cmd.mode || this.state[slot].mode] || 'COOL');
    if (cmd.target !== undefined) q.set('target_temperature', String(cmd.target));
    if (cmd.fan) q.set('fan_mode', cmd.fan.toUpperCase());
    if (cmd.swing) q.set('swing_mode', cmd.swing.toUpperCase());
    if (cmd.eco !== undefined) q.set('preset', cmd.eco ? 'ECO' : 'NONE');
    if (cmd.powerful !== undefined) q.set('preset', cmd.powerful ? 'BOOST' : 'NONE');
    if (cmd.leaveHome !== undefined) q.set('preset', cmd.leaveHome ? 'AWAY' : 'NONE');
    if (cmd.goodSleep !== undefined) q.set('preset', cmd.goodSleep ? 'SLEEP' : 'NONE');
    await this.post(slot, `/climate/${id}/set?${q}`);
  }

  async frostWash(slot) {
    const b = this.sensors(slot).frostwash;
    if (!b) throw new Error('No FrostWash / clean button on this device');
    await this.post(slot, `/button/${encodeURIComponent(b.id.replace(/^button-/, ''))}/press`);
  }

  async test() {
    const devices = [];
    for (const slot of this.slots) {
      const ip = this.ipOf(slot);
      if (!ip) continue;
      const r = await probe(ip, 2500, this.auth());
      if (!r) throw new Error(`${ip} did not answer`);
      devices.push(r);
    }
    return { ok: true, devices };
  }
}

/* Is there an ESPHome web server at this address? Returns { id, ip, name } or null. */
async function probe(ip, ms = 1200, headers = {}) {
  try {
    const res = await fetch(`http://${ip}/`, { headers, signal: AbortSignal.timeout(ms) });
    const text = (await res.text()).slice(0, 20000);
    const isEsp = res.status === 401 || /esp-app|esphome|esp-web/i.test(text) || /esphome/i.test(res.headers.get('server') || '');
    if (!isEsp) return null;
    const title = (/<title>([^<]*)<\/title>/i.exec(text) || [])[1];
    return { id: ip, ip, name: (title || '').trim() || ip, auth: res.status === 401 };
  } catch (e) { return null; }
}

/* Scan a /24 for ESPHome devices, e.g. subnet "192.168.1". Home networks only. The web server login goes just to the
   units that are already in the app (known), never to every machine on the network. */
const HOME_NET = /^(10|127|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;
async function scan(subnet, headers = {}, known = []) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})/.exec(String(subnet || '').trim());
  if (!m || [m[1], m[2], m[3]].some((x) => Number(x) > 255)) throw new Error('Enter a network like 192.168.1');
  const prefix = `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`;
  if (!HOME_NET.test(`${prefix}.`)) throw new Error('Only a home network can be scanned, like 192.168.1');
  const ips = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
  const found = [];
  let next = 0;
  const worker = async () => { while (next < ips.length) { const ip = ips[next++]; const r = await probe(ip, 1500, known.includes(ip) ? headers : {}); if (r) found.push(r); } };
  await Promise.all(Array.from({ length: 48 }, worker));
  return found.sort((a, b) => Number(a.ip.split('.')[3]) - Number(b.ip.split('.')[3]));
}

/* A guess at the LAN, from the container's own addresses (works with host networking) */
function suggestSubnet() {
  const os = require('os');
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    if (/^(192\.168|10\.)/.test(a.address)) return a.address.split('.').slice(0, 3).join('.');
  }
  return '192.168.1';
}

module.exports = { EspHomeAdapter, scan, suggestSubnet };
