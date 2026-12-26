'use strict';
/* Home Assistant backend (REST API + long-lived access token).
   Works with any climate entity: the airCloud HA integration, an ESPHome H-Link bridge
   (e.g. esphome-hlink-ac), or an IR blaster. Optional sensor entities fill in telemetry. */
const { Adapter, clampNum, lc, compressorOf, CLIMATE_MODES, FANS, MODES } = require('./base');

const FAN_ALIASES = {
  auto: ['auto', 'automatic'],
  quiet: ['quiet', 'silent', 'lv1', 'low-auto', 'night', 'diffuse'],
  low: ['low', 'lv2', 'min'],
  medium: ['medium', 'mid', 'middle', 'lv3'],
  high: ['high', 'lv4', 'max', 'turbo', 'lv5'],
};
const SWING_ALIASES = {
  off: ['off', 'stop', 'fixed'],
  vertical: ['vertical', 'up_down', 'updown', 'vertical_swing'],
  horizontal: ['horizontal', 'left_right', 'leftright', 'horizontal_swing'],
  both: ['both', 'on', 'all', '3d', 'swing'],
};
const PRESET = { eco: ['eco', 'econo', 'economy'], powerful: ['boost', 'powerful', 'turbo'], leaveHome: ['away', 'leave_home', 'vacation', 'frost_protection'], goodSleep: ['sleep', 'good_sleep', 'goodsleep', 'night'] };
const matchIn = (list, aliases) => (list || []).find((x) => aliases.includes(lc(x)));
const fromAlias = (value, map) => Object.keys(map).find((k) => map[k].includes(lc(value)));
const truthy = (v) => ['on', 'true', '1', 'yes', 'problem', 'dirty', 'detected'].includes(lc(v));

class HomeAssistantAdapter extends Adapter {
  constructor(settings, log, slots) {
    super('homeassistant', settings, log, slots);
    this.reports = true;
    this.base = (settings.ha.url || '').replace(/\/+$/, '');
    this.token = settings.ha.token;
    this.lastMode = Object.fromEntries(this.slots.map((s) => [s, 'cool']));
    this.climate = {};
  }

  async req(method, path, body) {
    if (!this.base || !this.token) throw new Error('Enter your Home Assistant URL and access token in Settings → Connection');
    const res = await fetch(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 401) throw new Error('Home Assistant rejected the access token');
    if (!res.ok) throw new Error(`Home Assistant ${path} → HTTP ${res.status}`);
    const t = await res.text();
    try { return t ? JSON.parse(t) : null; } catch (e) {
      if (/^\s*</.test(t)) throw new Error('That address answered with a web page, not Home Assistant. Home Assistant’s address usually ends in :8123');
      return t;
    }
  }
  entity(id) { return id ? this.req('GET', `/api/states/${encodeURIComponent(id)}`).catch((e) => { if (/HTTP 404/.test(e.message)) return null; throw e; }) : Promise.resolve(null); }
  call(domain, service, data) { return this.req('POST', `/api/services/${encodeURIComponent(domain)}/${service}`, data); }

  async readUnit(slot) {
    const u = this.settings.units[slot];
    if (!u.climate) return { online: false, raw: { note: 'No climate entity set for this unit' } };
    const [c, pw, en, od, hu, fi, er, rs] = await Promise.all([u.climate, u.power, u.energy, u.outdoor, u.humidity, u.filter, u.error, u.rssi].map((id) => this.entity(id)));
    if (!c) throw new Error(`Entity ${u.climate} was not found`);
    this.climate[slot] = c;
    const a = c.attributes || {};
    const on = c.state !== 'off' && c.state !== 'unavailable';
    if (on && CLIMATE_MODES[c.state]) this.lastMode[slot] = CLIMATE_MODES[c.state];
    const presets = (a.preset_modes || []).map(lc);
    const preset = lc(a.preset_mode);
    const num = (s) => (s && !['unknown', 'unavailable'].includes(s.state) ? clampNum(s.state) : null);
    let powerW = num(pw);
    if (powerW !== null && pw && lc(pw.attributes && pw.attributes.unit_of_measurement) === 'kw') powerW *= 1000;
    let energy = num(en);
    if (energy !== null && en && lc(en.attributes && en.attributes.unit_of_measurement) === 'wh') energy /= 1000;
    const action = lc(a.hvac_action);
    const errState = er && !['unknown', 'unavailable', '', '0', 'none', 'ok', 'off', 'normal'].includes(lc(er.state)) ? er.state : null;
    return {
      online: c.state !== 'unavailable',
      power: on,
      mode: CLIMATE_MODES[c.state] || this.lastMode[slot],
      target: clampNum(a.temperature) ?? this.state[slot].target,
      fan: fromAlias(a.fan_mode, FAN_ALIASES) || 'auto',
      swing: fromAlias(a.swing_mode, SWING_ALIASES) || 'off',
      eco: presets.length ? PRESET.eco.includes(preset) : null,
      powerful: presets.length ? PRESET.powerful.includes(preset) : null,
      leaveHome: presets.length ? PRESET.leaveHome.includes(preset) : null,
      goodSleep: presets.length ? PRESET.goodSleep.includes(preset) : null,
      indoorTemp: clampNum(a.current_temperature),
      outdoorTemp: num(od),
      humidity: num(hu) ?? clampNum(a.current_humidity),
      compressor: compressorOf(action, powerW),
      powerW, energyTotalKwh: energy,
      filter: { due: fi ? truthy(fi.state) : null, hours: null },
      frostWash: { status: null, lastRun: null },
      errorCode: errState,
      rssi: num(rs),
      features: {
        eco: presets.some((p) => PRESET.eco.includes(p)),
        powerful: presets.some((p) => PRESET.powerful.includes(p)),
        leaveHome: presets.some((p) => PRESET.leaveHome.includes(p)),
        goodSleep: presets.some((p) => PRESET.goodSleep.includes(p)),
        frostWash: !!u.frostwash,
        humidity: !!hu || a.current_humidity !== undefined,
        outdoor: !!od, power: !!pw || !!en, filter: !!fi,
        modes: !a.hvac_modes ? MODES : Object.entries(CLIMATE_MODES).filter(([k]) => (a.hvac_modes || []).includes(k)).map(([, v]) => v).filter((v, i, l) => l.indexOf(v) === i),
        fans: a.fan_modes ? FANS.filter((f) => matchIn(a.fan_modes, FAN_ALIASES[f])) : ['auto'],
        swings: a.swing_modes ? Object.keys(SWING_ALIASES).filter((s) => matchIn(a.swing_modes, SWING_ALIASES[s])) : ['off'],
      },
      limits: { min: clampNum(a.min_temp) ?? 16, max: clampNum(a.max_temp) ?? 32 },
      device: { id: u.climate, name: a.friendly_name || u.climate, model: 'Home Assistant' },
      raw: { climate: c, power: pw, energy: en, outdoor: od, humidity: hu, filter: fi, error: er, rssi: rs },
    };
  }

  async poll() {
    if (this.stopped) return;
    try {
      for (const slot of this.slots) this.publish(slot, await this.readUnit(slot));
      this.setStatus('connected', 'Home Assistant');
    } catch (e) {
      this.log.warn('poll failed:', e.message);
      this.setStatus('error', e.message);
    } finally {
      if (!this.stopped) { clearTimeout(this.timer); this.timer = setTimeout(() => this.poll(), Math.min(this.settings.pollSeconds, 15) * 1000); }
    }
  }
  async start() { this.setStatus('connecting', 'Connecting to Home Assistant…'); this.poll(); }
  async stop() { this.stopped = true; clearTimeout(this.timer); }

  async command(slot, cmd) {
    const u = this.settings.units[slot];
    if (!u.climate) throw new Error('No climate entity set for this unit');
    const entity_id = u.climate;
    const a = (this.climate[slot] && this.climate[slot].attributes) || {};
    const modeOut = (m) => (m === 'fan' ? 'fan_only' : m === 'auto' ? ((a.hvac_modes || []).includes('auto') ? 'auto' : 'heat_cool') : m);
    if (cmd.power === false) await this.call('climate', 'set_hvac_mode', { entity_id, hvac_mode: 'off' });
    else if (cmd.mode || cmd.power === true) await this.call('climate', 'set_hvac_mode', { entity_id, hvac_mode: modeOut(cmd.mode || this.lastMode[slot]) });
    if (cmd.target !== undefined) await this.call('climate', 'set_temperature', { entity_id, temperature: cmd.target });
    if (cmd.fan) {
      const f = matchIn(a.fan_modes, FAN_ALIASES[cmd.fan]);
      if (!f) throw new Error(`This unit has no "${cmd.fan}" fan speed`);
      await this.call('climate', 'set_fan_mode', { entity_id, fan_mode: f });
    }
    if (cmd.swing) {
      const s = matchIn(a.swing_modes, SWING_ALIASES[cmd.swing]);
      if (!s) throw new Error(`This unit has no "${cmd.swing}" louver setting`);
      await this.call('climate', 'set_swing_mode', { entity_id, swing_mode: s });
    }
    for (const key of ['eco', 'powerful', 'leaveHome', 'goodSleep']) {
      if (cmd[key] === undefined) continue;
      const p = matchIn(a.preset_modes, PRESET[key]);
      if (!p) throw new Error('This preset is not available on this unit');
      const none = matchIn(a.preset_modes, ['none', 'normal', 'comfort', 'home']) || 'none';
      await this.call('climate', 'set_preset_mode', { entity_id, preset_mode: cmd[key] ? p : none });
    }
    setTimeout(() => this.poll(), 1200);
  }

  async frostWash(slot) {
    const id = this.settings.units[slot].frostwash;
    if (!id) throw new Error('Set a FrostWash button or script entity for this unit');
    const domain = id.split('.')[0];
    if (domain === 'button') await this.call('button', 'press', { entity_id: id });
    else if (domain === 'script') await this.call('script', 'turn_on', { entity_id: id });
    else await this.call(domain, 'turn_on', { entity_id: id });
  }

  async test() {
    const states = await this.req('GET', '/api/states');
    const devices = (states || []).filter((s) => s.entity_id.startsWith('climate.'))
      .map((s) => ({ id: s.entity_id, name: (s.attributes && s.attributes.friendly_name) || s.entity_id }));
    const sensors = (states || []).filter((s) => /^(sensor|binary_sensor|button|script)\./.test(s.entity_id))
      .map((s) => ({ id: s.entity_id, name: (s.attributes && s.attributes.friendly_name) || s.entity_id, unit: s.attributes && s.attributes.unit_of_measurement, cls: s.attributes && s.attributes.device_class }));
    return { ok: true, devices, sensors };
  }
}

module.exports = { HomeAssistantAdapter };
