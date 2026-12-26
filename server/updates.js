'use strict';
/* Is there a newer version? Reads two public files of the project on GitHub: package.json for the version, CHANGELOG.md for what is new.
   Nothing is sent but the request itself, nothing is downloaded to run, and the app never updates itself: what comes back is treated
   as untrusted (one fixed address, no redirects, a size limit, a strict version number, plain text). */
const config = require('./config');
const settings = require('./settings');
const setup = require('./setup');
const log = require('./log')('updates');

const DAY = 24 * 3600e3, AGAIN = 60e3;   // by itself once a day; by hand at most once a minute
const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
let last = { latest: null, notes: '', checkedAt: null, error: null }, running = null;

const newer = (a, b) => { const x = VERSION.exec(a), y = VERSION.exec(b); for (let i = 1; x && y && i < 4; i++) if (x[i] !== y[i]) return Number(x[i]) > Number(y[i]); return false; };

async function read(file, max) {
  const res = await fetch(`${config.updateUrl}/${file}`, { redirect: 'error', signal: AbortSignal.timeout(10e3), headers: { 'User-Agent': 'hitachi-remote' } });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const parts = []; let size = 0;
  for await (const chunk of res.body) { size += chunk.length; if (size > max) throw new Error('The answer was too long'); parts.push(chunk); }
  return Buffer.concat(parts).toString('utf8');
}
/* the changelog's entries for the versions after this one, without the Markdown signs */
function notesFrom(text) {
  return text.split(/^## /m).slice(1).filter((s) => newer(s.split('\n')[0].trim(), config.version)).map((s) => s.trim()).join('\n\n')
    .replace(/\*\*|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\n {2,}/g, ' ').slice(0, 4000);
}
async function look() {
  try {
    const { version } = JSON.parse(await read('package.json', 64e3));
    if (!VERSION.test(version)) throw new Error('GitHub sent no version number');
    last = { latest: version, notes: newer(version, config.version) ? notesFrom(await read('CHANGELOG.md', 512e3).catch(() => '')) : '', checkedAt: Date.now(), error: null };
    if (newer(version, config.version)) log.info(`version ${version} is available`);
  } catch (e) {
    last = { ...last, checkedAt: Date.now(), error: e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'Couldn’t reach GitHub' : e instanceof SyntaxError ? 'GitHub sent something unexpected' : e.message };
    log.debug('check failed:', e.message);
  }
}
const status = () => ({ current: config.version, ...last, newer: !!last.latest && newer(last.latest, config.version) });
async function check() {
  if (!running && Date.now() - (last.checkedAt || 0) > AGAIN) running = look().finally(() => { running = null; });
  await running;
  return status();
}

/* once a day, unless it is switched off; not before the app has been set up */
function start(onChange) {
  const tick = async () => {
    if (!settings.get().updateCheck || setup.needed() || Date.now() - (last.checkedAt || 0) < DAY - 3600e3) return;
    await check(); onChange();
  };
  setTimeout(tick, 60e3).unref(); setInterval(tick, 3600e3).unref();
}

module.exports = { status, check, start };
