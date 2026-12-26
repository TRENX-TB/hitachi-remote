/* ------------------------------ a setup wizard, for any app on the kit ------------------------------
   Knows nothing about air conditioners: 14-setup.js says what is asked. The answers are one plain object (data), and the page
   is drawn from it. In a step's HTML:
     data-bind="units.0.name"    a field or select: what is typed goes there        data-redraw   … and draws the step again
     data-flip="demo"            a row with a switch: true or false
     data-add="units"            adds blank.units() to that list                    data-remove="units.1"   takes one out
     data-do="find:aircloud"     calls the step's actions.find('aircloud', button)
     data-file="restore"         a file input: calls the step's actions.restore(file)
   A step: { title, text, body(data), next, check(data), actions, drawn(root, data) }. drawn is for parts that draw themselves. check returns null, or { at: 'units.0.name', say: 'why not' }. */
function createWizard({ screen, title, data, blank = {}, steps, finish }) {
  const root = $i(`screen-${screen}`), back = $i('nav-back-btn');
  let at = 0, busy = false;
  const keys = (path) => path.split('.');
  const get = (path) => keys(path).reduce((o, k) => (o == null ? o : o[k]), data);
  const set = (path, value) => { const k = keys(path), last = k.pop(); k.reduce((o, x) => o[x], data)[last] = value; };

  function draw() {
    const all = steps(data), s = all[at], last = at === all.length - 1;
    root.innerHTML = `
      ${all.length > 1 ? `<div class="wiz-steps" role="img" aria-label="Step ${at + 1} of ${all.length}">${all.map((x, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}</div>` : ''}
      <h2 class="large-title" tabindex="-1">${esc(s.title)}</h2>
      <p class="wiz-text">${s.text}</p>
      <div class="stack-lg wiz-body">${s.body(data)}</div>
      <div class="wiz-foot"><button class="tint-btn big-btn" data-next>${esc(s.next || (last ? 'Finish' : 'Continue'))}</button></div>`;
    hydrateIcons(root);
    root.querySelectorAll('select').forEach(mirror);
    back.classList.toggle('hidden', at === 0);
    root.querySelector('[data-next]').disabled = busy;
    if (s.drawn) s.drawn(root, data);
  }
  function go(n) {
    const forward = n > at;
    at = n; draw(); window.scrollTo(0, 0);
    root.querySelector('.large-title').focus({ preventScroll: true });
    if (canAnimate()) root.animate([{ opacity: 0, transform: `translateX(${forward ? 24 : -24}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE });
  }
  /* why this step can't be left yet, next to the field it is about */
  function complain({ at: path, say }) {
    root.querySelectorAll('.wiz-error').forEach((e) => e.remove());
    const field = path && root.querySelector(`[data-bind="${path}"]`), row = field && field.closest('.row');
    if (!row) { LG.toast(say, 'warn'); return; }
    row.insertAdjacentHTML(row.classList.contains('block') ? 'beforeend' : 'afterend', `<div class="wiz-error" role="alert">${esc(say)}</div>`);
    field.setAttribute('aria-invalid', 'true');
    field.focus({ preventScroll: true }); row.scrollIntoView({ block: 'center', behavior: canAnimate() ? 'smooth' : 'auto' });
  }
  async function next() {
    if (busy) return;
    const all = steps(data), wrong = all[at].check && all[at].check(data);
    if (wrong) { complain(wrong); return; }
    if (at < all.length - 1) { history.pushState({ wizard: at + 1 }, ''); go(at + 1); return; }
    busy = true; draw();
    try { await finish(data); } catch (e) { busy = false; draw(); fail(e); }
  }

  root.addEventListener('input', (e) => {
    const path = e.target.dataset.bind;
    if (!path) return;
    set(path, e.target.value);
    e.target.removeAttribute('aria-invalid');
    const row = e.target.closest('.row'), err = row && (row.querySelector('.wiz-error') || (row.nextElementSibling && row.nextElementSibling.matches('.wiz-error') ? row.nextElementSibling : null));
    if (err) err.remove();
    if (e.target.tagName === 'SELECT') { LG.haptic(); mirror(e.target); if ('redraw' in e.target.dataset) draw(); }
  });
  root.addEventListener('change', async (e) => {
    if (!e.target.dataset.file || !e.target.files[0]) return;
    LG.haptic(); e.target.disabled = true;
    try { await steps(data)[at].actions[e.target.dataset.file](e.target.files[0]); } catch (err) { fail(err); }
    draw();
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); next(); } });
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-next], [data-flip], [data-add], [data-remove], [data-do]');
    if (!b || b.disabled) return;
    LG.haptic();
    if ('next' in b.dataset) next();
    else if (b.dataset.flip) { set(b.dataset.flip, !get(b.dataset.flip)); setSwitch(b.querySelector('.switch'), get(b.dataset.flip)); setTimeout(draw, canAnimate() ? 260 : 0); }
    else if (b.dataset.add) {
      const list = b.dataset.add, n = get(list).push(blank[list](data)) - 1;
      draw();
      const first = root.querySelector(`input[data-bind^="${list}.${n}."]`);
      if (first) first.focus();
    } else if (b.dataset.remove) { const k = keys(b.dataset.remove), i = Number(k.pop()); get(k.join('.')).splice(i, 1); draw(); }
    else {
      const [name, arg] = b.dataset.do.split(':'), label = b.innerHTML;
      b.disabled = true; if (b.dataset.busy) b.textContent = b.dataset.busy;
      try { await steps(data)[at].actions[name](arg, b); draw(); } catch (err) { b.disabled = false; b.innerHTML = label; if (err.at) complain(err); else fail(err); }
    }
  });
  /* Back (the header's button, the browser's, a swipe) goes one step back. Without these the kit's own would leave the page.
     'wizardback' is the browser's popstate, handed on by the first script in body.html. */
  back.addEventListener('click', (e) => { e.stopImmediatePropagation(); LG.haptic(); if (!busy) history.back(); }, true);
  addEventListener('wizardback', (e) => go(Math.min((e.detail && e.detail.wizard) || 0, steps(data).length - 1)));
  addEventListener('touchstart', (e) => { if (e.touches[0].clientX <= 24) e.stopPropagation(); }, { capture: true, passive: true });

  html.classList.add('in-setup');
  LG.push(screen, title);
  history.replaceState({ wizard: 0 }, '');
  draw();
}
