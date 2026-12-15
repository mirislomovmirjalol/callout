// Haptics fire inside a real tap (vibrate on Android, the switch checkbox on iOS) and never from a script.
//   BASE_URL=http://127.0.0.1:8101 node perf-haptics.mjs
import { chromium, devices } from 'playwright';
const browser = await chromium.launch({ headless: true });
for (const mode of ['android', 'ios']) {
  const ctx = await browser.newContext({ ...devices['iPhone 15'], permissions: ['microphone'] });
  await ctx.addInitScript((mode) => {
    navigator.mediaDevices.getUserMedia = async () => { const ac = new AudioContext(); const d = ac.createMediaStreamDestination(); ac.createOscillator().connect(d); return d.stream; };
    window.__v = []; window.__sw = 0;
    if (mode === 'android') navigator.vibrate = (p) => { window.__v.push(p); return true; }; else delete Navigator.prototype.vibrate;
    document.addEventListener('click', (e) => { if (e.target?.matches?.('input[switch]') ) window.__sw++; }, true);
  }, mode);
  const page = await ctx.newPage();
  await page.goto((process.env.BASE_URL || 'http://127.0.0.1:8101') + '/r/hap' + Math.random().toString(36).slice(2, 6));
  await page.getByPlaceholder(/name/i).first().fill('H');
  await page.getByRole('button', { name: /^join$/i }).first().click();
  await page.waitForFunction(() => window.__callout?.channels().length > 0);
  await page.waitForTimeout(1000);
  await page.locator('.dbtn[aria-label="Mute"]').click();      // tap
  await page.locator('.dbtn[aria-label="Soundboard"]').click(); // tray open
  await page.waitForTimeout(500);
  const r1 = await page.evaluate(() => ({ v: window.__v.slice(), sw: window.__sw }));
  // from a timer or a script click: must NOT fire
  await page.evaluate(() => new Promise((res) => setTimeout(() => { document.querySelector('.dbtn[aria-label="Deafen"]').click(); res(); }, 10)));
  const r2 = await page.evaluate(() => ({ v: window.__v.slice(), sw: window.__sw }));
  console.log(mode, 'after script click:', JSON.stringify(r2));
  console.log(mode, JSON.stringify(r1));
  await ctx.close();
}
await browser.close();
