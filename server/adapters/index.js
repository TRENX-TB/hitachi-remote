'use strict';
const log = require('../log');

function createAdapter(settings, slots) {
  switch (settings.backend) {
    case 'aircloud': return new (require('./aircloud').AirCloudAdapter)(settings, log('aircloud'), slots);
    case 'homeassistant': return new (require('./homeassistant').HomeAssistantAdapter)(settings, log('homeassistant'), slots);
    case 'esphome': return new (require('./esphome').EspHomeAdapter)(settings, log('esphome'), slots);
    case 'mqtt': return new (require('./mqtt').MqttAdapter)(settings, log('mqtt'), slots);
    case 'mock': return new (require('./mock').MockAdapter)(settings, log('mock'), slots);
    default: return new (require('./base').NoAdapter)(settings, log('units'), slots);
  }
}

module.exports = { createAdapter };
