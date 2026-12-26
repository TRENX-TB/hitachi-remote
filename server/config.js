'use strict';
/* Environment configuration. The connection, units, weather and rates can also be changed in the app and then win
   over these. */
const path = require('path');
const { trimSlashes } = require('./address');

const env = process.env;
const bool = (v, d = false) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const num = (v, d) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));
const str = (v, d = '') => (v === undefined ? d : String(v));
const list = (v) => str(v).split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

const unitEnv = (n) => ({
  // ESPHome by IP
  ip: str(env[`UNIT${n}_IP`]),
  esphomeClimate: str(env[`UNIT${n}_ESPHOME_CLIMATE`]),
  // airCloud
  aircloudId: str(env[`UNIT${n}_AIRCLOUD_ID`]),
  // Home Assistant entity ids
  climate: str(env[`UNIT${n}_HA_CLIMATE`]),
  power: str(env[`UNIT${n}_HA_POWER`]),
  energy: str(env[`UNIT${n}_HA_ENERGY`]),
  outdoor: str(env[`UNIT${n}_HA_OUTDOOR`]),
  humidity: str(env[`UNIT${n}_HA_HUMIDITY`]),
  filter: str(env[`UNIT${n}_HA_FILTER`]),
  error: str(env[`UNIT${n}_HA_ERROR`]),
  rssi: str(env[`UNIT${n}_HA_RSSI`]),
  frostwash: str(env[`UNIT${n}_HA_FROSTWASH`]),
  // MQTT / ESPHome
  mqttBase: str(env[`UNIT${n}_MQTT_BASE`]),
  mqttPower: str(env[`UNIT${n}_MQTT_POWER`]),
  mqttEnergy: str(env[`UNIT${n}_MQTT_ENERGY`]),
  mqttOutdoor: str(env[`UNIT${n}_MQTT_OUTDOOR`]),
  mqttHumidity: str(env[`UNIT${n}_MQTT_HUMIDITY`]),
  mqttRssi: str(env[`UNIT${n}_MQTT_RSSI`]),
  mqttError: str(env[`UNIT${n}_MQTT_ERROR`]),
  mqttAvailability: str(env[`UNIT${n}_MQTT_AVAILABILITY`]),
});

/* The port. On a network of its own (Unraid's br0) or on the host's, port mappings do nothing: Unraid then passes its "Web UI Port"
   in TCP_PORT_<port in the container>. The app answers there as well as on its own port, so either address works. */
const PORT = 24726, OLD_PORT = 3000;   // 24726: A-I-R-C-O on a phone's keys. 3000 was the port before 1.6
const validPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;
const ownPort = validPort(Number(env.PORT)) ? Number(env.PORT) : PORT;
const unraidPorts = [ownPort, PORT, OLD_PORT].map((p) => Number(env[`TCP_PORT_${p}`])).filter(validPort);

const config = {
  version: require('../package.json').version,
  ports: [...new Set([ownPort, ...unraidPorts])],
  oldPort: env.PORT ? null : OLD_PORT,           // an install from before 1.6 may still have it mapped (index.js)
  configDir: path.resolve(str(env.CONFIG_DIR, '/config')),
  tz: str(env.TZ, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  mockMode: bool(env.MOCK_MODE, false),           // containers from before 1.6: start in the demo, until the app's own switch is used
  // who may use the app (security.js)
  login: { username: str(env.APP_USERNAME) || 'admin', password: str(env.APP_PASSWORD) },
  allowedHosts: list(env.ALLOWED_HOSTS),
  frameAncestors: str(env.FRAME_ANCESTORS).replace(/[;,]+/g, ' ').trim(),
  trustProxy: num(env.TRUST_PROXY, 0),            // how many reverse proxies stand in front of the app
  // Default backend when nothing has been saved from the UI: mock | esphome | aircloud | homeassistant | mqtt
  backend: str(env.BACKEND, '').toLowerCase(),
  updateUrl: str(env.UPDATE_URL) || 'https://raw.githubusercontent.com/TRENX-TB/hitachi-remote/main',
  pollSeconds: Math.max(5, num(env.POLL_INTERVAL, 30)),
  aircloud: {
    email: str(env.AIRCLOUD_EMAIL),
    password: str(env.AIRCLOUD_PASSWORD),
    api: str(env.AIRCLOUD_API, 'https://api-global-prod.aircloudhome.com/'),
    wss: str(env.AIRCLOUD_WSS, 'wss://notification-global-prod.aircloudhome.com/rac-notifications/websocket'),
  },
  ha: {
    url: trimSlashes(str(env.HA_URL)),
    token: str(env.HA_TOKEN),
  },
  weather: {
    mode: str(env.WEATHER_MODE) || 'fallback',     // off | fallback (only when a unit doesn't report it) | always
    lat: str(env.WEATHER_LAT), lon: str(env.WEATHER_LON), place: str(env.WEATHER_PLACE),
  },
  esphome: {
    username: str(env.ESPHOME_USERNAME),
    password: str(env.ESPHOME_PASSWORD),
    subnet: str(env.ESPHOME_SUBNET),
  },
  mqtt: {
    url: str(env.MQTT_URL),
    username: str(env.MQTT_USERNAME),
    password: str(env.MQTT_PASSWORD),
  },
  units: { unit1: unitEnv(1), unit2: unitEnv(2) },
  defaults: {
    unit1Name: str(env.UNIT1_NAME, 'Living Room AC'),
    unit2Name: str(env.UNIT2_NAME, 'Master Bedroom AC'),
    currency: str(env.CURRENCY, '£'),
    rate: num(env.RATE_PER_KWH, 0.245),
  },
};

module.exports = config;
