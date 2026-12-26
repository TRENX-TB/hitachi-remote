'use strict';
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const min = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] || 20;
/* Logs get pasted into bug reports, so an email address is shortened to its first letter */
function mask(a) {
  if (typeof a !== 'string' || !a.includes('@')) return a;
  const parts = a.slice(0, 4000).split('@');
  for (let i = 0; i < parts.length - 1; i++) {
    if (!/^[\w-]+\.[\w-]/.test(parts[i + 1])) continue;   // no domain after it
    let from = parts[i].length;
    while (from && /[\w.%+-]/.test(parts[i][from - 1])) from--;
    if (from < parts[i].length) parts[i] = `${parts[i].slice(0, from + 1)}***`;
  }
  return parts.join('@');
}
function out(level, scope, args) {
  if (LEVELS[level] < min) return;
  const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`${t} ${level.toUpperCase().padEnd(5)} [${scope}]`, ...args.map(mask));
}
module.exports = (scope) => ({
  debug: (...a) => out('debug', scope, a),
  info: (...a) => out('info', scope, a),
  warn: (...a) => out('warn', scope, a),
  error: (...a) => out('error', scope, a),
});
