'use strict';
/* Outdoor weather from Open-Meteo (free, no account or key): the current temperature for a place picked in
   the app. Used for a unit's outdoor temperature when the unit doesn't report one ("fallback"), or always
   ("always"). Refreshed every 15 minutes. */
const settings = require('./settings');
const log = require('./log')('weather');

const MODES = ['off', 'fallback', 'always'];
const API = process.env.WEATHER_API_URL || 'https://api.open-meteo.com';            // overridable for testing
const GEO = process.env.WEATHER_GEO_URL || 'https://geocoding-api.open-meteo.com';
const CODES = [[0, 'Clear'], [1, 'Mainly clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'],
  [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunderstorms']];
const describe = (c) => (c == null ? null : (CODES.find(([max]) => c <= max) || [0, 'Unknown'])[1]);

let cur = null, forecast = null, timer = null, onChange = () => {}, lastErr = null;

/* the next 24 hours and the next 7 days, in the place's own local time (Open-Meteo returns local times) */
function shapeForecast(j) {
  const h = j.hourly || {}, d = j.daily || {}, cur = (j.current || {}).time;
  const start = Math.max(0, (h.time || []).findIndex((t) => t >= String(cur || '').slice(0, 13)));
  const hours = (h.time || []).slice(start, start + 24).map((t, i) => ({
    time: t, temp: (h.temperature_2m || [])[start + i] ?? null, code: (h.weather_code || [])[start + i] ?? null,
    rain: (h.precipitation_probability || [])[start + i] ?? null, day: (h.is_day || [])[start + i] !== 0,
  }));
  const days = (d.time || []).map((t, i) => ({
    date: t, code: (d.weather_code || [])[i] ?? null, hi: (d.temperature_2m_max || [])[i] ?? null, lo: (d.temperature_2m_min || [])[i] ?? null,
    rain: (d.precipitation_probability_max || [])[i] ?? null, text: describe((d.weather_code || [])[i]),
  }));
  return { hours, days, utcOffset: j.utc_offset_seconds || 0 };
}
const cfg = () => settings.get().weather || {};
const located = (w) => Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lon)) && w.lat !== '' && w.lon !== '' && w.lat != null && w.lon != null;
const active = () => { const w = cfg(); return w.mode !== 'off' && located(w); };

async function refresh() {
  const w = cfg();
  if (!located(w)) { const had = !!cur; cur = null; forecast = null; lastErr = null; if (had) onChange(); return null; }   // the forecast card works even when "Off" for the units
  const url = `${API}/v1/forecast?latitude=${Number(w.lat)}&longitude=${Number(w.lon)}&current=temperature_2m,relative_humidity_2m,weather_code,is_day`
    + '&hourly=temperature_2m,weather_code,precipitation_probability,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=7&timezone=auto';
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`weather service answered ${r.status}`);
    const j = await r.json();
    const c = j.current || {};
    cur = { temp: c.temperature_2m ?? null, humidity: c.relative_humidity_2m ?? null, code: c.weather_code ?? null, text: describe(c.weather_code), day: c.is_day !== 0, at: Date.now(), place: w.place || null };
    forecast = shapeForecast(j);
    lastErr = null;
    onChange();
  } catch (e) {
    lastErr = e.message;
    log.warn(`refresh failed: ${e.message}`);
  }
  return cur;
}

function start(cb) {
  if (cb) onChange = cb;
  clearInterval(timer);
  refresh();
  timer = setInterval(refresh, 15 * 60e3);
}

/* a reading older than two hours is too stale to show as "now" */
const fresh = () => (cur && Date.now() - cur.at < 2 * 3600e3 ? cur : null);

/* fill in (or replace) a unit's outdoor temperature from the weather, per the chosen mode */
function apply(st) {
  if (!st) return st;
  const w = cfg(), c = fresh();
  if (!c || !active() || c.temp == null) return st.outdoorTemp != null ? { ...st, outdoorSource: 'unit' } : st;
  if (w.mode === 'always' || st.outdoorTemp == null) return { ...st, outdoorTemp: Math.round(c.temp * 10) / 10, outdoorSource: 'weather' };
  return { ...st, outdoorSource: 'unit' };
}

function status() {
  const w = cfg();
  return { mode: MODES.includes(w.mode) ? w.mode : 'fallback', place: w.place || null, lat: located(w) ? Number(w.lat) : null, lon: located(w) ? Number(w.lon) : null,
    active: active(), current: fresh(), forecast: fresh() ? forecast : null, error: lastErr, source: 'Open-Meteo' };
}

/* look a place up by name (town, city, or postcode where the service knows it) */
async function search(q) {
  q = String(q || '').trim();
  if (q.length < 2) return [];
  const r = await fetch(`${GEO}/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`The place search answered ${r.status}`);
  const j = await r.json();
  return (j.results || []).map((p) => ({ name: p.name, region: [p.admin1, p.country].filter(Boolean).join(', '), lat: p.latitude, lon: p.longitude, timezone: p.timezone || null }));
}

module.exports = { start, refresh, apply, status, search };
