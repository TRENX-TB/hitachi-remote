'use strict';
/* Makes public/world-map.json: the coastlines, the time zones' cities, and which zone each part of the land is in.
   Only needed when one of them changes. The sources, none of them part of the app:
     npm pack world-atlas@2             land-110m.json and countries-110m.json: Natural Earth, public domain
     npm pack i18n-iso-countries@7      codes.json: ISO country numbers and letters
     /usr/share/zoneinfo/zone.tab       the time zone database, public domain
     node make.js <world-atlas folder> <codes.json> <zone.tab> > ../../public/world-map.json */
const fs = require('fs'), path = require('path');
const [, , atlas, codesFile, zoneFile] = process.argv, json = (f) => JSON.parse(fs.readFileSync(f));

/* TopoJSON: polygons as lists of rings of [lon, lat] */
function shapes(topo, name) {
  const { scale: [kx, ky], translate: [tx, ty] } = topo.transform;
  const arcs = topo.arcs.map((a) => { let x = 0, y = 0; return a.map(([dx, dy]) => [(x += dx) * kx + tx, (y += dy) * ky + ty]); });
  const ring = (list) => list.flatMap((i, n) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return n ? a.slice(1) : a; });
  return topo.objects[name].geometries.map((g) => ({ id: g.id, polygons: (g.type === 'Polygon' ? [g.arcs] : g.arcs).map((p) => p.map(ring)) }));
}
// one unit is a tenth of a degree: x from 0 (180° W) to 3600, y from 0 (84° N) to 1400 (56° S)
const at = ([lon, lat]) => [Math.round((lon + 180) * 10), Math.round((84 - lat) * 10)];

/* a shape that crosses the date line is followed past the map's edge (turn: once round the world), and used once at either side */
const follow = (ring, turn) => { let shift = 0, last = null; return ring.map(([x, y]) => { if (last !== null && Math.abs(x - last) > turn / 2) shift += x < last ? turn : -turn; last = x; return [x + shift, y]; }); };
const outline = (ring) => {
  const pts = follow(ring.map(at), 3600);
  const draw = (off) => {
    let [px, py] = pts[0], out = `M${px + off} ${py}l`;
    for (const [x, y] of pts.slice(1)) {
      const dx = x - px, dy = y - py;
      if (Math.abs(dx) + Math.abs(dy) < 6) continue;
      out += `${out.endsWith('l') || dx < 0 ? '' : ' '}${dx}${dy < 0 ? '' : ' '}${dy}`; [px, py] = [x, y];
    }
    return `${out}z`;
  };
  const xs = pts.map((p) => p[0]);
  return draw(0) + (Math.max(...xs) > 3600 ? draw(-3600) : '') + (Math.min(...xs) < 0 ? draw(3600) : '');
};
const coast = shapes(json(path.join(atlas, 'land-110m.json')), 'land').flatMap((s) => s.polygons.flat()).filter((r) => r.some(([, lat]) => lat > -56)).map(outline).join('');

const angle = (s, wide) => { const d = s.slice(1), n = Number(d.slice(0, wide)) + Number(d.slice(wide, wide + 2)) / 60 + Number(d.slice(wide + 2) || 0) / 3600; return s[0] === '-' ? -n : n; };
// the file lists a country's most populous zone first; time: its clock in winter and in summer
const time = (name) => [1, 7].map((m) => new Date(Date.UTC(2026, m - 1, 15)).toLocaleString('en', { timeZone: name })).join();
const zones = fs.readFileSync(zoneFile, 'utf8').split('\n').filter((l) => l && l[0] !== '#').map((l, order) => {
  const [cc, pos, name] = l.split('\t'), [, lat, lon] = /^([+-]\d+)([+-]\d+)$/.exec(pos);
  return { cc, name, order, time: time(name), lat: angle(lat, 2), lon: angle(lon, 3) };
}).sort((a, b) => (a.name < b.name ? -1 : 1));

/* More places in countries with several zones: the zones' own cities alone would give Seattle to Boise, and Dallas to Detroit.
   (All of China keeps Beijing's time; Asia/Urumqi is only offered as a city.) */
const MORE = Object.entries({
  'America/Los_Angeles': 'US 47.6 -122.3, 45.5 -122.7, 47.7 -117.4, 46.6 -120.5, 44.1 -121.3, 42.3 -122.9, 39.5 -119.8, 40.8 -115.8, 39.2 -114.9, 36.2 -115.1, 40.6 -122.4, 37.8 -122.4, 46.4 -117',
  'America/Denver': 'US 45.8 -108.5, 46.9 -114, 47.5 -111.3, 48.2 -106.6, 44.1 -103.2, 42.9 -106.3, 41.1 -104.8, 42.9 -112.4, 40.8 -111.9, 37.1 -113.6, 39.1 -108.6, 35.1 -106.6, 36.7 -108.2, 32.3 -106.8, 31.8 -106.4, 33.4 -104.5, 34.4 -103.2, 38.3 -104.6, 41.9 -103.7',
  'America/Phoenix': 'US 32.2 -110.9, 35.2 -111.6, 32.7 -114.6, 34.5 -109.4',
  'America/Chicago': 'US 45 -93.3, 46.8 -92.1, 46.9 -96.8, 48.2 -101.3, 46.8 -100.8, 43.5 -96.7, 44.4 -100.3, 41.3 -96, 41.1 -100.8, 39.1 -94.6, 37.7 -97.3, 37.8 -100, 38.9 -99.3, 35.5 -97.5, 36.7 -101.5, 35.2 -101.8, 33.6 -101.8, 31.8 -102.4, 32.8 -96.8, 29.8 -95.4, 27.8 -97.4, 25.9 -97.5, 29.4 -100.9, 30 -90, 32.5 -93.7, 34.7 -92.3, 35.1 -90, 36.2 -86.8, 33.5 -86.8, 31.2 -85.4, 30.4 -86.6, 30.4 -89, 38.6 -90.2, 37 -88.6, 38 -87.6, 41.6 -90.6, 43 -87.9, 44.5 -88',
  'America/New_York': 'US 42.4 -71.1, 44.8 -68.8, 42.9 -78.9, 40.4 -80, 41.5 -81.7, 40 -83, 39.1 -84.5, 37.5 -77.4, 36 -83.9, 35 -85.3, 35.2 -80.8, 33.7 -84.4, 32.5 -84.9, 32.1 -81.1, 30.4 -84.3, 28 -82.5, 25.8 -80.2, 46.5 -84.3, 45.8 -84.7',
  'America/Vancouver': 'CA 49.9 -119.5, 53.9 -122.7, 50.7 -120.3, 54.3 -130.3, 51 -118.2, 55 -127.5', 'America/Edmonton': 'CA 51 -114.1, 49.7 -112.8, 50 -110.7, 55.2 -118.8, 56.7 -111.4, 49.5 -115.8', 'America/Regina': 'CA 52.1 -106.7, 53.2 -105.8, 50.3 -107.8', 'America/Winnipeg': 'CA 49.8 -99.9, 55.7 -97.9, 48.8 -93.4',
  'America/Toronto': 'CA 45.4 -75.7, 46.8 -71.2, 48.4 -71.1, 48.4 -68.5, 50.2 -66.4, 46.5 -81, 48.5 -81.3, 48.4 -89.2, 53.8 -77.6', 'America/Halifax': 'CA 45.3 -66.1, 46 -66.6, 46.2 -60, 46.2 -63.1',
  'America/Tijuana': 'MX 32.6 -115.5, 30.5 -115.9', 'America/Mexico_City': 'MX 20.7 -103.3, 28.6 -106.1, 25.7 -100.3, 24 -104.7, 17 -96.7, 16.8 -93.1',
  'America/Sao_Paulo': 'BR -22.9 -43.2, -19.9 -43.9, -15.8 -47.9, -16.7 -49.3, -18.9 -48.3, -25.4 -49.3, -23.3 -51.2, -30 -51.2, -14.9 -40.8, -17.8 -50.9', 'America/Cuiaba': 'BR -16.5 -54.6, -11.9 -55.5', 'America/Manaus': 'BR -8.8 -63.9', 'America/Belem': 'BR -5.4 -49.1, -10.2 -48.3', 'America/Campo_Grande': 'BR -22.2 -54.8, -20.8 -51.9',
  'Europe/Moscow': 'RU 55.8 49.1, 56.3 44, 58.6 49.7, 53.2 45, 52.7 41.4, 47.2 39.7, 45 39, 43 47.5, 59.9 30.3, 69 33.1, 64.5 40.5, 61.7 50.8, 54.2 45.2, 67.6 63', 'Asia/Yekaterinburg': 'RU 55.2 61.4, 58 56.3, 54.7 56, 57.2 65.5, 61.3 73.4, 51.8 55.1, 66.5 66.6', 'Asia/Krasnoyarsk': 'RU 69.3 88.2, 53.7 91.4, 51.7 94.4', 'Asia/Irkutsk': 'RU 51.8 107.6, 56.1 101.6', 'Asia/Yakutsk': 'RU 52 113.5, 50.3 127.5', 'Asia/Vladivostok': 'RU 48.5 135.1, 50.6 137, 53.1 140.7',
  'Australia/Darwin': 'AU -23.7 133.9, -14.5 132.3, -19.6 134.2', 'Australia/Perth': 'AU -18 122.2, -20.3 118.6, -15.8 128.7, -30.7 121.5, -33.9 121.9, -26.6 118.5', 'Australia/Brisbane': 'AU -16.9 145.8, -19.3 146.8, -20.7 139.5, -23.4 144.3, -27.4 141.8, -23.4 150.5, -28 153.4, -26.4 146.2', 'Australia/Adelaide': 'AU -32.5 137.8, -29 134.8, -37.8 140.8, -34.2 140.7, -31.5 131.8', 'Australia/Sydney': 'AU -30.1 145.9, -28.8 153.3, -29.5 149.8, -36.1 146.9, -34.2 142.2, -29.4 142',
  'Africa/Lubumbashi': 'CD 0.5 25.2, -1.7 29.2, -5.9 22.4, -6.1 23.6, 2.8 27.6', 'Africa/Kinshasa': 'CD -5 18.8, 0 18.3, 3.3 19.8', 'Asia/Jakarta': 'ID -7.3 112.7, 3.6 98.7, -3 104.8, -5.4 105.3', 'Asia/Makassar': 'ID -8.7 115.2, 1.5 124.8, -10.2 123.6, -3.3 114.6, -0.5 117.1', 'Asia/Jayapura': 'ID -3.7 128.2, -0.9 131.3', 'Europe/Kyiv': 'UA 46.5 30.7, 47.1 37.5, 47.8 35.2',
}).flatMap(([name, list]) => { const base = zones.find((z) => z.name === name); return list.slice(3).split(',').map((p) => { const [lat, lon] = p.trim().split(' ').map(Number); return { ...base, cc: list.slice(0, 2), lat, lon, order: -1 }; }); });

/* Every square of half a degree of land: the nearest of its own country's cities, or the country's main one if that keeps the same time.
   Coasts reach four squares out to sea, for places on the shore. Runs of the same zone, from the top left: <zone><how many>, the zone as
   two base 36 digits (- for sea), then the number, in base 36 too */
const letters = Object.fromEntries(json(codesFile).map(([two, , number]) => [number, two]));
const countries = shapes(json(path.join(atlas, 'countries-110m.json')), 'countries').map((c) => ({ polygons: c.polygons.map((p) => p.map((ring) => follow(ring, 360))), own: [...zones, ...MORE].filter((z) => z.cc === letters[c.id] && z.name !== 'Asia/Urumqi') })).filter((c) => c.own.length);
const inside = (rings, x, y) => { let odd = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd; return odd; };
const W = 720, H = 280;
let grid = Array.from({ length: W * H }, (_, i) => {
  const lon = (i % W) / 2 - 179.75, lat = 83.75 - Math.floor(i / W) / 2, c = countries.find((x) => x.polygons.some((p) => [lon, lon + 360, lon - 360].some((l) => inside(p, l, lat))));
  if (!c) return null;
  const far = (z) => { let d = Math.abs(z.lon - lon); d = Math.min(d, 360 - d) * Math.cos(lat * Math.PI / 180); return d * d + (z.lat - lat) ** 2; };
  const near = c.own.reduce((a, b) => (far(b) < far(a) ? b : a));
  return c.own.filter((z) => z.order >= 0).reduce((a, b) => (b.time === near.time && (!a || b.order < a.order) ? b : a), null);
});
for (let k = 0; k < 4; k++) grid = grid.map((z, i) => z || [i - 1, i + 1, i - W, i + W].map((j) => grid[j]).find(Boolean) || null);
const runs = [];
for (const z of grid) { const k = z ? zones.indexOf(z).toString(36).padStart(2, '0') : '-', last = runs.at(-1); if (last && last.k === k) last.n++; else runs.push({ k, n: 1 }); }

process.stdout.write(`${JSON.stringify({
  about: 'Made by tools/world-map/make.js. Coastlines and countries: Natural Earth. Cities: the time zone database. Both public domain.',
  land: coast, zones: zones.map((z) => [z.name, ...at([z.lon, z.lat])]), grid: runs.map((r) => r.k + r.n.toString(36)).join(' '),
})}\n`);
