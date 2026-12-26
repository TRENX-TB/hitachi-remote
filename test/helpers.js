'use strict';
/* Starts the real server in demo mode, on a free port, with its data in a folder of its own. */
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/* setup: false leaves the app as it is on the very first start; otherwise it is set up with the demo units */
async function start(env = {}, { setup = true } = {}) {
  const port = await freePort();
  const dir = env.CONFIG_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'hitachi-remote-test-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { PATH: process.env.PATH, NODE_ENV: 'production', TZ: 'Europe/London', ...env, PORT: String(port), CONFIG_DIR: dir },
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });

  // a plain request, so a test can send any header, including Host and Origin
  const send = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch (e) {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject); req.end(data);
  });

  for (let i = 0; ; i++) {
    try { if ((await send('GET', '/api/health')).status === 200) break; } catch (e) { if (i > 100 || child.exitCode !== null) throw new Error(`the server didn't start:\n${log}`); }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (setup) await send('POST', '/api/setup', { body: { demo: true } });
  return {
    port, dir, log: () => log,
    get: (url, o) => send('GET', url, o),
    post: (url, body = {}, o = {}) => send('POST', url, { ...o, body }),
    put: (url, body, o = {}) => send('PUT', url, { ...o, body }),
    patch: (url, body, o = {}) => send('PATCH', url, { ...o, body }),
    del: (url, o) => send('DELETE', url, o),
    stop: () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.on('exit', resolve); child.kill(); }),
  };
}

module.exports = { start };
