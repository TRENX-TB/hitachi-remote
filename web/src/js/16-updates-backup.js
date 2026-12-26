/* ------------------------------ updates, backup, reset ------------------------------ */
function renderUpdate() {
  const u = S.update, when = u && u.checkedAt ? ago(u.checkedAt) : 'Not yet';
  if (!u) return;
  setText($i('ab-update'), u.newer ? `Version ${u.latest} is available` : u.latest ? 'Up to date' : 'Check for a new version');
  setClass($i('ab-update'), `row-sub${u.newer ? ' is-new' : ''}`);
  setText($i('up-now'), u.current); setText($i('up-latest'), u.latest || '—'); setText($i('up-when'), when);
  setText($i('up-foot'), u.error ? `${u.error}.` : u.newer ? 'A newer version is ready. The app never updates itself: you do that on your server.' : u.latest ? 'You have the newest version.' : 'Tap Check Now to look.');
  setSwitch($i('sw-update'), !!(S.settings && S.settings.updateCheck));
  $i('up-new').classList.toggle('hidden', !u.newer || !u.notes);
  setHTML($i('up-notes'), esc(u.notes || '').replace(/\n/g, '<br>'));
  updateBadge();
}
$i('up-check').addEventListener('click', async (e) => {
  LG.haptic();
  const btn = e.currentTarget; btn.disabled = true;
  try { S.update = await api('POST', '/api/update/check'); renderUpdate(); LG.toast(S.update.error || (S.update.newer ? `Version ${S.update.latest} is available` : 'Up to date'), S.update.error ? 'warn' : 'ok'); } catch (err) { fail(err); }
  btn.disabled = false;
});
$i('up-auto').addEventListener('click', async () => {
  LG.haptic();
  try { S.settings = await api('PUT', '/api/settings', { updateCheck: !S.settings.updateCheck }); renderUpdate(); } catch (e) { fail(e); }
});

/* A backup is only read here to be sent to the app's own server, which checks all of it. */
async function importBackup(file) {
  if (!file) return null;
  if (file.size > 32 * 1024 * 1024) throw new Error('That file is too big to be a backup');
  let data; try { data = JSON.parse(await file.text()); } catch (e) { throw new Error('That isn’t a backup file'); }
  return api('POST', '/api/backup', data);
}
function importedText(r) {
  const n = r.energy + r.climate, parts = [n ? `${n.toLocaleString()} readings` : '', r.schedules ? `${r.schedules} schedule${r.schedules === 1 ? '' : 's'}` : '', r.units ? `${r.units} air conditioner${r.units === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.length ? `Added ${parts.join(', ')}` : 'Everything in it was here already';
}
$i('bk-export').addEventListener('click', (e) => { if (S.settings.demo) { e.preventDefault(); LG.toast('Turn Demo Mode off first: its history is made up', 'warn'); } });
$i('bk-file').addEventListener('change', async (e) => {
  const input = e.target;
  LG.haptic(); setText($i('bk-import-sub'), 'Importing…');
  try { const r = await importBackup(input.files[0]); if (r) { S.en.data = S.cl.data = null; await bootstrap(); LG.toast(importedText(r), 'ok'); } } catch (err) { fail(err); }
  input.value = ''; setText($i('bk-import-sub'), 'Adds what isn’t here yet');
});

$i('rs-setup').addEventListener('click', (e) => confirmTap(e.currentTarget, 'Tap Again to Start Setup', async () => {
  try { await api('POST', '/api/reset', { what: 'setup' }); location.replace('/setup'); } catch (err) { fail(err); }
}));
$i('rs-word').addEventListener('input', (e) => { $i('rs-erase').disabled = e.target.value.trim().toUpperCase() !== 'ERASE'; });
$i('rs-erase').addEventListener('click', async (e) => {
  LG.haptic(); e.currentTarget.disabled = true;
  try { await api('POST', '/api/reset', { what: 'everything', confirm: 'ERASE' }); store('boot', null); location.replace('/setup'); } catch (err) { fail(err); }
});
