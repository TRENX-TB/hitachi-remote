/* ------------------------------ connection pill ------------------------------ */
function renderConn() {
  const c = S.conn || {};
  const st = c.state, via = (c.parts ? c.parts.map((p) => BACKEND[p.backend]).join(' + ') : BACKEND[c.backend]) || 'Not set up';
  setClass($i('status-dot'), `dot ${st === 'connected' ? '' : st === 'error' ? 'red' : 'off'}`.trim());
  setAttr($i('nav-status-pill'), 'title', `${BACKEND[c.backend] || 'Connection'}: ${st === 'connected' ? 'connected' : st === 'error' ? (c.message || 'offline') : 'connecting'}`);
  renderUnitPicker();
  setText($i('set-conn-sub'), `${via} · ${st === 'connected' ? 'connected' : st === 'error' ? (c.message || 'error') : 'connecting'}`);
  setText($i('cn-status'), st === 'connected' ? (c.message || 'Connected') : st === 'error' ? (c.message || 'Error') : 'Connecting…');
  setClass($i('cn-status'), `row-value truncate ${st === 'connected' ? 'ok' : st === 'error' ? 'bad' : ''}`.trim());
}

/* ------------------------------ outdoor weather (Open-Meteo) ------------------------------ */
S.wx = null;
async function loadWeather() { try { S.wx = await api('GET', '/api/weather'); renderWeather(); } catch (e) {} }
function renderWeather() {
  const w = S.wx;
  if (!w) return;
  renderWxCard();
  const c = w.current;
  setText($i('set-weather-sub'), w.mode === 'off' ? 'Off' : !w.place ? 'Choose your town' : c ? `${w.place.split(',')[0]} · ${t1(c.temp)} · ${c.text || ''}`.replace(/ · $/, '') : `${w.place.split(',')[0]} · waiting for the first reading`);
  setText($i('wx-now'), c ? `${t1(c.temp)} · ${c.text || 'Now'}` : w.place ? 'No reading yet' : 'No location set');
  setText($i('wx-now-sub'), c ? `${w.place || ''}${c.humidity != null ? ` · ${c.humidity}% humidity outside` : ''} · ${ago(c.at).toLowerCase()}` : w.error ? `Couldn’t reach the weather service: ${w.error}` : w.place ? w.place : 'Search for your town below');
  if (segSetters.wxMode) segSetters.wxMode(w.mode);
  setText($i('wx-mode-foot'), w.mode === 'always' ? 'Always uses the weather for the outdoor temperature, even for units that report their own.'
    : w.mode === 'off' ? 'Outdoor temperature only comes from the units themselves.'
    : 'If Missing fills in the outdoor temperature only for units that don’t report their own.');
}
async function searchPlaces() {
  const q = $i('wx-q').value.trim(), box = $i('wx-results');
  if (q.length < 2) return;
  box.classList.remove('hidden');
  setHTML(box, `<div class="row static"><span class="row-label" style="color:var(--label2)">Searching…</span></div>`);
  try {
    const r = await api('GET', `/api/weather/search?q=${encodeURIComponent(q)}`);
    setHTML(box, r.length ? r.map((p) => `<button class="row" data-place="${esc(JSON.stringify(p))}"><span class="row-lead grow"><span class="tile" style="--t:#30b0c7">${svg('cloud')}</span><span class="row-text"><span class="row-label truncate">${esc(p.name)}</span><span class="row-sub truncate">${esc(p.region)}</span></span></span><span class="row-trail">${CHEV}</span></button>`).join('')
      : `<div class="row static"><span class="row-label" style="color:var(--label2)">Nothing found for “${esc(q)}”. Try the nearest town.</span></div>`);
  } catch (e) { box.classList.add('hidden'); fail(e); }
}
async function savePlace(p) {
  try {
    S.settings = await api('PUT', '/api/settings', { weather: { lat: p.lat, lon: p.lon, place: [p.name, p.region.split(',')[0]].filter(Boolean).join(', '), mode: S.wx && S.wx.mode === 'off' ? 'fallback' : (S.wx && S.wx.mode) || 'fallback' } });
    $i('wx-results').classList.add('hidden'); $i('wx-q').value = '';
    LG.toast(`Weather for ${p.name}`, 'ok');
    loadWeather(); refreshAllUnits();
  } catch (e) { fail(e); }
}

/* ------------------------------ Home: weather card ------------------------------ */
function wxIcon(code, day = true) {
  const c = Number(code);
  const [ic, col] = c <= 1 ? (day ? ['sun', '#ffb800'] : ['moon', '#8e9bff']) : c === 2 ? (day ? ['cloudsun', '#ff9f0a'] : ['cloud', '#9aa1ad']) : c === 3 ? ['cloud', '#9aa1ad']
    : c <= 48 ? ['fog', '#9aa1ad'] : c <= 67 || (c >= 80 && c <= 82) ? ['rain', '#3d9bff'] : c <= 77 || c <= 86 ? ['snow', '#5ac8fa'] : ['storm', '#bf5af2'];
  return `<span class="wxi" style="color:${col};display:inline-flex">${svg(ic)}</span>`;
}
function renderWxCard() {
  const box = $i('wxc-body'); if (!box) return;
  const w = S.wx, c = w && w.current, fc = w && w.forecast;
  setText($i('wxc-place'), w && w.place ? `Weather · ${w.place.split(',')[0]}` : 'Weather');
  if (!w || !w.place) {
    setHTML(box, `<div class="wxc-empty">Set your town to see the weather and the forecast here.<br><button class="tint-btn chip" data-push="weather">Choose Town</button></div>`);
    return;
  }
  if (!c || !fc) { setHTML(box, `<div class="wxc-empty">${w.error ? `Couldn’t reach the weather service. It will try again shortly.` : 'Getting the forecast…'}</div>`); return; }
  const today = fc.days[0] || {};
  const r = (v) => (v == null ? '—' : `${Math.round(v)}°`);
  const now = `<div class="wxc-now">${wxIcon(c.code, c.day)}<span class="wxc-temp tnum">${r(c.temp)}</span><span class="wxc-text"><span class="l1 truncate">${esc(c.text || '')}</span><span class="l2">H ${r(today.hi)} · L ${r(today.lo)}${c.humidity != null ? ` · ${c.humidity}% humidity` : ''}</span></span></div>`;
  const hrs = fc.hours.filter((_, i) => i % 2 === 0).slice(0, 6).map((h, i) => `<div class="wxc-h"><span>${i === 0 ? 'Now' : esc(h.time.slice(11, 13))}</span>${wxIcon(h.code, h.day)}<span class="t tnum">${r(i === 0 ? c.temp : h.temp)}</span><span class="r">${h.rain >= 20 ? `${h.rain}%` : ''}</span></div>`).join('');
  const days = fc.days.slice(0, 5), lo = Math.min(...days.map((d) => d.lo)), hi = Math.max(...days.map((d) => d.hi)), span = Math.max(1, hi - lo);
  const dname = (iso, i) => { if (i === 0) return 'Today'; const [y, m, d] = iso.split('-').map(Number); return DOW[new Date(y, m - 1, d).getDay()]; };
  const rows = days.map((d, i) => `<div class="wxc-d"><span>${dname(d.date, i)}</span>${wxIcon(d.code)}<span class="rp">${d.rain >= 20 ? `${d.rain}%` : ''}</span><span class="lo tnum">${r(d.lo)}</span><span class="wxc-bar"><i style="left:${((d.lo - lo) / span) * 100}%;right:${100 - ((d.hi - lo) / span) * 100}%"></i></span><span class="tnum">${r(d.hi)}</span></div>`).join('');
  setHTML(box, now + `<div class="wxc-hours">${hrs}</div><div class="wxc-days">${rows}</div>`);
}

/* ------------------------------ room sensors (any Home Assistant sensor, e.g. Tuya) ------------------------------ */
/* a saved password or token never comes back to the page: its field stays blank and only says there is one */
const secretHint = (saved, label) => (saved ? 'Saved — leave blank to keep' : label);
function blankSecret(id, saved, label) { $i(id).value = ''; $i(id).placeholder = secretHint(saved, label); }

S.rs = null; let rsList = [];
async function loadSensors() { try { S.rs = await api('GET', '/api/sensors'); renderSensorsSub(); if (LG.screen === 'sensors') renderSensorUnits(); } catch (e) {} }
function renderSensorsSub() {
  const st = S.settings, n = SLOTS.reduce((a, s) => a + ['roomTemp', 'roomHumidity'].filter((k) => ((st && st.units[s]) || {})[k]).length, 0);
  setText($i('set-sensors-sub'), n ? `${n} sensor${n === 1 ? '' : 's'} from Home Assistant${S.rs && S.rs.error ? ' · check connection' : ''}` : 'Use a Tuya or other sensor from Home Assistant');
}
function openSensors() {
  const st = S.settings;
  $i('rs-url').value = (st && st.ha.url) || '';
  blankSecret('rs-token', st && st.ha.tokenSet, 'Token');
  renderSensorUnits(); loadSensors();
  if (st && st.ha.url && st.ha.tokenSet && !rsList.length) findSensors(true);
}
function renderSensorUnits() {
  const st = S.settings; if (!st) return;
  const opts = (kind, cur) => {
    const list = rsList.filter((x) => x.kind === kind);
    if (cur && !list.some((x) => x.id === cur)) list.unshift({ id: cur, name: cur, value: '', unit: '' });
    return `<option value="">The unit’s own reading</option>${list.map((x) => `<option value="${esc(x.id)}"${x.id === cur ? ' selected' : ''}>${esc(x.name)}${x.value !== '' ? ` (${esc(x.value)}${esc(x.unit)})` : ''}</option>`).join('')}`;
  };
  const now = (slot) => {
    const r = (S.rs && S.rs.units[slot]) || {}, p = [];
    if (r.roomTemp && r.roomTemp.v != null) p.push(`${t1(r.roomTemp.unit && /F/.test(r.roomTemp.unit) ? (r.roomTemp.v - 32) * 5 / 9 : r.roomTemp.v)}`);
    if (r.roomHumidity && r.roomHumidity.v != null) p.push(`${Math.round(r.roomHumidity.v)}% humidity`);
    return p.length ? `Now ${p.join(' · ')} from the sensor` : '';
  };
  const html = SLOTS.map((s) => {
    const u = st.units[s] || {};
    return `<div><div class="section-label"><span>${esc(nm(s))}</span></div><div class="card overflow-hidden iconed">
      <label class="row"><span class="row-lead grow"><span class="tile" style="--t:#ff9f0a">${svg('thermo')}</span><span class="row-text"><span class="row-label">Temperature</span><span class="row-sub truncate" data-rsv></span></span></span><span class="row-trail">${svg('updown').replace('<svg', '<svg class="chev"')}</span><select class="native-select" data-rs="${s}.roomTemp">${opts('temp', u.roomTemp)}</select></label>
      <label class="row"><span class="row-lead grow"><span class="tile" style="--t:#0a84ff">${svg('drop')}</span><span class="row-text"><span class="row-label">Humidity</span><span class="row-sub truncate" data-rsv></span></span></span><span class="row-trail">${svg('updown').replace('<svg', '<svg class="chev"')}</span><select class="native-select" data-rs="${s}.roomHumidity">${opts('hum', u.roomHumidity)}</select></label>
    </div><div class="section-foot">${esc(now(s)) || (u.roomTemp || u.roomHumidity ? 'Waiting for the first reading' : 'Using the unit’s own sensor.')}</div></div>`;
  }).join('');
  setHTML($i('rs-units'), html);
  const show = (sel) => setText(sel.closest('.row').querySelector('[data-rsv]'), sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].text : '');
  $$('[data-rs]').forEach((sel) => { show(sel); sel.addEventListener('change', () => { show(sel); LG.haptic(); }); });
}
async function findSensors(quiet) {
  const btn = $i('rs-find'); btn.disabled = true; setText(btn.lastChild, 'Finding…');
  try {
    const r = await api('POST', '/api/sensors/list', { url: $i('rs-url').value.trim(), token: $i('rs-token').value.trim() });
    rsList = r.sensors || r;
    const moved = r.url && r.url !== $i('rs-url').value.trim();
    if (moved) $i('rs-url').value = r.url;
    renderSensorUnits();
    const found = `${rsList.filter((x) => x.kind === 'temp').length} temperature and ${rsList.filter((x) => x.kind === 'hum').length} humidity sensors`;
    if (!quiet || moved) LG.toast(moved ? `Home Assistant is at ${r.url} · found ${found}. Tap Save Sensors to keep it.` : `Found ${found}`, 'ok');
  } catch (e) { if (!quiet) fail(e); }
  btn.disabled = false; setText(btn.lastChild, 'Find Sensors');
}
async function saveSensors() {
  const units = {};
  $$('[data-rs]').forEach((sel) => { const [s, k] = sel.dataset.rs.split('.'); (units[s] = units[s] || {})[k] = sel.value; });
  const ha = { url: $i('rs-url').value.trim() }; if ($i('rs-token').value.trim()) ha.token = $i('rs-token').value.trim();
  try {
    S.settings = await api('PUT', '/api/settings', { ha, units });
    LG.toast('Sensors saved', 'ok');
    blankSecret('rs-token', S.settings.ha.tokenSet, 'Token');
    loadSensors(); refreshAllUnits(); renderSensorsSub();
  } catch (e) { fail(e); }
}
