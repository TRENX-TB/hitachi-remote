/* ------------------------------ first-boot setup: the optional steps ------------------------------
   Location, energy rates, room sensors, schedules and theme. Each can be left as it is, or skipped all at once. */
function extraAnswers(st) {
  const w = st.weather || {};
  return {
    place: w.place && w.lat !== '' && w.lat != null ? { name: w.place, lat: w.lat, lon: w.lon } : null, placeQuery: '',
    rates: { currency: st.currency, tariff: st.tariff, flatRate: String(st.flatRate), peakRate: String(st.peakRate), offPeakRate: String(st.offPeakRate), offPeakStart: st.offPeakStart, offPeakEnd: st.offPeakEnd },
    schedules: [],
    look: { theme: currentTheme(), tone: load('ctone', 'dark') },
  };
}

function extraSteps({ data, saved, loginMissing }) {
  const skip = { to: 'ready', label: 'Skip the Rest' };
  let places = null, sensors = null, tried = false;

  const location = {
    id: 'location', title: 'Location', skip,
    text: 'Your town gives you the weather and forecast on the Remote. The time zone is what schedules and charts follow.',
    body: (d) => `<div><div class="section-label"><span>Weather</span></div>
        ${d.place ? `<div class="card overflow-hidden iconed"><div class="row static"><span class="row-lead grow"><span class="tile" style="--t:#30b0c7">${svg('cloud')}</span><span class="row-label truncate">${esc(d.place.name)}</span></span><button class="fill-btn chip" data-do="noPlace">Change</button></div></div>`
    : `<div class="card form flex gap-2"><input class="field" data-bind="placeQuery" value="${esc(d.placeQuery)}" placeholder="Town or city" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="search" aria-label="Town or city"><button class="tint-btn chip" data-do="search" data-enter data-busy="…">Search</button></div>
        ${places ? `<div class="card overflow-hidden iconed mt-3">${places.length ? places.map((p, i) => `<button class="row" data-do="choose:${i}"><span class="row-lead grow"><span class="tile" style="--t:#30b0c7">${svg('cloud')}</span><span class="row-text"><span class="row-label truncate">${esc(p.name)}</span><span class="row-sub truncate">${esc(p.region)}</span></span></span><span class="row-trail">${CHEV}</span></button>`).join('') : '<div class="row static"><span class="row-label" style="color:var(--label2)">Nothing found. Try the nearest town.</span></div>'}</div>` : ''}`}
        <div class="section-foot">From Open-Meteo, a free service. Your server asks it for the weather of the town you choose.</div></div>
      <div><div class="section-label"><span>Time Zone</span></div><div id="setup-zone"></div><div class="section-foot">Tap the map or drag the pin: it takes the time zone of that place.</div></div>`,
    drawn: (root, d) => zonePicker(root.querySelector('#setup-zone'), d.timezone, (z) => { d.timezone = z; }),
    actions: {
      async search() { const q = data.placeQuery.trim(); if (q.length < 2) throw new Error('Type the name of your town'); places = await api('GET', `/api/weather/search?q=${encodeURIComponent(q)}`); },
      choose(i) { const p = places[Number(i)]; data.place = { name: [p.name, p.region.split(',')[0]].filter(Boolean).join(', '), lat: p.lat, lon: p.lon }; if (p.timezone) data.timezone = p.timezone; places = null; data.placeQuery = ''; },
      noPlace() { data.place = null; },
    },
  };

  const price = (label, path, value, sym) => `<div class="row block"><label class="row-label" for="f-${path}">${label}</label><div class="field-row"><span class="field-pre">${esc(sym)}</span><input class="field tnum" id="f-${path}" data-bind="${path}" inputmode="decimal" value="${esc(value)}" autocomplete="off"><span class="row-hint">per kWh</span></div></div>`;
  const number = (v) => Number(String(v).replace(',', '.'));
  const rates = {
    id: 'rates', title: 'Energy Rates', skip,
    text: 'What you pay for electricity, so Usage can show the cost. It’s on your bill.',
    body: ({ rates: r }) => `<div class="card overflow-hidden iconed">${wizSelect('Currency', 'rates.currency', r.currency, [...$i('rt-cur').options].map((o) => [o.value, o.text]), { icon: 'coin', color: '#30d158', redraw: true })}
        <div class="row block"><span class="row-lead"><span class="tile" style="--t:#ff9f0a">${svg('clock')}</span><span class="row-label">Tariff</span></span><div class="seg" data-seg="rates.tariff" data-redraw style="--n:2"><span class="seg-thumb"></span><button data-v="flat">Flat Rate</button><button data-v="tou">Peak / Off-Peak</button></div></div></div>
      <div class="card overflow-hidden">${r.tariff === 'flat' ? price('Rate', 'rates.flatRate', r.flatRate, r.currency)
    : `${price('Peak rate', 'rates.peakRate', r.peakRate, r.currency)}${price('Off-peak rate', 'rates.offPeakRate', r.offPeakRate, r.currency)}
        <div class="row"><label class="row-label" for="f-ops">Off-peak starts</label><input class="field" type="time" id="f-ops" data-bind="rates.offPeakStart" value="${esc(r.offPeakStart)}"></div>
        <div class="row"><label class="row-label" for="f-ope">Off-peak ends</label><input class="field" type="time" id="f-ope" data-bind="rates.offPeakEnd" value="${esc(r.offPeakEnd)}"></div>`}</div>`,
    check({ rates: r }) {
      const bad = (r.tariff === 'flat' ? ['flatRate'] : ['peakRate', 'offPeakRate']).find((k) => String(r[k]).trim() === '' || !(number(r[k]) >= 0 && number(r[k]) <= 100));
      if (bad) return { at: `rates.${bad}`, say: 'Enter a price, like 0.25' };
      const t = r.tariff === 'tou' && ['offPeakStart', 'offPeakEnd'].find((k) => !/^\d\d:\d\d$/.test(r[k]));
      return t ? { at: `rates.${t}`, say: 'Choose a time' } : null;
    },
  };

  async function findSensors() {
    const wrong = loginMissing();
    if (wrong) throw wrong;
    const r = await api('POST', '/api/sensors/list', { url: data.ha.url.trim(), token: data.ha.token.trim() });
    sensors = r.sensors; data.ha.url = r.url || data.ha.url;
  }
  const readings = (kind, chosen) => {
    const list = (sensors || []).filter((x) => x.kind === kind).map((x) => [x.id, `${x.name}${x.value !== '' ? ` (${x.value}${x.unit})` : ''}`]);
    return [['', 'The unit’s own reading'], ...(chosen && !list.some(([v]) => v === chosen) ? [[chosen, chosen]] : []), ...list];
  };
  const rooms = {
    id: 'sensors', title: 'Room Sensors', skip,
    text: 'Have a separate thermometer in a room, like a Tuya or Zigbee one? If it’s in Home Assistant, the app can use it instead of the unit’s own reading.',
    body: (d) => `${d.use.homeassistant ? '' : `<div><div class="section-label"><span>Home Assistant</span></div><div class="card overflow-hidden">${wizField('Address', 'ha.url', d.ha.url, 'inputmode="url" placeholder="http://192.168.1.10:8123"')}
        ${wizField('Long-lived access token', 'ha.token', d.ha.token, `type="password" placeholder="${secretHint(saved.ha.tokenSet, 'Token')}"`)}</div><div class="section-foot">Create the token in Home Assistant under your profile → Security. Leave this empty if you don’t use it.</div></div>`}
      <button class="fill-btn big-btn" data-do="find" data-busy="Finding…"><span data-icon="search"></span>Find Sensors</button>
      ${sensors || d.units.some((u) => u.roomTemp || u.roomHumidity) ? d.units.map((u, i) => `<div><div class="section-label"><span>${esc(u.name)}</span></div><div class="card overflow-hidden iconed">
        ${wizSelect('Temperature', `units.${i}.roomTemp`, u.roomTemp, readings('temp', u.roomTemp), { icon: 'thermo', color: '#ff9f0a' })}
        ${wizSelect('Humidity', `units.${i}.roomHumidity`, u.roomHumidity, readings('hum', u.roomHumidity), { icon: 'drop', color: '#0a84ff' })}</div></div>`).join('') : ''}
      <div class="section-foot">For a Tuya sensor, first add the Tuya integration in Home Assistant and scan its code with the Smart Life app.</div>`,
    // signed in to Home Assistant already: look by itself, once
    drawn(root) { if (data.use.homeassistant && !sensors && !tried) { tried = true; root.querySelector('[data-do="find"]').click(); } },
    check: (d) => (d.units.some((u) => u.roomTemp || u.roomHumidity) ? loginMissing() : null),
    actions: { async find() { await findSensors(); LG.toast(`Found ${sensors.length} sensor${sensors.length === 1 ? '' : 's'}`, sensors.length ? 'ok' : 'warn'); } },
  };

  const TEMPS = Array.from({ length: 17 }, (_, i) => [String(16 + i), `${16 + i}°`]);
  const schedules = {
    id: 'schedules', title: 'Schedules', skip,
    text: 'Turn air conditioners on or off by themselves. They run on your server, so every phone can be switched off.',
    body: (d) => `${d.kept ? `<div class="card"><div class="prose">The ${d.kept === 1 ? 'schedule' : `${d.kept} schedules`} you already have ${d.kept === 1 ? 'is' : 'are'} kept.</div></div>` : ''}
      ${d.schedules.map((s, i) => `<div><div class="section-label"><span>Schedule ${i + 1}</span><button data-remove="schedules.${i}">Remove</button></div><div class="card overflow-hidden">
        <div class="row block"><div class="seg" data-seg="schedules.${i}.power" data-redraw style="--n:2"><span class="seg-thumb"></span><button data-v="on">Turn On</button><button data-v="off">Turn Off</button></div></div>
        ${wizSelect('Air Conditioner', `schedules.${i}.unit`, s.unit, [...(d.units.length > 1 ? [['all', 'All of them']] : []), ...d.units.map((u) => [u.key, u.name])])}
        <div class="row"><label class="row-label" for="f-t${i}">Time</label><input class="field" type="time" id="f-t${i}" data-bind="schedules.${i}.time" value="${esc(s.time)}"></div>
        <div class="row block"><div class="days">${DAY_ORDER.map((n) => `<button class="chip${s.days.includes(n) ? ' is-active' : ''}" data-do="day:${i}.${n}" aria-pressed="${s.days.includes(n)}">${DOW[n].slice(0, 2)}</button>`).join('')}</div></div>
        ${s.power === 'on' ? wizSelect('Mode', `schedules.${i}.mode`, s.mode, Object.entries(MODE).map(([k, m]) => [k, m.label]), { redraw: true }) + (s.mode === 'fan' ? '' : wizSelect('Temperature', `schedules.${i}.target`, s.target, TEMPS)) : ''}</div></div>`).join('')}
      <button class="fill-btn big-btn" data-add="schedules"><span data-icon="plus"></span>Add Schedule</button>`,
    check(d) {
      for (const [i, s] of d.schedules.entries()) {
        if (!/^\d\d:\d\d$/.test(s.time)) return { at: `schedules.${i}.time`, say: 'Choose a time' };
        if (!s.days.length) return { at: `schedules.${i}.time`, say: 'Choose at least one day' };
      }
      return null;
    },
    actions: { day(what) { const [i, n] = what.split('.').map(Number), s = data.schedules[i]; s.days = s.days.includes(n) ? s.days.filter((x) => x !== n) : [...s.days, n]; } },
  };

  const theme = {
    id: 'theme', title: 'Theme',
    text: 'How the app looks on this device. Every phone, tablet and computer can have its own.',
    body: (d) => `<div class="card overflow-hidden iconed"><div class="row block"><span class="row-lead"><span class="tile" style="--t:#3a3a3c">${svg('moon')}</span><span class="row-text"><span class="row-label">Theme</span><span class="row-sub">Colourful follows what the unit is doing</span></span></span>
        <div class="seg" id="setup-theme" style="--n:3"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button><button data-v="colourful">Colourful</button></div></div>
        ${d.look.theme === 'colourful' ? '<div class="row block"><span class="row-sub">Colourful Style</span><div class="seg" id="setup-tone" style="--n:2"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button></div></div>' : ''}
        <div class="row block"><span class="row-lead"><span class="tile">${svg('palette')}</span><span class="row-label">Accent Colour</span></span><div class="swatches" role="radiogroup" aria-label="Accent Colour">${ACCENTS.map(([k, c]) => `<button class="swatch" style="--c:${c}" role="radio" aria-checked="${k === (html.dataset.accent || 'green')}" aria-label="${k}" data-do="accent:${k}"></button>`).join('')}</div></div></div>
      <div class="section-foot">More, like the Liquid Glass and the text size, is under More → Appearance.</div>`,
    drawn(root, d) {
      const again = () => setTimeout(() => root.dispatchEvent(new Event('wizarddraw')), canAnimate() ? 300 : 0);
      d.look.theme = currentTheme();   // the button at the top changes it too
      initSeg(root.querySelector('#setup-theme'), d.look.theme, (v) => { setAppTheme(v); d.look.theme = v; again(); });
      const tone = root.querySelector('#setup-tone');
      if (tone) initSeg(tone, load('ctone', 'dark'), (v) => setColourTone(v));
    },
    actions: { accent(k) { setAccent(k); } },
  };

  return {
    steps: [location, rates, rooms, schedules, theme],
    blankSchedule: (d) => ({ unit: d.units.length > 1 ? 'all' : d.units[0].key, power: d.schedules.length % 2 ? 'off' : 'on', mode: 'heat', target: '21', time: d.schedules.length % 2 ? '22:00' : '07:00', days: [1, 2, 3, 4, 5] }),
    summary(d) {
      const r = d.rates, n = d.units.filter((u) => u.roomTemp || u.roomHumidity).length, paid = (v) => `${r.currency}${number(v)}`;
      return wizStatic('cloud', '#30b0c7', 'Weather', d.place ? d.place.name : 'Not set') + wizStatic('clock', '#ff9f0a', 'Time Zone', d.timezone)
        + wizStatic('coin', '#30d158', 'Energy Rates', r.tariff === 'flat' ? `${paid(r.flatRate)} per kWh` : `${paid(r.peakRate)} peak, ${paid(r.offPeakRate)} off-peak`)
        + wizStatic('thermo', '#ff453a', 'Room Sensors', n ? `In ${n} room${n === 1 ? '' : 's'}` : 'The units’ own')
        + wizStatic('calendar', '#5e5ce6', 'Schedules', d.schedules.length + d.kept ? `${d.schedules.length + d.kept}` : 'None yet');
    },
    answers(d) {
      const r = d.rates;
      return {
        rates: { ...r, flatRate: number(r.flatRate), peakRate: number(r.peakRate), offPeakRate: number(r.offPeakRate) },
        ...(d.place ? { weather: { lat: d.place.lat, lon: d.place.lon, place: d.place.name } } : {}),
        // a schedule for a unit that has been removed since goes with it
        schedules: d.schedules.filter((s) => s.unit === 'all' || d.units.some((u) => u.key === s.unit)).map((s) => ({ unit: s.unit, time: s.time, days: s.days, action: s.power === 'on' ? { power: true, mode: s.mode, ...(s.mode !== 'fan' && { target: Number(s.target) }), fan: 'auto' } : { power: false } })),
      };
    },
  };
}
