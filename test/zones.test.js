'use strict';
/* The time zone map: a tap on a city gives that city's time. (The map's own script, run without a page.) */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (...f) => fs.readFileSync(path.join(__dirname, '..', ...f), 'utf8');
const picker = read('web', 'src', 'js', '15-time-zone.js'), file = read('public', 'world-map.json');
const { loadWorld, zoneAt } = new Function('api', 'S', `${picker.slice(0, picker.indexOf('/* draws the picker'))}\nreturn { loadWorld, zoneAt };`)(async () => JSON.parse(file), { server: {} });
const offsets = (z) => ['2026-01-15T12:00Z', '2026-07-15T12:00Z'].map((d) => new Intl.DateTimeFormat('en', { timeZone: z, timeZoneName: 'longOffset' }).formatToParts(new Date(d)).find((p) => p.type === 'timeZoneName').value).join();

test('every zone on the map is a real one', () => {
  for (const [name, x, y] of JSON.parse(file).zones) { assert.ok(offsets(name), name); assert.ok(x >= 0 && x <= 3600 && Number.isFinite(y), name); }
});
test('a tap on a city gives its time', async () => {
  const world = await loadWorld();
  const CITIES = { 'Europe/London': [[53.5, -2.2], [55.9, -4.2], [50.7, -3.5]], 'Europe/Dublin': [[51.9, -8.5]], 'Europe/Paris': [[43.3, 5.4], [48.6, 7.7]], 'Europe/Madrid': [[41.4, 2.2], [37.4, -6]], 'Europe/Lisbon': [[41.1, -8.6]], 'Europe/Berlin': [[48.1, 11.6], [53.5, 10]], 'Europe/Rome': [[45.5, 9.2], [38.1, 13.4]], 'Europe/Warsaw': [[50, 19.9]], 'Europe/Athens': [[40.6, 22.9]], 'Europe/Istanbul': [[39.9, 32.9], [37, 35.3]], 'Europe/Helsinki': [[65, 25.5]], 'Europe/Kyiv': [[49.8, 24], [50, 36.2]],
    'Asia/Kolkata': [[19.1, 72.9], [28.6, 77.2], [13.1, 80.3], [12.9, 77.6]], 'Asia/Karachi': [[31.5, 74.3]], 'Asia/Shanghai': [[39.9, 116.4], [30.6, 104], [23.1, 113.3]], 'Asia/Tokyo': [[43, 141.3], [33.6, 130.4]], 'Asia/Riyadh': [[21.5, 39.2]], 'Asia/Tehran': [[32.7, 51.7]], 'Asia/Bangkok': [[18.8, 99]], 'Asia/Manila': [[7.1, 125.6]],
    'America/New_York': [[42.4, -71.1], [33.7, -84.4], [25.8, -80.2]], 'America/Chicago': [[29.8, -95.4], [45, -93.3]], 'America/Denver': [[40.8, -111.9]], 'America/Los_Angeles': [[47.6, -122.3], [37.8, -122.4]], 'America/Phoenix': [[33.4, -112]], 'America/Toronto': [[45.5, -73.6]], 'America/Vancouver': [[49.3, -123.1]], 'America/Mexico_City': [[20.7, -103.3]], 'America/Sao_Paulo': [[-22.9, -43.2], [-15.8, -47.9]], 'America/Argentina/Buenos_Aires': [[-31.4, -64.2]], 'America/Bogota': [[6.2, -75.6]],
    'Africa/Johannesburg': [[-33.9, 18.4]], 'Africa/Cairo': [[31.2, 29.9]], 'Africa/Lagos': [[9.1, 7.4]], 'Africa/Nairobi': [[-4, 39.6]], 'Australia/Sydney': [[-37.8, 145], [-33.9, 151.2]], 'Australia/Brisbane': [[-16.9, 145.8]], 'Australia/Perth': [[-31.9, 115.9]], 'Australia/Adelaide': [[-34.9, 138.6]], 'Pacific/Auckland': [[-43.5, 172.6]], 'Pacific/Honolulu': [[21.3, -157.9]] };
  for (const [want, places] of Object.entries(CITIES)) for (const [lat, lon] of places) { const got = zoneAt(world, (lon + 180) * 10, (84 - lat) * 10); assert.equal(offsets(got), offsets(want), `${lat}, ${lon}: ${got}, not ${want}`); }
});
