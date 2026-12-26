/* ------------------------------ energy ------------------------------ */
function renderSummary() {
  const s = S.summary, u = S.sel, z = { kwh: 0, cost: 0 };
  if (!s) return;
  const td = s.today[u] || z, mo = s.month[u] || z, al = s.all[u] || z;
  setNum($i('sum-today'), money(td.cost));
  setNum($i('sum-today-sub'), kwh(td.kwh));
  setNum($i('sum-month'), money(mo.cost));
  setNum($i('sum-month-sub'), kwh(mo.kwh));
  setNum($i('sum-all'), `${kwh(al.kwh, false)}<small class="stat-unit"> kWh</small>`, true);
  const since = s.all.since ? new Date(s.all.since) : null;
  setText($i('sum-all-sub'), since ? `since ${since.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : 'No data yet');
}

function rateText() {
  const st = S.settings;
  if (!st) return '—';
  return st.tariff === 'tou' ? `${money(st.peakRate, 3)} peak · ${money(st.offPeakRate, 3)} off-peak` : `${money(st.flatRate, 3)} per kWh`;
}

async function loadEnergy() {
  const e = S.en, latest = asking('usage');
  try {
    const d = await api('GET', `/api/energy?view=${e.view}${e.date ? `&date=${e.date}` : ''}`);
    if (!latest()) return;
    e.data = d; e.date = d.date;
    if (e.pick != null && e.pick >= d.labels.length) e.pick = null;
    LG.whenIdle(renderEnergy);
  } catch (err) { if (latest()) fail(err); }
}

function niceStep(max, n = 4) {
  const raw = max / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
function barPath(x, y, w, h, r) {
  if (h <= 0 || w <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/* bar chart of the selected unit's energy (or cost) */
function chartSVG(d, w, h) {
  const e = S.en, metric = e.metric;
  const v1 = d.units[S.sel][metric], n = d.labels.length;
  const max = Math.max(0, ...v1);
  const step = niceStep(max || (metric === 'cost' ? 0.2 : 0.4));
  const top = step * Math.max(1, Math.ceil((max || step) / step));
  const dp = Math.min(3, (String(+step.toPrecision(3)).split('.')[1] || '').length);
  const fmt = (v) => (metric === 'cost' ? money(v, Math.max(dp, step < 1 ? 2 : 0)) : v.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }));
  const pad = { l: Math.max(30, fmt(top).length * 6.6 + 8), r: 4, t: 8, b: 22 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b, base = pad.t + ph;
  const slot = pw / n, gap = Math.max(2, Math.min(slot * 0.3, 14)), bw = slot - gap;
  const y = (v) => pad.t + ph - (v / top) * ph;
  let s = '';
  for (let v = 0; v <= top + 1e-9; v += step) {
    const yy = Math.round(y(v)) + 0.5;
    if (v > 0) s += `<line class="grid" x1="${pad.l}" x2="${w - pad.r}" y1="${yy}" y2="${yy}"/>`;
    s += `<text x="${pad.l - 6}" y="${yy + 3.5}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / (d.view === 'month' ? 22 : 30)))));
  for (let i = 0; i < n; i++) {
    const x = pad.l + i * slot + gap / 2;
    const dim = e.pick != null && e.pick !== i ? ' dim' : '';
    if (!d.future[i]) s += `<path class="u1${dim}" d="${barPath(x, y(v1[i]), bw, base - y(v1[i]), 4)}"/>`;
    const show = d.view === 'month' ? (i === 0 || (i + 1) % 5 === 0) : i % every === 0;
    if (show) s += `<text x="${pad.l + i * slot + slot / 2}" y="${h - 6}" text-anchor="middle">${esc(d.labels[i])}</text>`;
    s += `<rect class="hit" data-i="${i}" x="${pad.l + i * slot}" y="${pad.t}" width="${slot}" height="${ph + pad.b}"/>`;
  }
  s += `<line class="base" x1="${pad.l}" x2="${w - pad.r}" y1="${base + 0.5}" y2="${base + 0.5}"/>`;
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${s}</svg>`;
}

function renderEnergy() {
  const e = S.en, d = e.data, u = S.sel;
  renderSummary();
  setText($i('en-tariff-sub'), rateText());
  setAttr($i('en-export'), 'href', `/api/energy/export.csv?unit=${u}`);
  if (!d) return;
  if (!d.units[u]) { e.data = null; if (LG.screen === 'energy') loadEnergy(); return; }
  segSetters.enView(e.view); segSetters.enMetric(e.metric);
  const T = d.units[u];
  setText($i('en-title'), d.title);
  setNum($i('en-total'), `${kwh(T.totalKwh)} · ${money(T.totalCost)}`);
  $i('en-next').disabled = !d.canNext;
  const box = $i('en-chart');
  box.classList.toggle('hidden', e.table);
  $i('en-table').classList.toggle('hidden', !e.table);
  const w = Math.round(box.clientWidth || $i('en-card').clientWidth - 32);
  if (!e.table && w > 50) setHTML(box, chartSVG(d, w, box.clientHeight || 210));
  if (e.table) {
    setHTML($i('en-table'), `<table class="en-table"><thead><tr><th>${d.view === 'day' ? 'Hour' : d.view === 'year' ? 'Month' : 'Day'}</th><th>kWh</th><th>Cost</th></tr></thead><tbody>${d.labels.map((l, i) => d.future[i] ? '' : `<tr><td>${esc(d.long[i])}</td><td>${kwh(T.kwh[i], false)}</td><td>${money(T.cost[i])}</td></tr>`).join('')}</tbody></table>`);
  }
  if (e.pick != null && !d.future[e.pick]) {
    const i = e.pick;
    setHTML($i('en-read'), `<b>${esc(d.long[i])}</b><br>${kwh(T.kwh[i])} · ${money(T.cost[i])}`);
  } else setHTML($i('en-read'), `Tap a bar for details<br>&nbsp;`);
  setHTML($i('en-legend'), `<span class="key" style="--c:var(--u1)"><i></i><span class="truncate">${esc(nm(u))}</span><b>${e.metric === 'cost' ? money(T.totalCost) : kwh(T.totalKwh)}</b></span><button class="chip${e.table ? ' is-active' : ''}" id="en-tablebtn">${e.table ? 'Chart' : 'Table'}</button>`);
  const days = Math.max(1, d.days);
  setText($i('en-break-label'), d.title);
  const rows = [['chart', '#0a84ff', 'Energy used', kwh(T.totalKwh)], ['coin', '#30d158', 'Cost', money(T.totalCost)], ['clock', '#ff9f0a', d.view === 'day' ? 'Per hour on average' : 'Per day on average', d.view === 'day' ? kwh(T.totalKwh / 24) : `${kwh(T.totalKwh / days)} · ${money(T.totalCost / days)}`]];
  if (d.tariff === 'tou') rows.push(['moon', '#5e5ce6', 'Off-peak / peak', `${kwh(T.offPeakKwh)} / ${kwh(T.totalKwh - T.offPeakKwh)}`]);
  setHTML($i('en-breakdown'), rows.map(([ic, c, l, val]) => `<div class="row static"><span class="row-lead"><span class="tile" style="--t:${c}">${svg(ic)}</span><span class="row-label">${esc(l)}</span></span><span class="row-value tnum">${esc(val)}</span></div>`).join(''));
  const src = S.units[u] && S.units[u].powerSource;
  setText($i('en-foot'), `Cost uses the rate in force when the energy was used. ${src === 'estimated' ? 'This unit doesn’t report power, so use is estimated from its state.' : src === 'meter' ? 'Readings come from the unit’s own energy meter.' : 'Readings come from measured power draw.'}`);
}

/* ------------------------------ Home: quick-view cards (Room Now, Energy Today) ------------------------------ */
const Q = { en: null, cl: null, t: 0 };
async function loadQuick(force) {
  if (!force && Date.now() - Q.t < 50e3 && Q.cl && Q.cl.unit === S.sel) { renderQuick(); return; }
  Q.t = Date.now();
  const latest = asking('cards');
  try {
    const [en, cl] = await Promise.all([api('GET', '/api/energy?view=day'), api('GET', `/api/climate?unit=${S.sel}&view=day`)]);
    if (!latest()) return;
    Object.assign(Q, { en, cl });
    LG.whenIdle(renderQuick);
  } catch (e) {}
}
function renderQuick() {
  const u = U(S.sel) || {}, z = { kwh: 0, cost: 0 };
  setNum($i('qv-temp'), t1(u.indoorTemp)); setNum($i('qv-hum'), u.humidity != null ? `${u.humidity}%` : '—'); setNum($i('qv-out'), t1(u.outdoorTemp));
  const sm = S.summary || {}, td = (sm.today || {})[S.sel] || z, mo = (sm.month || {})[S.sel] || z;
  setNum($i('qv-en-cost'), money(td.cost)); setNum($i('qv-en-kwh'), kwh(td.kwh));
  setNum($i('qv-mo-cost'), money(mo.cost)); setNum($i('qv-mo-kwh'), kwh(mo.kwh));
  // today's room temperature: one thin line, low–high marked at the ends of the scale
  const cl = Q.cl, sp = $i('qv-spark'), w = Math.round(sp.clientWidth || 280), h = 78;
  if (cl && cl.unit === S.sel && w > 50) {
    const P = cl.points.map((p, i) => (cl.future[i] ? null : p.t));
    const vals = P.filter((x) => x != null);
    if (vals.length > 1) {
      let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
      const X = (i) => 2 + (i / (P.length - 1)) * (w - 34), Y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (h - 22);
      let d = '', pen = false;
      P.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
      const last = P.reduce((a, v, i) => (v != null ? i : a), -1);
      setHTML(sp, `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path class="ln t" d="${d}"/>${last >= 0 ? `<circle class="dotp t" cx="${X(last)}" cy="${Y(P[last])}" r="3.5"/>` : ''}<text class="tick" x="${w}" y="${Y(hi) + 4}" text-anchor="end">${Math.round(hi)}°</text><text class="tick" x="${w}" y="${Y(lo) + 4}" text-anchor="end">${Math.round(lo)}°</text><text class="tick" x="2" y="${h - 1}">00:00</text><text class="tick" x="${w - 34}" y="${h - 1}" text-anchor="end">24:00</text></svg>`);
      setText($i('qv-room-foot'), `Today ${cl.summary.tMin != null ? `${cl.summary.tMin.toFixed(1)}–${cl.summary.tMax.toFixed(1)}°, average ${cl.summary.t.toFixed(1)}°` : ''}`);
    } else { setHTML(sp, ''); setText($i('qv-room-foot'), 'No readings logged today yet'); }
  }
  // today's energy, hour by hour: thin bars with rounded tops, sitting on the baseline
  const en = Q.en, bx = $i('qv-bars'), bw0 = Math.round(bx.clientWidth || 280);
  if (en && en.units[S.sel] && bw0 > 50) {
    const k = en.units[S.sel].kwh, n = k.length, max = Math.max(0.05, ...k), now = new Date().getHours();
    const slot = bw0 / n, bw = Math.max(2, slot - 2), base = h - 16;
    let s2 = '';
    for (let i = 0; i < n; i++) {
      if (en.future[i]) continue;
      const bh = (k[i] / max) * (base - 4);
      s2 += `<path class="bar${i === now ? ' now' : ' past'}" d="${barPath(i * slot + 1, base - bh, bw, bh, Math.min(4, bw / 2))}"/>`;
    }
    s2 += `<line class="base" x1="0" x2="${bw0}" y1="${base + 0.5}" y2="${base + 0.5}"/>`;
    ['00', '06', '12', '18'].forEach((l, j) => { s2 += `<text class="tick" x="${(j * 6 * slot) + 1}" y="${h - 2}">${l}</text>`; });
    setHTML(bx, `<svg viewBox="0 0 ${bw0} ${h}" width="${bw0}" height="${h}" aria-hidden="true">${s2}</svg>`);
    const pk = k.reduce((a, v, i) => (!en.future[i] && v > k[a] ? i : a), 0);
    setText($i('qv-en-foot'), k[pk] > 0 ? `Busiest hour ${String(pk).padStart(2, '0')}:00 · ${kwh(k[pk])}` : 'Nothing used yet today');
  }
}
