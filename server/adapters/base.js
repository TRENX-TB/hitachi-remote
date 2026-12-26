'use strict';
/* Every backend turns its device data into this one normalised shape, so the rest of the app
   (UI, scheduler, energy tracking) never needs to know where the data came from.

   {
     online, power, mode: cool|heat|dry|fan|auto, target, fan: auto|quiet|low|medium|high,
     swing: off|vertical|horizontal|both, eco, powerful, leaveHome, goodSleep,
     indoorTemp, outdoorTemp, humidity, compressor: running|idle|null, powerW, energyTotalKwh,
     filter: { due, hours }, frostWash: { status: idle|running|done|null, lastRun },
     errorCode, rssi,
     features: { eco, powerful, leaveHome, goodSleep, frostWash, humidity, outdoor, power, filter, modes[], fans[], swings[] },
     limits: { min, max }, device: { id, name, model }, raw: {…everything the unit reported…}
   } */
const EventEmitter = require('events');

const MODES = ['cool', 'heat', 'dry', 'fan', 'auto'];
const FANS = ['auto', 'quiet', 'low', 'medium', 'high'];
const SWINGS = ['off', 'vertical', 'horizontal', 'both'];
/* the words a Home Assistant climate entity uses (ESPHome and MQTT use the same ones): its modes, and its action, which
   says whether the compressor is working (without one, the power it draws does) */
const CLIMATE_MODES = { cool: 'cool', heat: 'heat', dry: 'dry', fan_only: 'fan', auto: 'auto', heat_cool: 'auto' };
function compressorOf(action, powerW = null) {
  if (action) return ['cooling', 'heating', 'drying'].includes(action) ? 'running' : 'idle';
  return powerW === null ? null : powerW > 120 ? 'running' : 'idle';
}

function blankState() {
  return {
    online: false, power: false, mode: 'cool', target: 22, fan: 'auto', swing: 'off',
    eco: false, powerful: false, leaveHome: false, goodSleep: false,
    indoorTemp: null, outdoorTemp: null, humidity: null, compressor: null, powerW: null, energyTotalKwh: null,
    filter: { due: null, hours: null }, frostWash: { status: null, lastRun: null },
    errorCode: null, rssi: null,
    features: { eco: false, powerful: false, leaveHome: false, goodSleep: false, frostWash: false, humidity: false, outdoor: false, power: false, filter: false, modes: MODES, fans: FANS, swings: SWINGS },
    limits: { min: 16, max: 32 },
    device: { id: null, name: null, model: null },
    raw: {},
  };
}

class Adapter extends EventEmitter {
  constructor(name, settings, log, slots = ['unit1', 'unit2']) {
    super();
    this.name = name;
    this.settings = { ...settings, units: { ...settings.units } };
    for (const s of slots) this.settings.units[s] = this.settings.units[s] || {};
    this.log = log;
    this.slots = slots;
    this.reports = false;   // true: the service itself says whether a unit is on (reach.js)
    this.state = Object.fromEntries(slots.map((s) => [s, blankState()]));
    this.status = { state: 'connecting', message: 'Starting…' };
    this.stopped = false;
  }
  setStatus(state, message = '') {
    if (this.status.state === state && this.status.message === message) return;
    this.status = { state, message };
    this.emit('status', this.status);
  }
  publish(slot, patch) {
    const cur = this.state[slot];
    const next = { ...cur, ...patch };
    for (const k of ['filter', 'frostWash', 'features', 'limits', 'device']) if (patch[k]) next[k] = { ...cur[k], ...patch[k] };
    this.state[slot] = next;
    this.emit('state', slot, next);
  }
  async start() {}
  async stop() { this.stopped = true; }
  async command() { throw new Error('Not supported by this connection'); }
  async frostWash() { throw new Error('FrostWash is not available on this connection'); }
  async test() { return { ok: true, devices: [] }; }
}

/* nothing chosen yet */
class NoAdapter extends Adapter {
  constructor(settings, log, slots) { super('none', settings, log, slots); }
  async start() {
    this.setStatus('error', 'Choose a connection under More → Connection');
    for (const slot of this.slots) this.publish(slot, { online: false });
  }
  async command() { throw new Error('Choose a connection first, under More → Connection'); }
  async test() { throw new Error('Choose a connection first'); }
}

const lc = (v) => String(v ?? '').toLowerCase();
const clampNum = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

module.exports = { Adapter, NoAdapter, MODES, FANS, SWINGS, CLIMATE_MODES, compressorOf, lc, clampNum };
