/* ------------------------------ theme: Light, Dark or Colourful ------------------------------ */
const THEMES = ['light', 'dark', 'colourful'];
function currentTheme() { return html.classList.contains('colourful') ? 'colourful' : html.classList.contains('dark') ? 'dark' : 'light'; }

function setAppTheme(t) {
  if (!THEMES.includes(t)) t = 'dark';
  const wasC = html.classList.contains('colourful');
  html.classList.toggle('colourful', t === 'colourful');
  const base = t === 'colourful' ? load('ctone', 'dark') : t;   // Colourful has its own light or dark style
  sset(LG_KEY + 'theme', base);
  applyTheme(base);
  store('apptheme', t);
  if (t === 'colourful') setMood(moodNow(), true);
  if (wasC !== (t === 'colourful')) refreshGlass();
  syncThemeUi();
}
function setColourTone(tone) {
  store('ctone', tone === 'light' ? 'light' : 'dark');
  if (currentTheme() === 'colourful') { sset(LG_KEY + 'theme', load('ctone', 'dark')); applyTheme(load('ctone', 'dark')); syncThemeUi(); }
}
function cycleTheme() { haptic(); setAppTheme(THEMES[(THEMES.indexOf(currentTheme()) + 1) % 3]); }
function syncThemeUi() {
  const t = currentTheme();
  if (segSetters.theme) segSetters.theme(t);
  if (segSetters.ctone) segSetters.ctone(html.classList.contains('dark') ? 'dark' : 'light');
  $i('colour-tone')?.classList.toggle('hidden', t !== 'colourful');
  setIcon($i('hdr-theme-ic'), t === 'light' ? 'sun' : t === 'dark' ? 'moon' : 'palette');
  if (t === 'colourful') $i('meta-theme-color')?.setAttribute('content', getComputedStyle(html).getPropertyValue('--mbg').trim() || '#000000');
}
/* the glass keeps pictures of each screen; tell it they're out of date (two separate changes it watches) */
function refreshGlass() { const k = html.dataset.icons; html.dataset.icons = `${k}~`; setTimeout(() => { html.dataset.icons = k; }, 0); }

/* ------------------------------ motion: everything springs (all of it skipped with Reduce Motion) ------------------------------ */
let spring;
function play(el, frames, opts) {   // one spring animation (the glass waits for it to end before it takes a picture)
  spring = spring || getComputedStyle(html).getPropertyValue('--spring').trim();
  el.animate(frames, { easing: spring, ...opts });
}
function pop(el, s = 1.14) {   // lands a little off its size and springs to rest (from the side its text is aligned to)
  if (!el || !canAnimate()) return;
  const al = getComputedStyle(el).textAlign, o = /left|start/.test(al) ? 'left center' : /right|end/.test(al) ? 'right center' : 'center';
  play(el, [{ transform: `scale(${s})`, transformOrigin: o }, { transform: 'none', transformOrigin: o }], { duration: 392 });
}
function setNum(el, t, asHtml) {   // a number or label that changes springs once (not on the first render)
  if (!el) return;
  const before = el.textContent;
  (asHtml ? setHTML : setText)(el, t);
  if (before && before !== '—' && before !== el.textContent) pop(el, 1.12);
}
function rise(screen) {   // first load: the first items rise in one after another (after that the kit animates every change of screen)
  if (!canAnimate()) return;
  const items = [...$i(`screen-${screen}`).querySelectorAll('[data-card], .stack-lg > :not(.stack-lg)')]
    .filter((el) => { const r = el.getBoundingClientRect(); return el.offsetParent && r.bottom > 0 && r.top < innerHeight; });
  items.slice(0, 8).forEach((el, i) => play(el, [{ opacity: 0, transform: 'translateY(22px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 455, delay: i * 38.5, fill: 'backwards' }));
}
// With Reduce Motion there is no animation for the glass to wait for, so its picture may show a button still pressed: take another
document.addEventListener('click', () => { if (!canAnimate()) setTimeout(() => GLens.invalidate(), 250); });
// nothing springs while the page first fills in; after that a newly chosen button may, and the mood colour glides
let motionReady = false;
setTimeout(() => { motionReady = true; }, 3000);
function moodNow() { const u = U(S.sel); return !u || !u.power || !u.online ? 'off' : u.leaveHome ? 'heat' : (MODE[u.mode] ? u.mode : 'cool'); }
let mood;
function setMood(m, force) {
  if (m !== mood) store('mood', mood = m);
  // only Colourful takes its colour from the mood, so the class is left alone in Light and Dark
  if (!html.classList.contains('colourful') || (!force && html.classList.contains(`mood-${m}`))) return;
  const fade = motionReady && canAnimate();
  if (fade) { html.classList.add('mood-fade'); clearTimeout(setMood.t); setMood.t = setTimeout(() => { html.classList.remove('mood-fade'); syncThemeUi(); refreshGlass(); }, 364); }   // the status bar takes the colour once it has arrived
  ['cool', 'heat', 'dry', 'fan', 'auto', 'off'].forEach((x) => html.classList.toggle(`mood-${x}`, x === m));
  if (!fade) requestAnimationFrame(syncThemeUi);
}

// The kit caps the Low glass at 30 frames a second; here it draws every frame like the others
PERF_NOTES.low = 'Light refraction, no colour split';
const kitSync = GLens.sync, kitKeepUp = GLens.keepUp;
GLens.sync = function () { kitSync.call(this); this.tier.fps = 0; };
GLens.keepUp = function (dt) { if (this.level() !== 'low') kitKeepUp.call(this, dt); };   // nothing lower to step down to
// a slider seen through the glass keeps its own colour: the kit fills it with the lens's, which Colourful makes easier to read
const kitRangeEl = GLens.rangeEl;
GLens.rangeEl = function (o, cs, pal) { return kitRangeEl.call(this, o, cs, { ...pal, acc: `rgb(${cs.getPropertyValue('--accent').trim().split(/\s+/).join(', ')})` }); };

/* the page's name in the top bar stays in the middle of the screen: how much room the wider side of the bar takes (app.css) */
(() => {
  const bar = document.querySelector('.hdr'), sides = [bar.querySelector('.hdr-left'), document.getElementById('header-ctrls')];
  const measure = () => bar.style.setProperty('--hdr-side', Math.max(...sides.map((el) => el.offsetWidth)) + 'px');
  const watch = new ResizeObserver(measure); sides.forEach((el) => watch.observe(el)); measure();
})();
