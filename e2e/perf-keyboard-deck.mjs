// Phone keyboard check: iPhone 15 emulation with a visualViewport that shrinks like the iOS keyboard does.
//   BASE_URL=http://127.0.0.1:8101 node perf-keyboard-deck.mjs
import { chromium, devices } from 'playwright';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ ...devices['iPhone 15'] });
await ctx.addInitScript(() => {
  const t = new EventTarget();
  const fake = { width: innerWidth, get height() { return this._h ?? innerHeight; }, offsetTop: 0, offsetLeft: 0, scale: 1, addEventListener: t.addEventListener.bind(t), removeEventListener: t.removeEventListener.bind(t) };
  Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
  window.__kb = (h, top = 0) => { fake._h = h; fake.offsetTop = top; t.dispatchEvent(new Event('resize')); };
});
const page = await ctx.newPage();
await page.goto((process.env.BASE_URL || 'http://127.0.0.1:8101') + '/d/test/abcd1234');
await page.waitForTimeout(800);
await page.evaluate(() => { document.querySelector('.gone')?.remove(); });
await page.locator('#tab-chat').click();
await page.waitForTimeout(600);
const rect = () => page.evaluate(() => { const i = document.querySelector('.chat-in').getBoundingClientRect(); const d = document.querySelector('#deck').getBoundingClientRect(); const tb = document.querySelector('.tabbar'); return { inputTop: Math.round(i.top), inputBottom: Math.round(i.bottom), deckBottom: Math.round(d.bottom), vv: window.visualViewport.height, tabbarOpacity: getComputedStyle(tb).opacity, fs: getComputedStyle(document.querySelector('.chat-in input')).fontSize }; });
console.log('closed', await rect());
await page.evaluate(() => window.__kb(innerHeight - 336, 0)); await page.waitForTimeout(500);
console.log('kb    ', await rect());
await page.evaluate(() => window.__kb(innerHeight - 336, 60)); await page.waitForTimeout(500);
console.log('kb+pan', await rect());
await browser.close();
