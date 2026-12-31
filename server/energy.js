'use strict';
/* Energy accounting.
   Every minute each unit is sampled. If the unit reports a cumulative kWh counter, the counter's
   increase is recorded; otherwise its power draw (measured, or estimated from its state) is
   integrated over time. kWh and cost are stored per unit per local hour; cost uses the rate that
   applied at that moment (flat or peak/off-peak). New energy waits in memory (energy_new) and is saved every 10 minutes (db.js);
   energy_all has both, so an hour can have two rows there: one saved, one waiting. */
const { db, slots, kvGet, kvSet, kvLater, save, saveWith } = require('./db');
const settings = require('./settings');
const { outdoorAt } = require('./adapters/mock');
const { MON, DOW, pad, ymd, parseDate, weekStart, nav, cell } = require('./period');

db.exec(`
CREATE TEMP TABLE energy_new (unit TEXT NOT NULL, hour INTEGER NOT NULL, kwh REAL NOT NULL, cost REAL NOT NULL, PRIMARY KEY (unit, hour));
CREATE TEMP VIEW energy_all AS SELECT unit, hour, kwh, cost FROM energy UNION ALL SELECT unit, hour, kwh, cost FROM energy_new;
`);
const ADD_UP = 'ON CONFLICT(unit, hour) DO UPDATE SET kwh = kwh + excluded.kwh, cost = cost + excluded.cost';
saveWith(`INSERT INTO energy (unit, hour, kwh, cost) SELECT unit, hour, kwh, cost FROM energy_new WHERE true ${ADD_UP}; DELETE FROM energy_new;`);
const upsert = db.prepare(`INSERT INTO energy_new (unit, hour, kwh, cost) VALUES (?, ?, ?, ?) ${ADD_UP}`);
const rowsBetween = db.prepare('SELECT unit, hour, kwh, cost FROM energy_all WHERE hour >= ? AND hour < ? ORDER BY hour');

const hourStart = (ts) => { const d = new Date(ts); d.setMinutes(0, 0, 0); return Math.floor(d.getTime() / 1000); };

function add(unit, ts, kwh) {
  if (!(kwh > 0)) return;
  upsert.run(unit, hourStart(ts), kwh, kwh * settings.rateAt(ts));
}

/* --- sampling --- */
const last = {};   // unit -> { ts }
function sample(unit, s, now = Date.now()) {
  const meta = kvGet(`energy.meta.${unit}`, {});
  let source;
  if (s.energyTotalKwh != null && isFinite(s.energyTotalKwh)) {
    source = 'meter';
    const prev = meta.counter;
    const delta = prev == null ? 0 : s.energyTotalKwh - prev;
    if (delta > 0 && delta < 60) add(unit, now, delta);       // ignore counter resets and absurd jumps
    if (prev !== s.energyTotalKwh) kvLater(`energy.meta.${unit}`, { ...meta, counter: s.energyTotalKwh });
  } else {
    const p = last[unit];
    const dt = p ? Math.min(now - p.ts, 5 * 60e3) : 0;        // never bridge long gaps (restart, outage)
    if (dt > 0 && s.watts > 0) add(unit, now - dt / 2, (s.watts * dt) / 3.6e9);
    source = s.measured ? 'measured' : 'estimated';
  }
  last[unit] = { ts: now };
  return source;
}

/* Rough inverter model, used only when a unit reports neither power nor an energy counter */
function estimateWatts(st) {
  if (!st || !st.online) return 0;
  if (!st.power) return st.frostWash && st.frostWash.status === 'running' ? 600 : 3;
  if (st.mode === 'fan') return 35;
  const err = st.indoorTemp == null ? 1.5 : st.indoorTemp - st.target;
  const want = st.mode === 'heat' ? -err : st.mode === 'cool' || st.mode === 'dry' ? err : Math.abs(err);
  if (st.compressor === 'idle' || want < -0.3) return 30;
  const load = Math.min(1, Math.max(0.18, want / 1.6)) * (st.eco ? 0.72 : 1) * (st.powerful ? 1.25 : 1);
  return Math.round(30 + load * (st.mode === 'heat' ? 1300 : st.mode === 'dry' ? 600 : 1100));
}

/* --- periods (dates and titles: period.js) --- */
function period(view, dateStr) {
  const d = parseDate(dateStr);
  const y = d.getFullYear(), mo = d.getMonth(), da = d.getDate();
  const buckets = [];
  if (view === 'day') {
    for (let h = 0; h < 24; h++) buckets.push({ start: new Date(y, mo, da, h), end: new Date(y, mo, da, h + 1), label: pad(h), long: `${pad(h)}:00–${pad(h + 1)}:00` });
  } else if (view === 'week') {
    const s = weekStart(d);
    for (let i = 0; i < 7; i++) {
      const a = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i);
      buckets.push({ start: a, end: new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1), label: DOW[a.getDay()], long: `${DOW[a.getDay()]} ${a.getDate()} ${MON[a.getMonth()]}` });
    }
  } else if (view === 'month') {
    const n = new Date(y, mo + 1, 0).getDate();
    for (let i = 1; i <= n; i++) buckets.push({ start: new Date(y, mo, i), end: new Date(y, mo, i + 1), label: String(i), long: `${DOW[new Date(y, mo, i).getDay()]} ${i} ${MON[mo]}` });
  } else {
    for (let i = 0; i < 12; i++) buckets.push({ start: new Date(y, i, 1), end: new Date(y, i + 1, 1), label: MON[i][0], long: `${MON[i]} ${y}` });
  }
  const { title, prev, next } = nav(view, d);
  return { view, date: ymd(d), title, prev, next, start: buckets[0].start, end: buckets[buckets.length - 1].end, buckets };
}

function series(view, dateStr) {
  const p = period(view, dateStr);
  const s = settings.get();
  const rows = rowsBetween.all(Math.floor(p.start / 1000), Math.floor(p.end / 1000));
  const out = {};
  for (const u of slots()) out[u] = { kwh: p.buckets.map(() => 0), cost: p.buckets.map(() => 0), offPeakKwh: 0, totalKwh: 0, totalCost: 0 };
  let i = 0;   // the bucket a row falls in; rows come in time order, so it only ever moves on
  for (const r of rows) {
    const t = r.hour * 1000, o = out[r.unit];
    while (i < p.buckets.length - 1 && t >= p.buckets[i].end.getTime()) i++;
    if (!o) continue;
    o.kwh[i] += r.kwh; o.cost[i] += r.cost; o.totalKwh += r.kwh; o.totalCost += r.cost;
    if (settings.isOffPeak(t + 1800e3, s)) o.offPeakKwh += r.kwh;
  }
  const now = Date.now();
  const daysInRange = Math.max(1, Math.min(now, p.end.getTime()) - p.start.getTime()) / 864e5;
  return {
    view: p.view, date: p.date, title: p.title, prev: p.prev, next: p.next,
    canNext: p.end.getTime() <= now,
    current: p.start.getTime() <= now && now < p.end.getTime(),
    days: Math.round(daysInRange * 10) / 10,
    labels: p.buckets.map((b) => b.label),
    long: p.buckets.map((b) => b.long),
    future: p.buckets.map((b) => b.start.getTime() > now),
    units: out,
    tariff: s.tariff, currency: s.currency,
  };
}

const sumBetween = db.prepare('SELECT unit, SUM(kwh) kwh, SUM(cost) cost FROM energy_all WHERE hour >= ? AND hour < ? GROUP BY unit');
// the whole history, so the saved rows are summed on their own first (twice as fast)
const sumAll = db.prepare(`SELECT unit, SUM(kwh) kwh, SUM(cost) cost, MIN(hour) first FROM (
  SELECT unit, SUM(kwh) kwh, SUM(cost) cost, MIN(hour) hour FROM energy GROUP BY unit UNION ALL SELECT unit, kwh, cost, hour FROM energy_new) GROUP BY unit`);
function perUnit(rows) {   // kWh and cost of every unit, and of all of them together
  const o = { total: { kwh: 0, cost: 0 } };
  for (const u of slots()) o[u] = { kwh: 0, cost: 0 };
  for (const r of rows) if (o[r.unit]) { o[r.unit] = { kwh: r.kwh || 0, cost: r.cost || 0 }; o.total.kwh += r.kwh || 0; o.total.cost += r.cost || 0; }
  return o;
}
const since = (day) => perUnit(sumBetween.all(Math.floor(day / 1000), Math.floor(Date.now() / 1000) + 86400));
const today = () => since(parseDate());   // on its own: every live update needs it, and the all-time total reads the whole history
function summary() {
  const t0 = parseDate();
  const all = sumAll.all();
  const first = all.reduce((m, r) => (r.first && (!m || r.first < m) ? r.first : m), null);
  return {
    today: since(t0),
    month: since(new Date(t0.getFullYear(), t0.getMonth(), 1)),
    all: { ...perUnit(all), since: first ? first * 1000 : null },
    currency: settings.get().currency,
  };
}

function recalculateCosts() {
  save();
  const s = settings.get();
  const rows = db.prepare('SELECT unit, hour, kwh FROM energy').all();
  const upd = db.prepare('UPDATE energy SET cost = ? WHERE unit = ? AND hour = ?');
  db.transaction(() => { for (const r of rows) upd.run(r.kwh * settings.rateAt(r.hour * 1000 + 1800e3, s), r.unit, r.hour); })();
  return rows.length;
}

function csv(names, unit) {
  save();
  const rows = db.prepare(`SELECT unit, hour, kwh, cost FROM energy ${unit ? 'WHERE unit = ?' : ''} ORDER BY hour, unit`).all(...(unit ? [unit] : []));
  const lines = ['hour_start_local,unit,unit_name,kwh,cost'];
  for (const r of rows) {
    const d = new Date(r.hour * 1000);
    const ts = `${ymd(d)} ${pad(d.getHours())}:00`;
    lines.push(`${ts},${r.unit},${cell(names[r.unit] || r.unit)},${r.kwh.toFixed(4)},${r.cost.toFixed(4)}`);
  }
  return lines.join('\n') + '\n';
}

/* Demo history so the graphs have something to show on a fresh install in mock mode */
function seedDemoHistory(days = 400) {
  const n = db.prepare('SELECT COUNT(*) n FROM energy').get().n;
  if (n > 0) return 0;
  let seed = 20260101;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const s = settings.get();
  const now = Date.now();
  const startDay = new Date(); startDay.setHours(0, 0, 0, 0); startDay.setDate(startDay.getDate() - days);
  const ins = db.prepare('INSERT INTO energy (unit, hour, kwh, cost) VALUES (?, ?, ?, ?)');
  let count = 0;
  db.transaction(() => {
    for (let t = startDay.getTime(); t < now - 3600e3; t += 3600e3) {
      const d = new Date(t), h = d.getHours(), wk = d.getDay() === 0 || d.getDay() === 6;
      const out = outdoorAt(t + 1800e3);
      const heat = Math.max(0, Math.min(1, (15 - out) / 11)), cool = Math.max(0, Math.min(1, (out - 19) / 6));
      const occ = {
        unit1: wk ? (h >= 8 && h <= 22 ? 1 : 0) : ((h >= 6 && h <= 8) || (h >= 17 && h <= 22) ? 1 : 0),
        unit2: (h >= 21 || h <= 6) ? (h >= 1 && h <= 4 ? 0.45 : 1) : 0,
      };
      for (const u of ['unit1', 'unit2']) {
        const size = u === 'unit1' ? 1 : 0.7;
        const active = occ[u] * (rnd() < 0.88 ? 1 : 0);
        let kwh = 0.003 + active * size * (heat * 0.95 + cool * 0.85) * (0.55 + 0.7 * rnd());
        if (active && heat + cool < 0.05) kwh += rnd() < 0.15 ? 0.05 : 0;
        ins.run(u, Math.floor(t / 1000), kwh, kwh * settings.rateAt(t + 1800e3, s));
        count++;
      }
    }
  })();
  kvSet('energy.demo', true);
  return count;
}

/* Demo usage must not mix with real readings: wipe it the first time a real connection is used */
function clearDemoHistory() {
  if (!kvGet('energy.demo', false)) return 0;
  const n = clear();
  kvSet('energy.demo', false);
  return n;
}
function clear() {
  save();
  const n = db.prepare('DELETE FROM energy').run().changes;
  db.prepare("DELETE FROM kv WHERE key LIKE 'energy.meta.%'").run();
  return n;
}
/* how many hours are stored, and since when */
function stats() {
  const { n, first } = db.prepare(`SELECT (SELECT COUNT(*) FROM energy) + (SELECT COUNT(*) FROM energy_new w WHERE NOT EXISTS (SELECT 1 FROM energy e WHERE e.unit = w.unit AND e.hour = w.hour)) n,
    (SELECT MIN(hour) FROM energy_all) first`).get();
  return { energyHours: n, energySince: first ? first * 1000 : null };
}

const isDemo = () => kvGet('energy.demo', false);

module.exports = { isDemo, clearDemoHistory, clear, stats, sample, estimateWatts, series, today, summary, recalculateCosts, csv, seedDemoHistory };
