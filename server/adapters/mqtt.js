'use strict';
/* MQTT backend for local control, using the ESPHome MQTT climate topic layout.
   Point each unit at its climate base topic, e.g. "hitachi-living/climate/hitachi_ac":
     <base>/mode/state  <base>/mode/command            off | cool | heat | dry | fan_only | auto | heat_cool
     <base>/target_temperature/state  …/command
     <base>/current_temperature/state  <base>/current_humidity/state
     <base>/fan_mode/state  …/command                   auto | quiet | low | medium | high
     <base>/swing_mode/state  …/command                 off | vertical | horizontal | both
     <base>/preset/state  …/command                     none | eco | boost | away
     <base>/action/state                                cooling | heating | drying | idle | fan | off
   Optional extra topics per unit: power (W), energy (kWh), outdoor (°C), humidity (%), rssi (dBm), error, availability. */
const mqtt = require('mqtt');
const { Adapter, clampNum, compressorOf, CLIMATE_MODES } = require('./base');
const { trimSlashes } = require('../address');

const MODE_OUT = { cool: 'cool', heat: 'heat', dry: 'dry', fan: 'fan_only', auto: 'auto' };
const FAN_IN = { auto: 'auto', quiet: 'quiet', silent: 'quiet', diffuse: 'quiet', low: 'low', medium: 'medium', middle: 'medium', high: 'high', focus: 'high', on: 'auto' };

class MqttAdapter extends Adapter {
  constructor(settings, log, slots) {
    super('mqtt', settings, log, slots);
    this.values = Object.fromEntries(this.slots.map((s) => [s, {}]));
    this.routes = new Map();     // topic -> [slot, key]
    this.lastMode = Object.fromEntries(this.slots.map((s) => [s, 'cool']));
  }

  topicsFor(slot) {
    const u = this.settings.units[slot];
    const b = trimSlashes(u.mqttBase);
    if (!b) return {};
    const t = {
      mode: `${b}/mode/state`, target: `${b}/target_temperature/state`, current: `${b}/current_temperature/state`,
      chum: `${b}/current_humidity/state`, fan: `${b}/fan_mode/state`, swing: `${b}/swing_mode/state`,
      preset: `${b}/preset/state`, action: `${b}/action/state`,
      avail: u.mqttAvailability || `${b.split('/')[0]}/status`,
    };
    for (const [k, key] of [['power', 'mqttPower'], ['energy', 'mqttEnergy'], ['outdoor', 'mqttOutdoor'], ['humidity', 'mqttHumidity'], ['rssi', 'mqttRssi'], ['error', 'mqttError']]) if (u[key]) t[k] = u[key];
    return t;
  }

  async start() {
    const { url, username, password } = this.settings.mqtt;
    if (!url) { this.setStatus('error', 'Enter your MQTT broker URL in Settings → Connection'); return; }
    this.setStatus('connecting', 'Connecting to MQTT…');
    this.client = mqtt.connect(url, { username: username || undefined, password: password || undefined, reconnectPeriod: 5000, connectTimeout: 10000, clientId: `hitachi-remote-${Math.random().toString(16).slice(2, 8)}` });
    this.client.on('connect', () => {
      this.routes.clear();
      for (const slot of this.slots) for (const [k, topic] of Object.entries(this.topicsFor(slot))) {
        this.routes.set(topic, [...(this.routes.get(topic) || []), [slot, k]]);
      }
      const topics = [...this.routes.keys()];
      if (topics.length) this.client.subscribe(topics);
      this.setStatus('connected', `MQTT · ${url.replace(/^\w+:\/\//, '').split('/')[0]}`);
      for (const slot of this.slots) if (!this.topicsFor(slot).mode) this.publish(slot, { online: false, raw: { note: 'No MQTT base topic set for this unit' } });
    });
    this.client.on('reconnect', () => this.setStatus('connecting', 'Reconnecting to MQTT…'));
    this.client.on('error', (e) => this.setStatus('error', e.message));
    this.client.on('offline', () => this.setStatus('error', 'MQTT broker offline'));
    this.client.on('message', (topic, buf) => {
      const msg = buf.toString().trim();
      for (const [slot, key] of this.routes.get(topic) || []) {
        let val = msg;
        try { const j = JSON.parse(msg); if (j && typeof j === 'object') val = j.value ?? j.state ?? msg; } catch (e) {}
        this.values[slot][key] = val;
        this.values[slot]._seen = Date.now();
        this.emitUnit(slot);
      }
    });
  }

  emitUnit(slot) {
    const v = this.values[slot];
    const t = this.topicsFor(slot);
    const mode = String(v.mode || '').toLowerCase();
    if (CLIMATE_MODES[mode]) this.lastMode[slot] = CLIMATE_MODES[mode];
    const preset = String(v.preset || '').toLowerCase();
    const action = String(v.action || '').toLowerCase();
    const powerW = clampNum(v.power);
    const avail = v.avail === undefined ? true : String(v.avail).toLowerCase() === 'online';
    const err = v.error && !['0', 'none', 'ok', 'off', 'normal', ''].includes(String(v.error).toLowerCase()) ? String(v.error) : null;
    this.publish(slot, {
      online: avail && mode !== '',
      power: mode !== '' && mode !== 'off',
      mode: CLIMATE_MODES[mode] || this.lastMode[slot],
      target: clampNum(v.target) ?? this.state[slot].target,
      fan: FAN_IN[String(v.fan || '').toLowerCase()] || 'auto',
      swing: ['off', 'vertical', 'horizontal', 'both'].includes(String(v.swing || '').toLowerCase()) ? String(v.swing).toLowerCase() : 'off',
      eco: v.preset !== undefined ? preset === 'eco' : null,
      powerful: v.preset !== undefined ? preset === 'boost' : null,
      leaveHome: v.preset !== undefined ? preset === 'away' : null,
      goodSleep: v.preset !== undefined ? preset === 'sleep' : null,
      indoorTemp: clampNum(v.current),
      outdoorTemp: clampNum(v.outdoor),
      humidity: clampNum(v.humidity) ?? clampNum(v.chum),
      compressor: compressorOf(action, powerW),
      powerW, energyTotalKwh: clampNum(v.energy),
      errorCode: err, rssi: clampNum(v.rssi),
      features: {
        eco: v.preset !== undefined, powerful: v.preset !== undefined, leaveHome: v.preset !== undefined, goodSleep: v.preset !== undefined,
        frostWash: false, humidity: !!(t.humidity || v.chum !== undefined), outdoor: !!t.outdoor, power: !!(t.power || t.energy), filter: false,
      },
      device: { id: String(this.settings.units[slot].mqttBase || ''), name: String(this.settings.units[slot].mqttBase || '').split('/')[0] || null, model: 'ESPHome / MQTT' },
      raw: { ...v, topics: t },
    });
  }

  async stop() { this.stopped = true; if (this.client) await new Promise((r) => this.client.end(true, {}, r)); }

  pub(topic, val) {
    return new Promise((res, rej) => this.client.publish(topic, String(val), { qos: 1 }, (e) => (e ? rej(e) : res())));
  }

  async command(slot, cmd) {
    if (!this.client || !this.client.connected) throw new Error('MQTT is not connected');
    const b = trimSlashes(this.settings.units[slot].mqttBase);
    if (!b) throw new Error('No MQTT base topic set for this unit');
    if (cmd.power === false) await this.pub(`${b}/mode/command`, 'off');
    else if (cmd.mode || cmd.power === true) await this.pub(`${b}/mode/command`, MODE_OUT[cmd.mode || this.lastMode[slot]]);
    if (cmd.target !== undefined) await this.pub(`${b}/target_temperature/command`, cmd.target);
    if (cmd.fan) await this.pub(`${b}/fan_mode/command`, cmd.fan);
    if (cmd.swing) await this.pub(`${b}/swing_mode/command`, cmd.swing);
    if (cmd.eco !== undefined) await this.pub(`${b}/preset/command`, cmd.eco ? 'eco' : 'none');
    if (cmd.powerful !== undefined) await this.pub(`${b}/preset/command`, cmd.powerful ? 'boost' : 'none');
    if (cmd.leaveHome !== undefined) await this.pub(`${b}/preset/command`, cmd.leaveHome ? 'away' : 'none');
    if (cmd.goodSleep !== undefined) await this.pub(`${b}/preset/command`, cmd.goodSleep ? 'sleep' : 'none');
  }

  async test() {
    const { url, username, password } = this.settings.mqtt;
    if (!url) throw new Error('Enter an MQTT broker URL');
    const c = mqtt.connect(url, { username: username || undefined, password: password || undefined, reconnectPeriod: 0, connectTimeout: 8000 });
    const devices = new Map();
    await new Promise((res, rej) => { c.once('connect', res); c.once('error', rej); setTimeout(() => rej(new Error('MQTT connection timed out')), 9000); });
    c.subscribe('+/climate/+/mode/state');
    c.on('message', (topic) => { const base = topic.replace(/\/mode\/state$/, ''); devices.set(base, { id: base, name: base }); });
    await new Promise((r) => setTimeout(r, 2500));
    c.end(true);
    return { ok: true, devices: [...devices.values()] };
  }
}

module.exports = { MqttAdapter };
