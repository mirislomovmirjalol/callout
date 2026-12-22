// The service worker (web/public/sw.js, docs/service-worker.md): offline second visit, a deploy during a call, the
// next launch after it, and the kill switch.
//
//   ./scripts/e2e.sh shell      or      node shell.mjs
//
// It "deploys" by itself: three builds (this code, the same code tagged as a second build, the kill switch) are copied
// one after another into the folder of its own Go server. BASE_URL is not used.
import { chromium } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = mkdtempSync(path.join(tmpdir(), 'callout-shell.'));
const PORT = 8900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const LIVE = path.join(TMP, 'live');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
}
async function until(fn, ms = 20_000, step = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(step);
  }
  return false;
}

const build = (name, env = {}) =>
  execFileSync('pnpm', ['exec', 'vite', 'build', '--logLevel', 'error', '--outDir', path.join(TMP, name), '--emptyOutDir'], {
    cwd: path.join(ROOT, 'web'), env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'],
  });
/** As a real deploy: the files of the build before are gone. */
function deploy(name) {
  for (const f of readdirSync(TMP).includes('live') ? readdirSync(LIVE) : []) rmSync(path.join(LIVE, f), { recursive: true });
  cpSync(path.join(TMP, name), LIVE, { recursive: true });
}
const idOf = (name) => readFileSync(path.join(TMP, name, 'index.html'), 'utf8').match(/callout-build" content="([\w-]+)"/)[1];

build('one');
build('two', { CALLOUT_BUILD_TAG: 'second' });
build('kill', { CALLOUT_SW: 'kill' });
const ONE = idOf('one');
const TWO = idOf('two');
deploy('one');
execFileSync('go', ['build', '-o', path.join(TMP, 'callout'), '.'], { cwd: path.join(ROOT, 'server') });
const server = spawn(path.join(TMP, 'callout'), ['-tunnel=false', '-addr', `127.0.0.1:${PORT}`, '-dist', LIVE], { stdio: 'ignore' });

const browser = await chromium.launch();
try {
  await until(async () => (await fetch(`${BASE}/healthz`)).ok);
  const context = await browser.newContext({ permissions: ['microphone'] });
  await context.addInitScript(() => {
    if (!location.protocol.startsWith('http')) return; // the blank page has no storage
    localStorage.setItem('callout.settings.v2', JSON.stringify({ nickname: 'Shell', cues: false }));
    localStorage.setItem('callout.intro.v1', '1');
    localStorage.setItem('callout.onboarded.v1', '1');
    navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
    // Playwright pages always count as visible; the test decides instead.
    let hidden = false;
    Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
    window.__hide = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  });
  const errors = [];
  context.on('weberror', (e) => errors.push(e.error().message));
  const pageBuild = (p) => p.evaluate(() => document.querySelector('meta[name="callout-build"]')?.content);
  const cacheKeys = (p) => p.evaluate(() => caches.keys());
  const workers = (p) => p.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { installing: !!r?.installing, waiting: !!r?.waiting, active: r?.active?.state ?? null };
  });
  const rendered = (p) => p.evaluate(() => document.getElementById('root').children.length > 0);

  // ---- first visit, then offline
  const page = await context.newPage();
  await page.goto(BASE);
  check('first visit: the worker installs and takes over', await until(() => page.evaluate(() => !!navigator.serviceWorker.controller)));
  check('its cache holds the whole build', await page.evaluate(async (id) => (await (await caches.open(`callout-build-${id}`)).keys()).length, ONE)
    === readdirSync(path.join(TMP, 'one/assets')).length + readdirSync(path.join(TMP, 'one/worklets')).filter((f) => !f.startsWith('.')).length + 2);
  await context.setOffline(true);
  await page.goto(`${BASE}/some-room`);
  check('second visit offline: the app opens', (await until(() => rendered(page), 5000)) && (await pageBuild(page)) === ONE);
  await page.goto(`${BASE}/deck-tab`);
  check('offline: the deck tab gets the deck page', (await page.evaluate(() => document.documentElement.outerHTML)).includes('start-deck'));
  await context.setOffline(false);

  // ---- a deploy while in a call
  await page.goto(`${BASE}/r/shell-abc`);
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.locator('.pg-room').waitFor();
  await page.evaluate(() => (window.__mark = true));
  deploy('two');
  await page.evaluate(() => void navigator.serviceWorker.getRegistration().then((r) => r.update()).catch(() => undefined));
  await sleep(5000);
  check('deploy during a call: the download waits', (await workers(page)).installing, JSON.stringify(await workers(page)));
  await page.evaluate(() => window.__hide(true));
  await sleep(1500);
  check('the call goes on, no reload, even out of sight', await page.evaluate(() => window.__mark === true && !!document.querySelector('.pg-room')));
  const old = readdirSync(path.join(TMP, 'one/assets')).filter((f) => f.endsWith('.js'));
  check('files of the old build still load after the server dropped them', await page.evaluate(async (files) => {
    for (const f of files) {
      const r = await fetch(`/assets/${f}`);
      if (!r.ok || (r.headers.get('content-type') ?? '').includes('html')) return false;
    }
    return true;
  }, old), `${old.length} scripts`);
  // Out of sight and the call ends: the new build lands by itself.
  await page.evaluate(() => window.__callout.leave());
  check('after the call, out of sight: the page moves to the new build', await until(async () => (await pageBuild(page)) === TWO, 30_000));
  check('and it reloaded once, onto a working page', await until(() => rendered(page), 5000));
  await sleep(1500);
  check('one build is kept back', (await cacheKeys(page)).filter((k) => k.startsWith('callout-build-')).sort().join() === [`callout-build-${ONE}`, `callout-build-${TWO}`].sort().join());

  // ---- a page in sight is never reloaded; the next launch is the new build
  await page.evaluate(() => (window.__mark = true));
  deploy('one');
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  check('a page in sight: the new build waits', await until(async () => (await workers(page)).waiting));
  await sleep(1000);
  check('and does not reload it', await page.evaluate(() => window.__mark === true));
  await page.close();
  const launch = await context.newPage();
  await launch.goto(BASE);
  check('the next launch opens the new build at once', (await pageBuild(launch)) === ONE && (await until(() => rendered(launch), 5000)));
  check('which then takes over', await until(async () => !(await workers(launch)).waiting));

  // ---- the kill switch
  deploy('kill');
  await launch.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).catch(() => undefined)).catch(() => undefined);
  check('kill switch: every cache is gone', await until(async () => (await cacheKeys(launch)).length === 0));
  await sleep(3000);
  let loads = 0;
  launch.on('load', () => loads++);
  await sleep(6000);
  check('kill switch: the page works and does not loop', loads === 0 && (await rendered(launch)));
  check('kill switch: no worker is left', await until(() => launch.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length === 0)));
  deploy('two');
  await launch.reload();
  check('a normal build after it works again', await until(() => launch.evaluate((id) => caches.has(`callout-build-${id}`), TWO)));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  failed++;
  console.log('FAIL  the test stopped:', err.stack);
} finally {
  await browser.close();
  server.kill();
  rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
