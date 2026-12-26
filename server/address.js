'use strict';
/* Addresses that people type in: tidying them, and calling the one of Home Assistant. */
const net = require('net');
const dns = require('dns').promises;

/* without the slashes at the end. A plain loop: a pattern like /\/+$/ can take half a minute over a long row of slashes */
function trimSlashes(v) {
  const s = String(v ?? '').trim();
  let end = s.length;
  while (end && s[end - 1] === '/') end--;
  return s.slice(0, end);
}

/* Never an address of the app's own surroundings: link-local ones are where hosting companies keep their servers' secrets (169.254.169.254),
   and nothing in a home is reached there. Home networks and this machine itself are fine: that is where Home Assistant is. */
const NEVER = new net.BlockList();
NEVER.addSubnet('169.254.0.0', 16, 'ipv4'); NEVER.addSubnet('0.0.0.0', 8, 'ipv4'); NEVER.addSubnet('224.0.0.0', 3, 'ipv4');
NEVER.addSubnet('fe80::', 10, 'ipv6'); NEVER.addSubnet('ff00::', 8, 'ipv6'); NEVER.addAddress('::', 'ipv6'); NEVER.addAddress('fd00:ec2::254', 'ipv6');
const forbidden = (ip) => { const kind = net.isIP(ip); return !!kind && NEVER.check(ip, kind === 6 ? 'ipv6' : 'ipv4'); };
const REFUSED = 'That address can’t be used';
/* the name may lead to such an address too */
async function check(url) {
  const { hostname } = new URL(url), host = hostname.replace(/^\[|\]$/g, '');
  if (forbidden(host)) throw new Error(REFUSED);
  if (net.isIP(host)) return;
  let found = []; try { found = await dns.lookup(host, { all: true }); } catch (e) { return; }   // not found: the request itself says so
  if (found.some((a) => forbidden(a.address))) throw new Error(REFUSED);
}

/* A request to Home Assistant. It isn't followed to anywhere else, so the token only goes where it was meant to. */
async function fetchHa(base, path, { token, ms = 8000, ...options }) {
  await check(base);
  const r = await fetch(base + path, { ...options, redirect: 'manual', headers: { Authorization: `Bearer ${token}`, ...options.headers }, signal: AbortSignal.timeout(ms) });
  if (r.status >= 300 && r.status < 400) throw new Error('That address sends the app on to another one. Enter the address Home Assistant itself has (http or https matters)');
  return r;
}

module.exports = { trimSlashes, forbidden, fetchHa, REFUSED };
