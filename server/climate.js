'use strict';
/* Room climate log: indoor temperature, humidity and outdoor temperature for each unit.
   Every minute's reading is folded into a 5-minute row (sum, count, min, max), stored in SQLite
   (/config/data.db), so averages over any period can be worked out exactly. New readings wait in memory (climate_new) and are
   saved every 10 minutes (db.js); climate_all has both, so a slot can have two rows there: one saved, one waiting. */
const { db, kvGet, kvSet, save, saveWith } = require('./db');
const { outdoorAt } = require('./adapters/mock');
const { MON, DOW, pad, ymd, parseDate, weekStart, nav, cell } = require('./period');

db.exec(`
CREATE TABLE IF NOT EXISTS climate (
  unit TEXT NOT NULL,
  ts INTEGER NOT NULL,              -- epoch seconds, start of the 5-minute slot
  t_sum REAL, t_n INTEGER NOT NULL DEFAULT 0, t_min REAL, t_max REAL,     -- indoor temperature
  h_sum REAL, h_n INTEGER NOT NULL DEFAULT 0, h_min REAL, h_max REAL,     -- humidity
  o_sum REAL, o_n INTEGER NOT NULL DEFAULT 0,                             -- outdoor temperature
  PRIMARY KEY (unit, ts)
);
CREATE INDEX IF NOT EXISTS climate_ts ON climate(ts);
`);

const SLOT = 300;
const pick = (a, b, fn) => `CASE WHEN ${b} IS NULL THEN ${a} WHEN ${a} IS NULL THEN ${b} ELSE ${fn}(${a}, ${b}) END`;
const COLS = 'unit, ts, t_sum, t_n, t_min, t_max, h_sum, h_n, h_min, h_max, o_sum, o_n';
const FOLD = `ON CONFLICT(unit, ts) DO UPDATE SET
    t_sum = COALESCE(t_sum, 0) + COALESCE(excluded.t_sum, 0), t_n = t_n + excluded.t_n,
    t_min = ${pick('t_min', 'excluded.t_min', 'MIN')}, t_max = ${pick('t_max', 'excluded.t_max', 'MAX')},
    h_sum = COALESCE(h_sum, 0) + COALESCE(excluded.h_sum, 0), h_n = h_n + excluded.h_n,
    h_min = ${pick('h_min', 'excluded.h_min', 'MIN')}, h_max = ${pick('h_max', 'excluded.h_max', 'MAX')},
    o_sum = COALESCE(o_sum, 0) + COALESCE(excluded.o_sum, 0), o_n = o_n + excluded.o_n`;
db.exec(`
CREATE TEMP TABLE climate_new (
  unit TEXT NOT NULL, ts INTEGER NOT NULL,
  t_sum REAL, t_n INTEGER NOT NULL, t_min REAL, t_max REAL, h_sum REAL, h_n INTEGER NOT NULL, h_min REAL, h_max REAL, o_sum REAL, o_n INTEGER NOT NULL,
  PRIMARY KEY (unit, ts)
);
CREATE TEMP VIEW climate_all AS SELECT ${COLS} FROM climate UNION ALL SELECT ${COLS} FROM climate_new;
`);
saveWith(`INSERT INTO climate (${COLS}) SELECT ${COLS} FROM climate_new WHERE true ${FOLD}; DELETE FROM climate_new;`);
const upsert = db.prepare(`INSERT INTO climate_new (${COLS}) VALUES (@unit, @ts, @t, @tn, @t, @t, @h, @hn, @h, @h, @o, @on) ${FOLD}`);

const num = (v) => (v === null || v === undefined || !isFinite(v) ? null : Number(v));
function sample(unit, st, now = Date.now()) {
  const t = num(st.indoorTemp), h = num(st.humidity), o = num(st.outdoorTemp);
  if (t === null && h === null && o === null) return;
  upsert.run({ unit, ts: Math.floor(now / 1000 / SLOT) * SLOT, t, tn: t === null ? 0 : 1, h, hn: h === null ? 0 : 1, o, on: o === null ? 0 : 1 });
}

/* ---------- periods (dates and titles: period.js) ---------- */
/* day: 15-minute points · week: hourly averages · month: daily averages · year: weekly averages */
function buckets(view, d) {
  const y = d.getFullYear(), mo = d.getMonth(), da = d.getDate(), B = [];
  if (view === 'day') {
    for (let i = 0; i < 96; i++) { const a = new Date(y, mo, da, 0, i * 15); B.push({ a, b: new Date(y, mo, da, 0, i * 15 + 15), lab: i % 4 ? '' : pad(i / 4), long: `${pad(a.getHours())}:${pad(a.getMinutes())}` }); }
  } else if (view === 'week') {
    const s = weekStart(d);
    for (let i = 0; i < 168; i++) { const a = new Date(s.getFullYear(), s.getMonth(), s.getDate(), i); B.push({ a, b: new Date(s.getFullYear(), s.getMonth(), s.getDate(), i + 1), lab: i % 24 ? '' : DOW[a.getDay()], long: `${DOW[a.getDay()]} ${a.getDate()} ${MON[a.getMonth()]} ${pad(a.getHours())}:00` }); }
  } else if (view === 'month') {
    const n = new Date(y, mo + 1, 0).getDate();
    for (let i = 1; i <= n; i++) { const a = new Date(y, mo, i); B.push({ a, b: new Date(y, mo, i + 1), lab: i === 1 || i % 5 === 0 ? String(i) : '', long: `${DOW[a.getDay()]} ${i} ${MON[mo]}` }); }
  } else {
    for (let i = 0; i < 53; i++) {
      const a = new Date(y, 0, 1 + i * 7), b = new Date(y, 0, 8 + i * 7);
      if (a.getFullYear() !== y) break;
      const prevMon = i ? new Date(y, 0, 1 + (i - 1) * 7).getMonth() : -1;
      B.push({ a, b: b.getFullYear() !== y ? new Date(y + 1, 0, 1) : b, lab: a.getMonth() !== prevMon ? MON[a.getMonth()][0] : '', long: `Week of ${a.getDate()} ${MON[a.getMonth()]}` });
    }
  }
  return { B, ...nav(view, d) };
}

const qRaw = db.prepare('SELECT ts, t_sum, t_n, t_min, t_max, h_sum, h_n, h_min, h_max, o_sum, o_n FROM climate_all WHERE unit = ? AND ts >= ? AND ts < ? ORDER BY ts');
const qHourly = db.prepare(`SELECT (ts / 3600) * 3600 AS ts, SUM(t_sum) t_sum, SUM(t_n) t_n, MIN(t_min) t_min, MAX(t_max) t_max,
  SUM(h_sum) h_sum, SUM(h_n) h_n, MIN(h_min) h_min, MAX(h_max) h_max, SUM(o_sum) o_sum, SUM(o_n) o_n
  FROM climate_all WHERE unit = ? AND ts >= ? AND ts < ? GROUP BY ts / 3600 ORDER BY ts`);

const lower = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));     // null: no reading yet
const higher = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
const empty = () => ({ t_sum: 0, t_n: 0, t_min: null, t_max: null, h_sum: 0, h_n: 0, h_min: null, h_max: null, o_sum: 0, o_n: 0 });
function add(x, r) {   // add the readings of a row (or of another total) to a total
  if (r.t_n) { x.t_sum += r.t_sum; x.t_n += r.t_n; x.t_min = lower(x.t_min, r.t_min); x.t_max = higher(x.t_max, r.t_max); }
  if (r.h_n) { x.h_sum += r.h_sum; x.h_n += r.h_n; x.h_min = lower(x.h_min, r.h_min); x.h_max = higher(x.h_max, r.h_max); }
  if (r.o_n) { x.o_sum += r.o_sum; x.o_n += r.o_n; }
  return x;
}
const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);
const mean = (sum, n) => (n ? r1(sum / n) : null);
const indoor = (x) => ({
  t: mean(x.t_sum, x.t_n), tMin: r1(x.t_min), tMax: r1(x.t_max),
  h: mean(x.h_sum, x.h_n), hMin: r1(x.h_min), hMax: r1(x.h_max),
});

function series(unit, view, dateStr) {
  view = ['day', 'week', 'month', 'year'].includes(view) ? view : 'day';
  const d = parseDate(dateStr);
  const { B, title, prev, next } = buckets(view, d);
  const start = +B[0].a, end = +B[B.length - 1].b, now = Date.now();
  const rows = (view === 'day' ? qRaw : qHourly).all(unit, Math.floor(start / 1000), Math.floor(end / 1000));
  const totals = B.map(empty);
  let i = 0;
  for (const r of rows) {
    const t = r.ts * 1000;
    while (i < B.length - 1 && t >= +B[i].b) i++;
    if (t >= +B[i].a && t < +B[i].b) add(totals[i], r);
  }
  return {
    unit, view, date: ymd(d), title, prev, next, canNext: end <= now, current: start <= now && now < end,
    labels: B.map((x) => x.lab), long: B.map((x) => x.long), future: B.map((x) => +x.a > now),
    points: totals.map((x) => ({ ...indoor(x), o: mean(x.o_sum, x.o_n) })),
    summary: indoor(totals.reduce(add, empty())),
    averaged: view !== 'day',
  };
}

function csv(unit, names) {
  save();
  const rows = db.prepare(`SELECT unit, ts, t_sum, t_n, t_min, t_max, h_sum, h_n, h_min, h_max, o_sum, o_n FROM climate ${unit ? 'WHERE unit = ?' : ''} ORDER BY ts, unit`).all(...(unit ? [unit] : []));
  const out = ['time_local,unit,unit_name,indoor_avg_c,indoor_min_c,indoor_max_c,humidity_avg_pct,humidity_min_pct,humidity_max_pct,outdoor_avg_c,readings'];
  const f = (v) => (v === null || v === undefined ? '' : (Math.round(v * 100) / 100).toString());
  for (const r of rows) {
    const d = new Date(r.ts * 1000);
    out.push([`${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`, r.unit, cell(names[r.unit] || r.unit),
      f(r.t_n ? r.t_sum / r.t_n : null), f(r.t_min), f(r.t_max), f(r.h_n ? r.h_sum / r.h_n : null), f(r.h_min), f(r.h_max), f(r.o_n ? r.o_sum / r.o_n : null), Math.max(r.t_n, r.h_n)].join(','));
  }
  return out.join('\n') + '\n';
}

/* Compaction: keep 5-minute detail for the last 14 days, fold anything older into one row per hour.
   Sums, counts, minimums and maximums are kept, so every average and range stays exact while the
   table stays small (about 9,000 rows per unit per year). Runs at start-up and every 6 hours, and only touches the hours that
   aren't folded yet: not the years before them. */
function compact(keepDays = 14) {
  save();
  const cutoff = Math.floor(Date.now() / 1000 / 3600) * 3600 - keepDays * 86400;
  const { n: old, first } = db.prepare('SELECT COUNT(*) n, MIN(ts) / 3600 * 3600 first FROM climate WHERE ts < ? AND ts % 3600 != 0').get(cutoff);
  if (!old) return 0;
  db.transaction(() => {
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS climate_roll AS SELECT * FROM climate WHERE 0`);
    db.prepare('DELETE FROM temp.climate_roll').run();
    db.prepare(`INSERT INTO temp.climate_roll SELECT unit, (ts / 3600) * 3600, SUM(t_sum), SUM(t_n), MIN(t_min), MAX(t_max), SUM(h_sum), SUM(h_n), MIN(h_min), MAX(h_max), SUM(o_sum), SUM(o_n)
      FROM climate WHERE ts >= ? AND ts < ? GROUP BY unit, ts / 3600`).run(first, cutoff);
    db.prepare('DELETE FROM climate WHERE ts >= ? AND ts < ?').run(first, cutoff);
    db.prepare('INSERT INTO climate SELECT * FROM temp.climate_roll').run();
  })();
  db.pragma('incremental_vacuum'); db.pragma('wal_checkpoint(TRUNCATE)');
  return old;
}
function clear() { save(); const n = db.prepare('DELETE FROM climate').run().changes; kvSet('climate.demo', false); return n; }

function stats() {
  // a slot that is partly saved counts once
  const c = db.prepare('SELECT COUNT(*) n, MIN(ts) first, SUM(MAX(t_n, h_n)) readings FROM climate').get();
  const w = db.prepare(`SELECT SUM(c.ts IS NULL) n, MIN(w.ts) first, SUM(MAX(w.t_n + IFNULL(c.t_n, 0), w.h_n + IFNULL(c.h_n, 0)) - IFNULL(MAX(c.t_n, c.h_n), 0)) readings
    FROM climate_new w LEFT JOIN climate c ON c.unit = w.unit AND c.ts = w.ts`).get();
  const first = c.first || w.first;
  return { climateRows: c.n + (w.n || 0), climateReadings: (c.readings || 0) + (w.readings || 0), climateSince: first ? first * 1000 : null };
}

/* demo history so the History tab has something to show in demo mode */
function seedDemo(days = 400) {
  if (db.prepare('SELECT COUNT(*) n FROM climate').get().n > 0) return 0;
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const now = Date.now();
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days);
  const ins = db.prepare('INSERT OR REPLACE INTO climate (unit, ts, t_sum, t_n, t_min, t_max, h_sum, h_n, h_min, h_max, o_sum, o_n) VALUES (?, ?, ?, 12, ?, ?, ?, 12, ?, ?, ?, 12)');
  let count = 0;
  const step = (t, unit, slot) => {
    const d = new Date(t), h = d.getHours() + d.getMinutes() / 60, out = outdoorAt(t);
    const occ = unit === 'unit1' ? ((h >= 6.5 && h < 9) || (h >= 17 && h < 23) ? 1 : 0) : ((h >= 21 || h < 7) ? 1 : 0);
    const free = 0.25 * out + 0.75 * (unit === 'unit1' ? 19.5 : 18.5);           // temperature with the AC off
    const set = out < 15 ? (unit === 'unit1' ? 21.5 : 20) : out > 20 ? (unit === 'unit1' ? 23 : 21) : free;
    const temp = (occ ? set + (free - set) * 0.15 : free) + Math.sin(h / 24 * Math.PI * 2 - 2) * 0.6 + (rnd() - 0.5) * 0.4;
    const hum = 48 + (out > 18 ? 6 : 0) + (unit === 'unit2' ? 5 : 0) + Math.sin(t / 864e5 * 0.7) * 6 + (occ && out > 20 ? -6 : 0) + (rnd() - 0.5) * 3;
    const spread = slot === 3600 ? 0.6 : 0.15;
    ins.run(unit, Math.floor(t / 1000), temp * 12, temp - spread * rnd(), temp + spread * rnd(), hum * 12, hum - 2 * rnd(), hum + 2 * rnd(), out * 12);
    count++;
  };
  db.transaction(() => {
    const fine = now - 2 * 864e5;
    for (let t = start.getTime(); t < fine; t += 3600e3) for (const u of ['unit1', 'unit2']) step(t, u, 3600);
    for (let t = Math.floor(fine / 300e3) * 300e3; t < now - 300e3; t += 300e3) for (const u of ['unit1', 'unit2']) step(t, u, 300);
  })();
  kvSet('climate.demo', true);
  return count;
}
function clearDemo() {
  return kvGet('climate.demo', false) ? clear() : 0;
}

const isDemo = () => kvGet('climate.demo', false);

module.exports = { isDemo, sample, series, csv, stats, seedDemo, clearDemo, compact, clear };
