/* ------------------------------ time zone: a map with a pin, a list, and this device's own ------------------------------
   Used in the setup and under More. The map is drawn here and nothing is looked up elsewhere: "this device's" is the zone the browser
   is set to, not a location, so nothing is asked and nothing leaves the page. */
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } };
const zoneCity = (z) => z.split('/').slice(1).reverse().join(', ').replace(/_/g, ' ') || z;
const zoneTime = (z) => { try { return new Intl.DateTimeFormat(undefined, { timeZone: z, weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date()); } catch (e) { return ''; } };
const sameZone = (z) => { try { return new Intl.DateTimeFormat('en', { timeZone: z }).resolvedOptions().timeZone; } catch (e) { return ''; } };   // old and new names of one zone (Calcutta, Kolkata) give the same answer

/* The map (public/world-map.json, made by tools/world-map) is only fetched when it is first shown. */
let world = null;
async function loadWorld() {
  if (world) return world;
  const w = await api('GET', `/world-map.json?v=${encodeURIComponent(S.server.version || '')}`);
  const cities = w.zones.map(([name, x, y]) => ({ name, x, y }));
  const grid = w.grid.split(' ').flatMap((run) => (run[0] === '-' ? Array(parseInt(run.slice(1), 36)).fill('') : Array(parseInt(run.slice(2), 36)).fill(cities[parseInt(run.slice(0, 2), 36)].name)));
  return (world = { land: w.land, cities, grid });
}
/* The zone at a place on the map: a listed city's own if it is right there, else that of the country (from a grid of half degrees), and
   out at sea the nearest city's. One unit is a tenth of a degree: x from 180° W, y from 84° N. */
function zoneAt({ cities, grid }, x, y) {
  const squeeze = Math.cos((840 - y) / 10 * Math.PI / 180);   // a degree of longitude is shorter away from the equator
  let best = null, d2 = Infinity;
  for (const c of cities) { let dx = Math.abs(c.x - x); dx = Math.min(dx, 3600 - dx) * squeeze; const d = dx * dx + (c.y - y) ** 2; if (d < d2) { d2 = d; best = c; } }
  const land = y >= 0 && y < 1400 && grid[Math.floor(y / 5) * 720 + Math.min(719, Math.floor(x / 5))];
  return d2 > 9 && land ? land : best.name;
}

/* draws the picker in box; pick(zone) is called when another one is chosen */
async function zonePicker(box, value, pick) {
  box.innerHTML = '<div class="card"><div class="prose">Loading the map…</div></div>';
  let w; try { w = await loadWorld(); } catch (e) { box.innerHTML = '<div class="card"><div class="prose">The map couldn’t be loaded.</div></div>'; fail(e); return; }
  if (!box.isConnected) return;
  const W = 3600, TOP = -200, H = 1600, all = w.cities, here = deviceZone();   // TOP: some sea above, so the pin fits over the far north
  const cityOf = (z) => all.find((c) => c.name === z) || all.find((c) => sameZone(c.name) === sameZone(z));
  const known = cityOf(value);
  if (known) value = known.name;
  const groups = {};
  for (const c of all) { const g = c.name.split('/')[0]; (groups[g] = groups[g] || []).push(c.name); }
  box.innerHTML = `<div class="card overflow-hidden">
      <div class="tz-map"><svg preserveAspectRatio="none" aria-hidden="true"><path class="tz-land" d="${w.land}"/><path class="tz-dots" vector-effect="non-scaling-stroke" d="${all.map((c) => `M${c.x} ${c.y}h0`).join('')}"/></svg>
        <span class="tz-pin" aria-hidden="true"><svg viewBox="0 0 24 32"><path d="M12 31C12 31 23 19.5 23 11.5A11 11 0 1 0 1 11.5C1 19.5 12 31 12 31z"/><circle cx="12" cy="11.5" r="4"/></svg></span>
        <button class="tz-zoom" type="button" aria-label="Zoom in"><span data-icon="plus"></span></button></div>
      <label class="row"><span class="row-lead grow"><span class="row-text"><span class="row-label truncate tz-name"></span><span class="row-sub tz-now"></span></span></span><span class="row-trail"><span data-icon="updown" class="chev"></span></span>
        <select class="native-select" aria-label="Time zone">${known || !value ? '' : `<option value="${esc(value)}">${esc(value)}</option>`}<option value="UTC">UTC</option>${Object.entries(groups).map(([g, l]) => `<optgroup label="${g}">${l.map((z) => `<option value="${z}">${esc(zoneCity(z))}</option>`).join('')}</optgroup>`).join('')}</select></label>
      ${here ? `<button class="row accent tz-here" type="button"><span class="row-label truncate">Use This Device’s (${esc(zoneCity(here))})</span></button>` : ''}</div>`;
  hydrateIcons(box);
  const map = box.querySelector('.tz-map'), svgEl = map.querySelector('svg'), pin = box.querySelector('.tz-pin'), sel = box.querySelector('select'), zoomBtn = box.querySelector('.tz-zoom');
  let view = { x: 0, y: TOP, w: W }, zoomed = false, at = null, anim = 0;

  const height = () => view.w * H / W;
  function place() {
    svgEl.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${height()}`);
    pin.classList.toggle('hidden', !at);
    if (at) { pin.style.left = `${(at.x - view.x) / view.w * 100}%`; pin.style.top = `${(at.y - view.y) / height() * 100}%`; }
  }
  function frame(to) {   // glide to another part of the map
    const from = { ...view }, t0 = performance.now(), ms = canAnimate() ? 320 : 0;
    cancelAnimationFrame(anim);
    const step = (now) => {
      const k = ms ? Math.min(1, (now - t0) / ms) : 1, e = 1 - (1 - k) ** 3;
      for (const p of ['x', 'y', 'w']) view[p] = from[p] + (to[p] - from[p]) * e;
      place();
      if (k < 1 && box.isConnected) anim = requestAnimationFrame(step);
    };
    step(t0);
  }
  function look() {   // all of the world, or a quarter of it around the pin
    const w = zoomed ? W / 5 : W, h = w * H / W, c = at || { x: W / 2, y: TOP + H / 2 };
    frame({ x: clamp(c.x - w / 2, 0, W - w), y: clamp(c.y - h / 2, TOP, TOP + H - h), w });
  }
  function words() {
    setText(box.querySelector('.tz-name'), zoneCity(value) || 'Choose…');
    setText(box.querySelector('.tz-now'), value ? `${value} · ${zoneTime(value)}` : 'Tap the map, or choose from the list');
    sel.value = value;
  }
  function choose(zone, quiet) {
    const c = cityOf(zone);
    value = c ? c.name : zone; at = c || null;
    words(); look();
    if (!quiet) pick(value);
  }
  /* the pin goes where the finger is */
  function drag(e) {
    const r = map.getBoundingClientRect(), x = view.x + clamp((e.clientX - r.left) / r.width, 0, 1) * view.w, y = view.y + clamp((e.clientY - r.top) / r.height, 0, 1) * height();
    at = { x, y }; value = zoneAt(w, x, y); words(); place();
  }
  let held = false;
  map.addEventListener('pointerdown', (e) => { if (e.target.closest('.tz-zoom') || (e.button && e.pointerType === 'mouse')) return; held = true; cancelAnimationFrame(anim); map.setPointerCapture(e.pointerId); pin.classList.add('held'); LG.haptic(); drag(e); });
  map.addEventListener('pointermove', (e) => { if (held) drag(e); });
  for (const end of ['pointerup', 'pointercancel']) map.addEventListener(end, () => { if (!held) return; held = false; pin.classList.remove('held'); choose(value); });
  zoomBtn.addEventListener('click', () => { LG.haptic(); zoomed = !zoomed; zoomBtn.innerHTML = icon(zoomed ? 'minus' : 'plus'); setAttr(zoomBtn, 'aria-label', zoomed ? 'Zoom out' : 'Zoom in'); look(); });
  sel.addEventListener('change', (e) => { e.stopPropagation(); LG.haptic(); choose(sel.value); });
  if (here) box.querySelector('.tz-here').addEventListener('click', () => { LG.haptic(); choose(here); });
  const clock = setInterval(() => { if (box.isConnected && sel.isConnected) words(); else clearInterval(clock); }, 10000);
  choose(value, true);
}

/* More → Time Zone */
let zoneChosen = '';
function openZone(origin) {
  zoneChosen = S.server.tz;
  zonePicker($i('zone-box'), zoneChosen, (z) => { zoneChosen = z; });
  LG.push('zone', 'Time Zone', origin);
}
$i('zone-save').addEventListener('click', async () => {
  LG.haptic();
  try { S.settings = await api('PUT', '/api/settings', { timezone: zoneChosen }); await bootstrap(); LG.toast('Time zone saved', 'ok'); LG.back(); } catch (e) { fail(e); }
});
