/* ============================== HITACHI REMOTE ==============================
   The app's own script: the files in this folder, joined in the order they are numbered. The iOS 27 kit's script (its
   helpers and the glass engine) comes before it on the page.
   Data comes from /api/bootstrap, then live updates arrive over Server-Sent Events (/api/stream). */

Object.assign(ICONS, {
  power: { d: 'M12 3.5v8M7.1 6.6a7.5 7.5 0 1 0 9.8 0', w: 2.2 },
  snow: 'M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5M9 4.5l3 2 3-2M9 19.5l3-2 3 2M4.6 10.7l3.1-1.9-.2-3.4M19.4 13.3l-3.1 1.9.2 3.4M4.6 13.3l3.1 1.9-.2 3.4M19.4 10.7l-3.1-1.9.2-3.4',
  fan: 'M12 13.6a1.6 1.6 0 1 0 0-3.2a1.6 1.6 0 0 0 0 3.2zM12 10.4C11.3 6.4 12.4 3 15.3 3c2.8 0 3.3 3.6.6 5.4l-2.6 1.7M13.4 12.8c3.8 1.4 6.2 4.1 4.7 6.6-1.4 2.4-4.7 1-4.9-2.2l-.2-3.1M10.6 12.8c-3.1 2.6-6.6 3.4-8 .9-1.4-2.4 1.5-4.6 4.4-3.2l2.8 1.4',
  auto: 'M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18zM8.4 16.2l3.6-8.6 3.6 8.6M9.7 13.2h4.6',
  leaf: 'M5 19.5C5 11 10 5 20 4.5c.4 9.8-5.6 15-14 15.2M5 19.5L13 11.5',
  bolt: { d: 'M13.5 2.5L4.5 13.5h6.5l-1 8 9-11h-6.5z', w: 2 },
  frost: 'M12 3l1.7 4.6L18.3 9.3l-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7zM18.5 14.5l.8 2.1 2.2.8-2.2.8-.8 2.3-.8-2.3-2.2-.8 2.2-.8zM6 15.5l.6 1.4 1.4.6-1.4.6L6 19.5l-.6-1.4-1.4-.6 1.4-.6z',
  away: 'M14 3.5h4.5a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H14M9.5 16.5L14 12l-4.5-4.5M14 12H3.5',
  thermo: 'M14 14.6V5a2 2 0 0 0-4 0v9.6a4 4 0 1 0 4 0zM12 9.5v7.5',
  chart: { d: 'M5 20v-6M10 20V9M15 20v-9M20 20V5M3 20.5h18', w: 2.3 },
  calendar: 'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8.5 3v4M15.5 3v4',
  filter: 'M5 4.5h14v15H5zM5 9.5h14M5 14.5h14M9.7 4.5v15M14.3 4.5v15',
  cpu: 'M7.5 7.5h9v9h-9zM10 3.5v4M14 3.5v4M10 16.5v4M14 16.5v4M3.5 10h4M3.5 14h4M16.5 10h4M16.5 14h4',
  pencil: 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4',
  cloud: 'M7 18.5h10.5a4 4 0 0 0 .3-8A6 6 0 0 0 6.2 9.8 4.4 4.4 0 0 0 7 18.5z',
  coin: 'M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18zM15 9a3.2 3.2 0 0 0-3-1.6c-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.3-3 2.3a3.3 3.3 0 0 1-3.1-1.7M12 6v1.4M12 16.6V18',
  download: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14',
  upload: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14',
  tag: 'M12.5 3.5H19a1.5 1.5 0 0 1 1.5 1.5v6.5l-9 9-8-8zM16.5 7.5h.01',
  trash: 'M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13',
  trend: { d: 'M3.5 16.5l5-5.5 4 3.5 7.5-8.5M15 6h5v5M3.5 20.5h17', w: 2.2 },
  remote: 'M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM12 5.6a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 0 0 0-3.4zM9.8 12.5h.01M14.2 12.5h.01M9.8 15.5h.01M14.2 15.5h.01M9.8 18.5h4.4',
  swing: 'M3.5 12h17M7 8.5L3.5 12 7 15.5M17 8.5l3.5 3.5-3.5 3.5M9 5.5c1-.7 2-1 3-1s2 .3 3 1M9 18.5c1 .7 2 1 3 1s2-.3 3-1',
  more: '<circle cx="12" cy="12" r="9"/><path d="M8 12h.01M12 12h.01M16 12h.01" stroke-width="3"/>',
  cloudsun: 'M8.5 3v1.4M3.9 5.4l1 1M2.5 10h1.4M13.1 5.4l-1 1M6.2 11.8a3 3 0 0 1 5.4-3.3M9.5 20h8a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.5 1.3A2.9 2.9 0 0 0 9.5 20z',
  rain: 'M7 15h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.6 9.2 2.9 2.9 0 0 0 7 15zM8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5',
  fog: 'M7 11h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.6 5.2M4 14.5h16M6 18h12M8 21.5h8',
  storm: 'M7 14h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.6 8.2 2.9 2.9 0 0 0 7 14zM12.6 14.5l-2.2 3.5h3.2l-2.2 3.5',
  warn: 'M12 3l9.5 17h-19zM12 10v4M12 17h.01',
  silent: 'M4 9.5h3.2L12 5.5v13l-4.8-4H4zM15.5 9.5l5 5M20.5 9.5l-5 5',
  sleep: 'M19.5 14.2A7.8 7.8 0 1 1 9.8 4.5a6.2 6.2 0 0 0 9.7 9.7zM14.5 4h3.5l-3.5 4h3.5',
  timerOn: 'M12 21a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM12 9v4l2.6 2.2M9.5 2.5h5',
  timerOff: 'M12 21a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM12 9v4M9.5 2.5h5M5.8 7.2l12.4 12.4',
  fan2: { d: 'M5 19.5v-4M10 19.5v-7.5', w: 3 },
  fan3: { d: 'M5 19.5v-4M10 19.5v-7.5M15 19.5v-11', w: 3 },
  fan4: { d: 'M5 19.5v-4M10 19.5v-7.5M15 19.5v-11M20 19.5v-14.5', w: 3 },
});
const CHEV = svg('chev').replace('<svg', '<svg class="chev"');   // the arrow at the end of a row

/* ------------------------------ constants & state ------------------------------ */
let SLOTS = ['unit1', 'unit2'];   // replaced by the server's list of units at start-up
const MODE = {
  cool: { label: 'Cool', icon: 'snow', color: '#0a84ff', verb: 'Cooling' },
  heat: { label: 'Heat', icon: 'sun', color: '#ff9f0a', verb: 'Heating' },
  dry: { label: 'Dry', icon: 'drop', color: '#30b0c7', verb: 'Drying' },
  fan: { label: 'Fan', icon: 'fan', color: '#8e8e93', verb: 'Fan only' },
  auto: { label: 'Auto', icon: 'auto', color: '#30d158', verb: 'Auto' },
};
const FAN = { auto: 'Auto', quiet: 'Silent', low: 'Low', medium: 'Medium', high: 'High' };
const SWING = { off: 'Off', vertical: 'Vertical', horizontal: 'Horizontal', both: 'Both' };
const BACKEND = { mock: 'Demo', aircloud: 'airCloud', homeassistant: 'Home Assistant', mqtt: 'MQTT', esphome: 'ESPHome' };
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const S = {
  units: {}, conn: { state: 'connecting', message: '' }, settings: null, schedules: [], timers: [], log: [], summary: null, server: {},
  sel: load('sel', 'unit1'),
  en: { view: load('ev', 'day'), date: null, metric: load('em', 'kwh'), table: false, data: null, pick: null },
  cl: { view: load('cv', 'day'), date: null, metric: load('cm', 'temp'), data: null, pick: null },
};
const pend = new Proxy({}, { get: (o, k) => o[k] || (o[k] = {}) });   // per unit, optimistic values: field -> { v, until, id }
let pendSeq = 0;

/* ------------------------------ formatting ------------------------------ */
const nm = (slot) => (S.units[slot] && S.units[slot].name) || `Unit ${String(slot).replace(/\D/g, '')}`;
const unitName = (u) => (u === 'all' ? 'All units' : nm(u));
const t1 = (v) => (v == null || isNaN(v) ? '—' : `${Number(v).toFixed(1)}°`);
const tTarget = (v) => (v == null ? '—' : Number(v) % 1 ? Number(v).toFixed(1) : String(Number(v)));
const cur = () => esc((S.settings && S.settings.currency) || '£');
function money(v, dp = 2) {
  const c = cur(), n = Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return /^[A-Za-z]{2,}$|^kr$|^zł$/.test(c) ? `${n} ${c}` : `${c}${n}`;
}
function kwh(v, unit = true) {
  const n = Number(v || 0);
  const s = n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n).toLocaleString();
  return unit ? `${s} kWh` : s;
}
function watts(w) { return w == null ? '—' : w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`; }
function ago(ts) {
  if (!ts) return '—';
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 20) return 'Just now';
  if (s < 90) return '1 min ago';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}
function countdown(ms) {
  const m = Math.max(0, Math.ceil(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
const hm = (ts) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function daysText(days) {
  const k = [...days].sort().join(',');
  if (k === '0,1,2,3,4,5,6') return 'Every day';
  if (k === '1,2,3,4,5') return 'Weekdays';
  if (k === '0,6') return 'Weekends';
  return DAY_ORDER.filter((d) => days.includes(d)).map((d) => DOW[d]).join(', ');
}
function actionText(a) {
  if (!a || a.power === false) return 'Off';
  const p = ['On'];
  if (a.mode) p.push(MODE[a.mode].label);
  if (a.target != null) p.push(`${tTarget(a.target)}°`);
  if (a.fan) p.push(FAN[a.fan]);
  if (a.swing && a.swing !== 'off') p.push(`louver ${SWING[a.swing].toLowerCase()}`);
  return p.length === 1 ? 'On (last settings)' : p.join(' · ');
}
function rssiText(r) {
  if (r == null) return '—';
  const q = r >= -55 ? 'Excellent' : r >= -67 ? 'Good' : r >= -75 ? 'Fair' : 'Weak';
  return `${q} · ${r} dBm`;
}

/* On a slow connection an earlier request can be answered after a later one. asking('usage') before a request gives a
   check to make when the answer arrives: is it still the last thing that was asked for? */
const asked = {};
function asking(what) {
  const n = asked[what] = (asked[what] || 0) + 1;
  return () => asked[what] === n;
}

/* merged view: server state + optimistic local changes still in flight */
function U(slot) {
  const u = S.units[slot];
  if (!u) return null;
  const o = { ...u }, now = Date.now(), p = pend[slot];
  for (const [k, x] of Object.entries(p)) {
    if (x.done && u[k] === x.v) { delete p[k]; continue; }   // the server has caught up
    if (x.until > now) o[k] = x.v; else delete p[k];
  }
  return o;
}
