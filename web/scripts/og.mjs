// The picture shown when a Callout link is shared (Telegram, Discord, X): 1200x630, public/og.png.
// Run with `node scripts/og.mjs` (uses the Playwright installed for e2e/). The file is committed.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const { chromium } = createRequire(path.resolve(import.meta.dirname, '../../e2e/package.json'))('playwright')

const root = path.resolve(import.meta.dirname, '..')
const tokens = JSON.parse(readFileSync(path.resolve(root, '../shared/tokens.json'), 'utf8'))
const font = readFileSync(path.resolve(root, 'public/fonts/onest-6.woff2')).toString('base64')
const bars = tokens.people.slice(0, 5)
const heights = [26, 56, 82, 48, 18]

const html = `<!doctype html><html><head><style>
@font-face { font-family: Onest; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
html, body { margin: 0; width: 1200px; height: 630px; background: ${tokens.dark.background}; color: #fff; font-family: Onest, system-ui, sans-serif; }
.wrap { position: absolute; inset: 0; padding: 72px 80px; display: flex; flex-direction: column; }
.mark { display: flex; align-items: center; gap: 10px; height: 90px; }
.mark i { width: 16px; border-radius: 8px; }
.brand { display: flex; align-items: center; gap: 22px; font-size: 40px; font-weight: 700; letter-spacing: -.03em; }
h1 { margin: auto 0 0; font-size: 76px; line-height: 1.04; font-weight: 700; letter-spacing: -.04em; max-width: 820px; }
p { margin: 26px 0 0; font-size: 32px; line-height: 1.3; color: rgba(255,255,255,.62); letter-spacing: -.01em; }
.phone { position: absolute; right: 80px; top: 64px; width: 150px; height: 300px; border-radius: 34px; border: 6px solid rgba(255,255,255,.22); display: grid; place-items: center; }
.play { width: 0; height: 0; border-left: 46px solid #fff; border-top: 28px solid transparent; border-bottom: 28px solid transparent; margin-left: 12px; opacity: .9; }
.slow { position: absolute; bottom: 22px; font-size: 22px; font-weight: 600; color: rgba(255,255,255,.7); }
</style></head><body><div class="wrap">
<div class="brand"><span class="mark">${bars.map((c, i) => `<i style="background:${c};height:${heights[i]}px"></i>`).join('')}</span>Callout</div>
<h1>See how you died. On your phone, before the next round.</h1>
<p>Counter-Strike 2 · no account, nothing to install</p>
</div><div class="phone"><span class="play"></span><span class="slow">0.5x</span></div></body></html>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(html)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: path.resolve(root, 'public/og.png') })
await browser.close()
console.log('public/og.png')
