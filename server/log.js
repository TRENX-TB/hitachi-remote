'use strict';
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const min = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] || 20;
/* Logs get pasted into bug reports, so an email address is shortened to its first letter */
const mask = (a) => (typeof a === 'string' ? a.replace(/([\w.%+-])[\w.%+-]*@([\w-]+(?:\.[\w-]+)+)/g, '$1***@$2') : a);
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
