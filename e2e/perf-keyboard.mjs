// Phone keyboard check: iPhone 15 emulation with a visualViewport that shrinks like the iOS keyboard does.
//   BASE_URL=http://127.0.0.1:8101 node perf-keyboard.mjs
import { chromium, devices } from 'playwright';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ...devices['iPhone 15'], permissions: ['microphone'] });
// A visualViewport we can resize, like the keyboard does on iOS Safari (layout viewport stays full height).
await ctx.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = async () => { const ac = new AudioContext(); const d = ac.createMediaStreamDestination(); ac.createOscillator().connect(d); return d.stream; };
  const t = new EventTarget();
  const fake = { width: innerWidth, get height() { return this._h ?? innerHeight; }, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1, addEventListener: t.addEventListener.bind(t), removeEventListener: t.removeEventListener.bind(t) };
  Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
  window.__kb = (h, top = 0) => { fake._h = h; fake.offsetTop = top; t.dispatchEvent(new Event('resize')); };
});
const page = await ctx.newPage();
await page.goto((process.env.BASE_URL || 'http://127.0.0.1:8101') + '/r/kb' + Math.random().toString(36).slice(2, 6));
await page.getByPlaceholder(/name/i).first().fill('Kay');
await page.getByRole('button', { name: /^join$/i }).first().click();
await page.waitForFunction(() => window.__callout?.channels().length > 0);
await page.waitForTimeout(1200);
await page.locator('.dbtn[aria-label="Chat"]').click();
await page.waitForTimeout(700);
const rect = () => page.evaluate(() => { const r = document.querySelector('.tray').getBoundingClientRect(); const i = document.querySelector('#chat-input').getBoundingClientRect(); return { trayTop: Math.round(r.top), trayBottom: Math.round(r.bottom), inputBottom: Math.round(i.bottom), vv: window.visualViewport.height, inner: innerHeight, fs: getComputedStyle(document.querySelector('#chat-input')).fontSize }; });
console.log('closed kb', await rect());
await page.screenshot({ path: '/tmp/kb-before.png' });
await page.evaluate(() => window.__kb(innerHeight - 336));
await page.waitForTimeout(600);
console.log('kb open ', await rect());
await page.screenshot({ path: '/tmp/kb-open.png' });
await page.evaluate(() => window.__kb(innerHeight - 336, 40)); // iOS also pans the layout viewport
await page.waitForTimeout(600);
console.log('kb+pan  ', await rect());
await page.evaluate(() => window.__kb(innerHeight));
await page.waitForTimeout(600);
console.log('kb gone ', await rect());
await browser.close();
