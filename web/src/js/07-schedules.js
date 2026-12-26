/* ------------------------------ schedules & history ------------------------------ */
/* On / Off timers for the unit on the Remote: tap a button, pick how long; tap again to change or cancel */
const TIMER_MINS = [30, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720];
const durText = (m) => (m < 60 ? `${m} min` : `${+(m / 60).toFixed(1)} hour${m === 60 ? '' : 's'}`);
function timerOf(slot, on) { return S.timers.filter((t) => t.unit === slot && (t.action.power !== false) === on).sort((a, b) => a.run_at - b.run_at)[0]; }
function renderTimers() {
  const card = $i('c-main'), slot = S.sel;
  if (!card || !S.units[slot]) return;
  const parts = [];
  for (const kind of ['on', 'off']) {
    const btn = card.querySelector(`[data-timer="${kind}"]`), t = timerOf(slot, kind === 'on');
    btn.classList.toggle('is-active', !!t);
    setText(R(card, kind === 'on' ? 'ton' : 'toff'), t ? `${kind === 'on' ? 'On' : 'Off'} ${countdown(t.run_at - Date.now()).replace(/ h /, 'h ').replace(/ min$/, 'm').replace(/ h$/, 'h')}` : `${kind === 'on' ? 'On' : 'Off'} Timer`);
    if (t) parts.push(`${kind === 'on' ? 'On' : 'Off'} at ${hm(t.run_at)}`);
    const sel = btn.querySelector('select');
    const html = `<option value="" disabled selected>${kind === 'on' ? 'Turn on in…' : 'Turn off in…'}</option>${t ? '<option value="cancel">Cancel timer</option>' : ''}${TIMER_MINS.map((m) => `<option value="${m}">${durText(m)}</option>`).join('')}`;
    if (sel.dataset.k !== html) { sel.innerHTML = html; sel.dataset.k = html; }
  }
  setText(R(card, 'timerv'), parts.join(' · '));
}

function renderSchedules() {
  const list = S.schedules;
  setHTML($i('sched-list'), list.length ? list.map((s) => {
    const on = s.action.power !== false;
    return `<div class="row" role="button" tabindex="0" data-sched="${s.id}" data-kw="schedule ${esc(s.name)}">
      <span class="row-lead grow"><span class="tile" style="--t:${on ? (MODE[s.action.mode] || { color: '#30d158' }).color : '#8e8e93'}">${svg(on ? (MODE[s.action.mode] || { icon: 'power' }).icon : 'power')}</span>
      <span class="row-text"><span class="row-label truncate">${s.time} · ${esc(daysText(s.days))}</span><span class="row-sub">${s.name ? `${esc(s.name)} — ` : ''}${esc(unitName(s.unit))} → ${esc(actionText(s.action))}</span></span></span>
      <span class="row-trail"><button class="sw-btn" data-schedtoggle="${s.id}" aria-label="Enabled"><span class="switch" role="switch" aria-checked="${s.enabled}"><span class="knob"></span></span></button>${CHEV}</span></div>`;
  }).join('') : `<div class="row static"><span class="row-lead"><span class="tile" style="--t:#8e8e93">${svg('calendar')}</span><span class="row-text"><span class="row-label" style="color:var(--label2)">No schedules yet</span><span class="row-sub">Tap Add, e.g. weekdays 22:00 → Cool 20°</span></span></span></div>`);
  setText($i('sched-foot'), `Schedules run on the server in its time zone (${S.server.tz || '—'}), so they work with this page closed.`);
}

const SRC = { user: ['hand', '#0a84ff'], schedule: ['calendar', '#bf5af2'], timer: ['timer', '#ff9f0a'], system: ['gear', '#8e8e93'] };
function renderHistory() {
  const list = S.log.slice(0, 8);
  setHTML($i('history-list'), list.length ? list.map((e) => {
    const [ic, c] = SRC[e.source] || SRC.system;
    return `<div class="row static"><span class="row-lead grow"><span class="tile" style="--t:${c}">${svg(ic)}</span><span class="row-text"><span class="row-label small">${esc(e.text)}</span><span class="row-sub truncate">${e.unit ? esc(nm(e.unit)) + ' · ' : ''}${esc(ago(e.ts))}</span></span></span></div>`;
  }).join('') : `<div class="row static"><span class="row-label" style="color:var(--label2)">Nothing yet</span></div>`);
}
