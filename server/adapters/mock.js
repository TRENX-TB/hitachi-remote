'use strict';
/* Demo backend: two simulated Hitachi units with realistic room-temperature drift, an outdoor
   temperature that follows the season and the time of day, inverter power draw, humidity,
   filter hours and a FrostWash cycle. State survives restarts: it is saved after every command, and with the readings (db.js). */
const { Adapter } = require('./base');
const { kvGet, kvSet, kvLater } = require('../db');

const TICK_MS = 5000;
const FAN_RATE = { auto: 1.5, quiet: 0.7, low: 1.0, medium: 1.4, high: 1.9 };
const FAN_W = { auto: 28, quiet: 12, low: 18, medium: 28, high: 42 };
const RATED_W = { cool: 1150, heat: 1350, dry: 480 };
const FILTER_DUE_H = 250;
const FROSTWASH_MIN = 20;

function outdoorAt(ts) {
  const d = new Date(ts);
  const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
  const season = 11 + 7 * Math.cos((2 * Math.PI * (doy - 200)) / 365);   // ≈4 °C in Jan, ≈18 °C in Jul
  const hour = d.getHours() + d.getMinutes() / 60;
  const daily = 3.5 * Math.cos((2 * Math.PI * (hour - 15)) / 24);
  return season + daily;
}

class MockAdapter extends Adapter {
  constructor(settings, log, slots) {
    super('mock', settings, log, slots);
    this.reports = true;
    const saved = kvGet('mock.state', null);
    const now = Date.now();
    const base = (o) => ({
      power: false, mode: 'cool', target: 22, fan: 'auto', swing: 'off', eco: false, powerful: false, leaveHome: false, goodSleep: false,
      room: 20, humidity: 52, filterHours: 40, frostWashUntil: 0, frostWashLast: null, ...o,
    });
    const presets = {
      unit1: { power: true, mode: 'heat', target: 21.5, fan: 'auto', room: 19.6, humidity: 49, filterHours: 118 },
      unit2: { mode: 'heat', target: 20, fan: 'quiet', swing: 'horizontal', room: 18.2, humidity: 55, filterHours: 236, frostWashLast: now - 9 * 864e5 },
    };
    this.sim = saved || {};
    for (const s of this.slots) if (!this.sim[s]) this.sim[s] = base(presets[s] || { room: 18.5 + Math.random(), humidity: 52 });
    this.noise = Object.fromEntries(this.slots.map((s) => [s, 0]));
    this.idx = Object.fromEntries(this.slots.map((s, i) => [s, i]));
    this.last = now;
  }

  async start() {
    this.setStatus('connected', 'Demo mode');
    this.tick(true);
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }
  async stop() { this.stopped = true; clearInterval(this.timer); this.save(); }
  save() { kvSet('mock.state', this.sim); }

  tick(first) {
    const now = Date.now();
    const dtH = first ? 0 : Math.min(0.1, (now - this.last) / 3600e3);
    this.last = now;
    const out = outdoorAt(now);
    for (const slot of this.slots) {
      const u = this.sim[slot];
      // drift with no heating/cooling: towards a "house" temperature between indoors and outdoors
      const ambient = 0.3 * out + 0.7 * (this.idx[slot] % 2 ? 17.5 : 19);
      let compressorLoad = 0, fanW = 0, frost = 0;
      const mode = u.leaveHome ? 'heat' : u.mode;
      const target = u.leaveHome ? 10 : u.target;
      if (u.frostWashUntil && now < u.frostWashUntil) frost = 1;
      else if (u.frostWashUntil && now >= u.frostWashUntil) { u.frostWashUntil = 0; u.frostWashLast = now; }

      if (u.power && !frost) {
        fanW = FAN_W[u.fan] * (u.powerful ? 1.4 : 1);
        const err = u.room - target;
        let dir = 0;   // -1 cooling, +1 heating
        if (mode === 'cool' || mode === 'dry') dir = err > -0.3 ? -1 : 0;
        else if (mode === 'heat') dir = err < 0.3 ? 1 : 0;
        else if (mode === 'auto') dir = err > 0.6 ? -1 : err < -0.6 ? 1 : 0;
        if (dir) {
          const need = Math.min(1, Math.max(0.16, Math.abs(err) / 1.6));
          compressorLoad = need * (u.powerful ? 1.25 : 1) * (u.eco ? 0.72 : 1) * (u.goodSleep ? 0.85 : 1) * (mode === 'dry' ? 0.6 : 1);
          const rate = FAN_RATE[u.fan] * (u.powerful ? 1.6 : 1) * (u.eco ? 0.75 : 1) * (mode === 'dry' ? 0.4 : 1);
          u.room += dir * rate * Math.min(1, compressorLoad + 0.3) * dtH;
          // stop exactly at the target instead of overshooting
          if (dir < 0 && u.room < target - 0.25) u.room = target - 0.25;
          if (dir > 0 && u.room > target + 0.25) u.room = target + 0.25;
        }
        u.filterHours += dtH;
        if (mode === 'cool') u.humidity += (46 - u.humidity) * 0.25 * dtH;
        if (mode === 'dry') u.humidity += (40 - u.humidity) * 0.6 * dtH;
      }
      u.room += (ambient - u.room) * 0.12 * dtH;
      u.humidity += ((this.idx[slot] % 2 ? 56 : 50) - u.humidity) * 0.08 * dtH;
      this.noise[slot] = this.noise[slot] * 0.8 + (Math.random() - 0.5) * 0.06;

      const rated = RATED_W[mode === 'auto' ? (u.room > target ? 'cool' : 'heat') : mode] || 0;
      let watts = u.power ? (compressorLoad * rated + fanW + 8) : 3;
      if (frost) watts = 640;
      watts = Math.max(0, watts * (1 + (Math.random() - 0.5) * 0.04));

      this.publish(slot, {
        online: true,
        power: u.power, mode: u.mode, target: u.target, fan: u.fan, swing: u.swing,
        eco: u.eco, powerful: u.powerful, leaveHome: u.leaveHome, goodSleep: !!u.goodSleep,
        indoorTemp: Math.round((u.room + this.noise[slot]) * 10) / 10,
        outdoorTemp: Math.round(out * 10) / 10,
        humidity: Math.round(u.humidity),
        compressor: compressorLoad > 0 || frost ? 'running' : 'idle',
        powerW: Math.round(watts),
        filter: { due: u.filterHours >= FILTER_DUE_H, hours: Math.round(u.filterHours) },
        frostWash: { status: frost ? 'running' : (u.frostWashLast ? 'done' : 'idle'), lastRun: u.frostWashLast, endsAt: frost ? u.frostWashUntil : null },
        errorCode: null,
        rssi: Math.round((this.idx[slot] % 2 ? -67 : -54) + (Math.random() - 0.5) * 4),
        features: { eco: true, powerful: true, leaveHome: true, goodSleep: true, frostWash: true, humidity: true, outdoor: true, power: true, filter: true },
        limits: { min: 16, max: 32 },
        device: { id: `MOCK-${slot.toUpperCase()}`, name: `Demo ${slot}`, model: this.idx[slot] % 2 ? 'RAK-18RXE (simulated)' : 'RAK-25RXE (simulated)' },
        raw: {
          simulator: true,
          roomTemperature: Math.round(u.room * 100) / 100,
          ambientDriftTarget: Math.round(ambient * 100) / 100,
          compressorLoadPercent: Math.round(compressorLoad * 100),
          fanPowerW: Math.round(fanW),
          filterHours: Math.round(u.filterHours * 10) / 10,
          filterDueAtHours: FILTER_DUE_H,
          frostWashActive: !!frost,
        },
      });
    }
    if (!this._saveT || now - this._saveT > 60e3) { this._saveT = now; kvLater('mock.state', this.sim); }
  }

  async command(slot, cmd) {
    const u = this.sim[slot];
    for (const k of ['power', 'mode', 'target', 'fan', 'swing', 'eco', 'powerful', 'leaveHome', 'goodSleep']) if (cmd[k] !== undefined) u[k] = cmd[k];
    if (cmd.power === true) u.frostWashUntil = 0;           // turning on cancels a FrostWash cycle
    if (cmd.eco) u.powerful = false;                         // the two are mutually exclusive on Hitachi units
    if (cmd.powerful) { u.eco = false; u.goodSleep = false; }
    if (cmd.goodSleep) u.powerful = false;                  // GoodSleep runs gently, so it ends Powerful
    if (cmd.resetFilter) u.filterHours = 0;
    await new Promise((r) => setTimeout(r, 250));            // a little latency, like a real unit
    this.save();
    this.tick();
  }

  async frostWash(slot) {
    const u = this.sim[slot];
    u.power = false;
    u.frostWashUntil = Date.now() + FROSTWASH_MIN * 60e3;
    this.save();
    this.tick();
  }

  async test() {
    return { ok: true, devices: this.slots.map((s) => ({ id: `MOCK-${s.toUpperCase()}`, name: `Demo ${s}` })) };
  }
}

module.exports = { MockAdapter, outdoorAt };
