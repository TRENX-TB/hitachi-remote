'use strict';
/* What stands between the network and the app, in the order it is checked:
   1. headers that tell the browser what the page may load and who may frame it
   2. a limit on requests per address
   3. the address the app was opened at, so a website can't point its own name at it (DNS rebinding)
   4. an optional login (APP_PASSWORD), with a limit on wrong ones
   5. changes must come from the app's own page or from a script, not from another website (CSRF)
   6. a stricter limit on what makes the server work hard */
const crypto = require('crypto');
const net = require('net');
const config = require('./config');
const log = require('./log')('security');

/* names that only exist on a home network, and any plain IP address */
const LOCAL_NAME = /^[^.]+$|\.(local|lan|home|internal|localdomain|home\.arpa|ts\.net)$/;
const urlOf = (s) => { try { return new URL(s); } catch (e) { return null; } };
function allowedHost(header) {
  if (!header || config.login.password || config.allowedHosts.includes('*')) return true;   // with a login, a borrowed name gets a stranger nowhere
  const u = urlOf(`http://${header}`);
  if (!u) return false;
  const name = u.hostname.replace(/\.$/, '');
  return !!net.isIP(name.replace(/^\[|\]$/g, '')) || LOCAL_NAME.test(name) || config.allowedHosts.includes(name);
}

/* Browsers say which page a change comes from. Scripts (curl, Home Assistant) say nothing, and are let through. */
function fromOurPage(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const site = req.headers['sec-fetch-site'];   // only sent over https and to localhost
  if (site) return site === 'same-origin' || site === 'none';
  if (!req.headers.origin) return true;
  const from = urlOf(req.headers.origin);
  return !!from && (from.host === req.headers.host || config.allowedHosts.includes(from.hostname));
}

/* ---------- login ---------- */
/* Both sides go into boxes of the same size before they are compared, so the time it takes says nothing about how much was right.
   16 KB is the most a browser can send in its headers. */
function box(s) { const b = Buffer.alloc(16388), text = Buffer.from(s, 'utf8'); b.writeUInt32BE(text.length); text.copy(b, 4); return b; }
const expected = config.login.password ? box(`${config.login.username}:${config.login.password}`) : null;
function login(req) {   // 'ok', 'none' (nothing sent yet) or 'wrong'
  if (!expected) return 'ok';
  const m = /^Basic\s+(\S+)$/i.exec(req.headers.authorization || '');
  if (!m) return 'none';
  return crypto.timingSafeEqual(box(Buffer.from(m[1], 'base64').toString('utf8')), expected) ? 'ok' : 'wrong';
}

/* ---------- limits ---------- */
function counter(ms) {   // how often each key was seen in the current window
  const seen = new Map();
  setInterval(() => seen.clear(), ms).unref();
  return {
    get: (key) => seen.get(key) || 0,
    add(key) { if (seen.size > 5000) seen.clear(); const n = (seen.get(key) || 0) + 1; seen.set(key, n); return n; },
  };
}
const PER_MINUTE = 600, COSTLY_PER_MINUTE = 60, WRONG_LOGINS = 10;
const COSTLY = /^\/api\/(esphome\/scan|connection\/test|sensors\/list|weather\/(search|refresh)|energy\/recalculate|data\/clear|backup|reset|setup|update\/check|(energy|climate)\/export\.csv)\/?$/i;
const requests = counter(60e3), costly = counter(60e3), wrong = counter(5 * 60e3);

/* ---------- headers ---------- */
/* The page's scripts are written into it, so the browser is given the fingerprint of each one, and of each button's
   onclick: anything else that finds its way into the page doesn't run. */
function pagePolicy(html) {
  const accents = [...new Set([...html.matchAll(/data-accent="?(\w+)/g)].map((m) => m[1]))];   // setAccent('${name}') is one button per colour
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1]);
  const handlers = [...html.matchAll(/ on[a-z]+="([^"]+)"/g)].flatMap(([, code]) => (/\$\{\w+\}/.test(code) ? accents.map((a) => code.replace(/\$\{\w+\}/, a)) : [code]));
  const prints = [...new Set([...scripts, ...handlers])].map((s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`);
  return [
    "default-src 'none'",
    `script-src 'unsafe-hashes' ${prints.join(' ')}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data: blob:",   // the glass takes its pictures as data: images
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors 'self' ${config.frameAncestors}`.trim(),
  ].join('; ');
}

/* what may be fetched without the login: nothing in these says anything about the home */
const OPEN = /^\/(api\/health|manifest\.webmanifest|favicon[\w.-]*|icon-\d+\.png|apple-touch-icon\.png)$/;

function guard(html) {
  const policy = pagePolicy(html);
  const refuse = (req, res, status, error) => (req.path.startsWith('/api/') ? res.status(status).json({ error }) : res.status(status).type('text/plain').send(error));
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (OPEN.test(req.path)) return next();
    if (requests.add(req.ip) > PER_MINUTE) return refuse(req, res.set('Retry-After', '60'), 429, 'Too many requests. Try again in a minute.');   // before anything else is worked out, the login included
    if (!allowedHost(req.headers.host)) {
      log.warn(`refused a request for "${String(req.headers.host).slice(0, 80)}": add it to ALLOWED_HOSTS if it is yours`);
      return refuse(req, res, 403, 'This address isn’t on the app’s list. If it’s yours, add it to the ALLOWED_HOSTS setting of the container.');
    }
    if (wrong.get(req.ip) >= WRONG_LOGINS) return refuse(req, res.set('Retry-After', '300'), 429, 'Too many wrong passwords. Try again in 5 minutes.');
    const who = login(req);
    if (who !== 'ok') {
      if (who === 'wrong' && wrong.add(req.ip) === WRONG_LOGINS) log.warn(`${WRONG_LOGINS} wrong passwords from ${req.ip}`);
      return refuse(req, res.set('WWW-Authenticate', 'Basic realm="Hitachi Remote", charset="UTF-8"'), 401, 'Sign in first');
    }
    if (!fromOurPage(req)) return refuse(req, res, 403, 'That request came from another website');
    if (COSTLY.test(req.path) && costly.add(req.ip) > COSTLY_PER_MINUTE) {
      return refuse(req, res.set('Retry-After', '60'), 429, 'Too many requests. Try again in a minute.');
    }
    next();
  };
}

module.exports = { guard };
