/* ------------------------------ history: room temperature & humidity ------------------------------ */
async function loadClimate() {
  const c = S.cl, latest = asking('history');
  try {
    const d = await api('GET', `/api/climate?unit=${S.sel}&view=${c.view}${c.date ? `&date=${c.date}` : ''}`);
    if (!latest()) return;
    c.data = d; c.date = d.date;
    if (c.pick != null && c.pick >= d.points.length) c.pick = null;
    LG.whenIdle(renderClimate);
  } catch (err) { if (latest()) fail(err); }
}

function lineChartSVG(d, w, h) {
  const c = S.cl, temp = c.metric === 'temp', P = d.points, n = P.length;
  const key = temp ? 't' : 'h', lo = temp ? 'tMin' : 'hMin', hi = temp ? 'tMax' : 'hMax';
  const vals = [];
  P.forEach((p, i) => { if (d.future[i]) return; for (const v of [p[key], d.averaged ? p[lo] : null, d.averaged ? p[hi] : null, temp ? p.o : null]) if (v != null) vals.push(v); });
  let mn = vals.length ? Math.min(...vals) : (temp ? 15 : 40), mx = vals.length ? Math.max(...vals) : (temp ? 25 : 60);
  const step = niceStep(Math.max(temp ? 2 : 5, mx - mn), 4);
  mn = Math.floor(mn / step) * step; mx = Math.ceil(mx / step) * step;
  if (mx === mn) mx = mn + step;
  const fmt = (v) => (temp ? `${v.toFixed(step < 1 ? 1 : 0)}°` : `${Math.round(v)}%`);
  const pad = { l: 36, r: 6, t: 8, b: 22 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  const X = (i) => pad.l + (n === 1 ? pw / 2 : (i / (n - 1)) * pw), Y = (v) => pad.t + ph - ((v - mn) / (mx - mn)) * ph;
  let s = '';
  for (let v = mn; v <= mx + 1e-9; v += step) {
    const yy = Math.round(Y(v)) + 0.5;
    s += `<line class="grid" x1="${pad.l}" x2="${w - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 6}" y="${yy + 3.5}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  let lastX = -1e9;
  P.forEach((p, i) => { if (d.labels[i] && X(i) - lastX >= 30) { lastX = X(i); s += `<text x="${X(i)}" y="${h - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}">${esc(d.labels[i])}</text>`; } });
  // the readings in unbroken runs (a gap is where nothing was logged), each run as positions in the period
  const runs = (k) => {
    const out = []; let run = [];
    P.forEach((p, i) => {
      if (p[k] == null || d.future[i]) { run = []; return; }
      if (!run.length) out.push(run);
      run.push(i);
    });
    return out;
  };
  const at = (i, k) => `${X(i).toFixed(1)},${Y(P[i][k]).toFixed(1)}`;
  const line = (run, k) => `M${run.map((i) => at(i, k)).join('L')}`;
  if (d.averaged) for (const r of runs(lo)) s += `<path class="band ${key}" d="${line(r, hi)}L${[...r].reverse().map((i) => at(i, lo)).join('L')}Z"/>`;   // the min–max band behind the average
  if (temp) for (const r of runs('o')) s += `<path class="ln o" stroke-dasharray="4 4" d="${line(r, 'o')}"/>`;
  for (const r of runs(key)) s += r.length > 1 ? `<path class="ln ${key}" d="${line(r, key)}"/>` : `<circle class="dotp ${key}" cx="${X(r[0])}" cy="${Y(P[r[0]][key])}" r="3"/>`;
  if (c.pick != null && P[c.pick] && P[c.pick][key] != null) {
    const x = X(c.pick);
    s += `<line class="cursor" x1="${x}" x2="${x}" y1="${pad.t}" y2="${pad.t + ph}"/>`;
    if (temp && P[c.pick].o != null) s += `<circle class="dotp o" cx="${x}" cy="${Y(P[c.pick].o)}" r="4"/>`;
    s += `<circle class="dotp ${key}" cx="${x}" cy="${Y(P[c.pick][key])}" r="5"/>`;
  }
  s += `<rect class="hitz" x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph + pad.b}" data-n="${n}"/>`;
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${s}</svg>`;
}

function renderClimate() {
  const c = S.cl, d = c.data, u = U(S.sel) || {};
  setAttr($i('cl-export'), 'href', `/api/climate/export.csv?unit=${S.sel}`);
  const temp = c.metric === 'temp';
  setNum($i('cl-now'), temp ? t1(u.indoorTemp) : u.humidity != null ? `${u.humidity}%` : '—');
  setText($i('cl-now-sub'), temp ? (u.outdoorTemp != null ? `Outdoor ${t1(u.outdoorTemp)}` : nm(S.sel)) : (u.indoorTemp != null ? `at ${t1(u.indoorTemp)}` : nm(S.sel)));
  if (!d || d.unit !== S.sel) return;
  segSetters.clView(c.view); segSetters.clMetric(c.metric);
  const sm = d.summary, f = (v) => (v == null ? '—' : temp ? `${v.toFixed(1)}°` : `${Math.round(v)}%`);
  setText($i('cl-avg-cap'), 'Average');
  setNum($i('cl-avg'), f(temp ? sm.t : sm.h));
  setText($i('cl-avg-sub'), d.title);
  setNum($i('cl-range'), temp ? (sm.tMin != null ? `${Math.round(sm.tMin)}–${Math.round(sm.tMax)}°` : '—') : (sm.hMin != null ? `${Math.round(sm.hMin)}–${Math.round(sm.hMax)}%` : '—'));
  setText($i('cl-range-sub'), 'Low – high');
  setText($i('cl-title'), d.title);
  setText($i('cl-total'), `${temp ? 'Temperature' : 'Humidity'} · ${d.view === 'day' ? '15-minute readings' : d.view === 'week' ? 'hourly averages' : d.view === 'month' ? 'daily averages' : 'weekly averages'}`);
  $i('cl-next').disabled = !d.canNext;
  const box = $i('cl-chart'), w = Math.round(box.clientWidth || $i('cl-card').clientWidth - 32);
  if (w > 50) setHTML(box, lineChartSVG(d, w, box.clientHeight || 210));
  const p = c.pick != null ? d.points[c.pick] : null;
  if (p && (temp ? p.t : p.h) != null) {
    const rng = d.averaged ? (temp ? ` (${f(p.tMin)} – ${f(p.tMax)})` : ` (${f(p.hMin)} – ${f(p.hMax)})`) : '';
    setHTML($i('cl-read'), `<b>${esc(d.long[c.pick])}</b><br>${d.averaged ? 'Average ' : ''}${f(temp ? p.t : p.h)}${rng}${temp && p.o != null ? ` · Outdoor ${f(p.o)}` : ''}`);
  } else setHTML($i('cl-read'), `${d.view === 'day' ? 'Tap the chart for a reading' : 'Line = average, shaded = lowest to highest'}<br>&nbsp;`);
  setHTML($i('cl-legend'), temp
    ? `<span class="key" style="--c:rgb(var(--tc))"><i></i>Room</span>${d.averaged ? '<span class="key band" style="--c:rgb(var(--tc) / .3)"><i></i>Range</span>' : ''}<span class="key dash" style="--c:rgb(var(--oc))"><i></i>Outdoor</span>`
    : `<span class="key" style="--c:rgb(var(--hc))"><i></i>Humidity</span>${d.averaged ? '<span class="key band" style="--c:rgb(var(--hc) / .3)"><i></i>Range</span>' : ''}`);
}

async function renderData() {
  try {
    const r = await api('GET', '/api/data');
    const since = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
    setText($i('ab-db'), r.file);
    setText($i('ab-size'), r.bytes > 1e6 ? `${(r.bytes / 1e6).toFixed(1)} MB` : `${Math.round(r.bytes / 1e3)} KB`);
    setText($i('ab-cl'), `${r.climateReadings.toLocaleString()} readings since ${since(r.climateSince)}`);
    setText($i('ab-en'), `${r.energyHours.toLocaleString()} hours logged since ${since(r.energySince)}`);
  } catch (e) {}
}
