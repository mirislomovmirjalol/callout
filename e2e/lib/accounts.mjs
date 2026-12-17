// Helpers for accounts.mjs: a cookie-jar HTTP client (Node's fetch has none) and a tiny check runner.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
export const failures = () => failed;
export function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  (' + detail + ')' : ''}`);
  return ok;
}
export async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await Promise.resolve(fn()).catch(() => undefined);
    if (v) return v;
    await sleep(50);
  }
  return false;
}

// Every run starts somewhere else, so one run does not spend the per-address limits of the next.
let ipCounter = 1 + Math.floor(Math.random() * 8_000_000);
export class Client {
  constructor(base, name = '', ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36') {
    this.base = base;
    this.name = name;
    this.ua = ua;
    // Cloudflare overwrites this header in production; locally it lets each test client be its own visitor.
    this.ip = `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter++ & 255}`;
    this.jar = new Map();
    this.lastSetCookie = [];
  }
  get cookie() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method, path, body, { origin = this.base, headers = {} } = {}) {
    const h = { 'User-Agent': this.ua, 'CF-Connecting-IP': this.ip, ...headers };
    if (origin) h.Origin = origin;
    if (this.cookie) h.Cookie = this.cookie;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(this.base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    this.lastSetCookie = res.headers.getSetCookie();
    for (const line of this.lastSetCookie) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (v === '' || /Max-Age=0/i.test(line)) this.jar.delete(k);
      else this.jar.set(k, v);
    }
    let json = null;
    const text = await res.text();
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  get(path, opts) { return this.req('GET', path, undefined, opts); }
  post(path, body = {}, opts) { return this.req('POST', path, body, opts); }
  patch(path, body = {}, opts) { return this.req('PATCH', path, body, opts); }
  del(path, body = {}, opts) { return this.req('DELETE', path, body, opts); }
  // The cookie header as a WebSocket handshake would send it.
  wsHeaders() {
    return { Origin: this.base, 'CF-Connecting-IP': this.ip, ...(this.cookie ? { Cookie: this.cookie } : {}), 'User-Agent': this.ua };
  }
}

/** Starts `wrangler dev` with the test build and a fresh local D1, unless BASE_URL says one is running. */
export async function startServer() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL.replace(/\/$/, ''), stop() {} };
  const here = dirname(fileURLToPath(import.meta.url));
  const cloud = join(here, '..', '..', 'cloud');
  const port = process.env.PORT || '8788';
  const persist = join(cloud, '.wrangler-test-e2e');
  spawnSync('rm', ['-rf', persist]);
  spawnSync('mkdir', ['-p', join(cloud, 'dist')]);
  spawnSync('sh', ['-c', '[ -f dist/index.html ] || echo "<!doctype html><title>t</title>" > dist/index.html'], { cwd: cloud });
  const mig = spawnSync('npx', ['-y', 'wrangler@4', 'd1', 'migrations', 'apply', 'DB', '--local', '--config', 'wrangler.test.toml', '--persist-to', persist], { cwd: cloud, encoding: 'utf8' });
  if (mig.status !== 0) throw new Error('migrations failed: ' + mig.stdout + mig.stderr);
  const proc = spawn('npx', ['-y', 'wrangler@4', 'dev', '--config', 'wrangler.test.toml', '--persist-to', persist, '--port', port], { cwd: cloud, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const base = `http://localhost:${port}`;
  const ready = await until(async () => (await fetch(base + '/healthz')).ok, 240_000);
  if (!ready) { proc.kill(); throw new Error('wrangler dev did not start:\n' + log.slice(-2000)); }
  return { base, stop: () => proc.kill() };
}

export function ws(base, path, headers = {}) {
  const url = base.replace(/^http/, 'ws') + path;
  const sock = new WebSocket(url, { headers });
  const events = [];
  const waiters = [];
  sock.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    events.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const opened = new Promise((res, rej) => { sock.addEventListener('open', res); sock.addEventListener('error', () => rej(new Error('ws error'))); sock.addEventListener('close', (e) => { rej(new Error('closed ' + e.code)); }); });
  return {
    sock, events, opened,
    send: (m) => sock.send(JSON.stringify(m)),
    wait: (pred, ms = 5000) => {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); resolve(null); } }, ms);
      });
    },
    close: () => sock.close(),
  };
}
