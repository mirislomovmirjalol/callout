// Every screen at every size in en, ru and uz: text that is cut off, elements outside the window, buttons under 40 px on touch.
// node clip-check.mjs <outdir> [langs] [sizes]   (BASE_URL, THEME)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const [out, langs = 'en,ru,uz', only = ''] = process.argv.slice(2)
const B = process.env.BASE_URL || 'http://127.0.0.1:8120'
const theme = process.env.THEME || 'dark'
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [
  ['se', 320, 568, true, [0, 0, 0, 0], ''],
  ['iphone', 402, 874, true, [62, 0, 34, 0], ''],
  ['land', 874, 402, true, [0, 62, 21, 62], ''],
  ['duo', 466, 678, true, [0, 84, 34, 0], '?rail=right&standalone=1'],
  ['duotall', 669, 951, true, [0, 84, 20, 0], '?rail=right&standalone=1'],
  ['duowide', 951, 669, true, [0, 84, 20, 0], '?rail=right&standalone=1'],
  ['tablet', 820, 1180, true, [0, 0, 0, 0], ''],
  ['half', 700, 800, false, [0, 0, 0, 0], ''],
  ['desktop', 1280, 800, false, [0, 0, 0, 0], ''],
].filter((s) => !only || only.split(',').includes(s[0]))
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const bots = []
async function bot(space, name, color, says) {
  const ws = new WebSocket(`ws${B.slice(4)}/ws?space=${space}`)
  bots.push(ws)
  await new Promise((r) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'join', space, name, password: '', muted: false, deafened: false, color }))
      setInterval(() => ws.readyState === 1 && ws.send('{"t":"ping"}'), 9000)
    }
    ws.onmessage = () => r()
  })
  if (says) setTimeout(() => ws.send(JSON.stringify({ t: 'chat', text: says })), 300)
}
let bad = 0
async function check(p, name) {
  const found = await p.evaluate((touch) => {
    const res = []
    const W = innerWidth
    const H = innerHeight
    const hidden = (el) => {
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const c = getComputedStyle(e)
        if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05 || e.inert || e.getAttribute('aria-hidden') === 'true' || (c.clipPath !== 'none' && e.closest('.ui-tabs'))) return true
      }
      return false
    }
    const scroller = (el, axis) => {
      for (let e = el.parentElement; e; e = e.parentElement) {
        const o = getComputedStyle(e)[axis === 'x' ? 'overflowX' : 'overflowY']
        if (o === 'auto' || o === 'scroll') return true
      }
      return false
    }
    const say = (el) => `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').slice(0, 2).join('.')} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)}"`
    for (const el of document.querySelectorAll('body *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
      const btn = el.matches('button, a, [role=tab], [role=switch], input')
      if (!own && !btn) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || hidden(el)) continue
      const c = getComputedStyle(el)
      if (own && c.overflowX !== 'visible' && c.overflowX !== 'auto' && c.overflowX !== 'scroll' && el.scrollWidth > el.clientWidth + 1) res.push(`CUT ${say(el)} ${el.scrollWidth}>${el.clientWidth}`)
      if (own) {
        const rg = document.createRange()
        rg.selectNodeContents(el)
        const t = rg.getBoundingClientRect()
        for (let e = el; e && e !== document.body; e = e.parentElement) {
          const cs = getComputedStyle(e)
          if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') {
            const pr = e.getBoundingClientRect()
            if (e !== el && (t.left < pr.left - 1.5 || t.right > pr.right + 1.5) && t.width) res.push(`CUT-BY ${say(el)} by ${String(e.className).split(' ')[0]}`)
            break
          }
        }
        if (c.overflowX === 'visible' && t.width > r.width + 2 && c.display !== 'inline' && btn) res.push(`SPILL ${say(el)} ${Math.round(t.width)}>${Math.round(r.width)}`)
      }
      if ((r.left < -1 || r.right > W + 1) && !scroller(el, 'x')) res.push(`OUT-X ${say(el)} ${Math.round(r.left)}..${Math.round(r.right)}`)
      if ((r.top < -1 || r.bottom > H + 1) && !scroller(el, 'y')) res.push(`OUT-Y ${say(el)} ${Math.round(r.top)}..${Math.round(r.bottom)}`)
      if (btn && r.bottom < H && r.top > 0) {
        const hit = document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width / 2)), r.top + r.height / 2)
        if (hit && !hit.closest('.ui-scrim, .ui-tray, [role=dialog], .tr-host') && !el.contains(hit) && !hit.contains(el) && !hit.closest('label') && !scroller(el, 'y')) res.push(`COVERED ${say(el)} by ${say(hit)}`)
      }
    }
    return [...new Set(res)]
  }, true)
  for (const f of found) console.log(`${name}: ${f}`)
  bad += found.length
}
const tag = Math.random().toString(36).slice(2, 6)
for (const lang of langs.split(',')) {
  const sp = `check-${lang}-${tag}`
  const names = ['Aziza', 'Muhammadsodiq', 'Malika', 'Sardor']
  for (let i = 0; i < 4; i++) await bot(sp, names[i], (i * 2 + 1) % 9, ['Ready when you are', 'Who has the smoke on B?', 'Push mid with me', 'Nice one'][i])
  for (const [k, w, h, touch, insets, q] of SIZES) {
    const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2, colorScheme: theme, permissions: ['microphone', 'clipboard-write'] })
    await c.addInitScript(
      ({ theme, insets, lang, touch }) => {
        try {
          if (!localStorage.getItem('callout.settings.v2')) {
            localStorage.setItem('callout.settings.v2', JSON.stringify({ theme, nickname: 'Jalol', lang })); localStorage.setItem('callout.lang', lang)
            localStorage.setItem('callout.recent.v1', JSON.stringify([['evening-squad-7kx3', 'violet', 'moon'], ['friday-five', 'orange', 'flame'], ['lan-night-2abc', 'teal', 'bolt']].map(([space, color, glyph], i) => ({ space, at: Date.now() - i * 36e5, name: 'Jalol', color, glyph }))))
          }
        } catch {}
        navigator.mediaDevices && (navigator.mediaDevices.getUserMedia = async () => {
          const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(), d = a.createMediaStreamDestination()
          g.gain.value = 0.2
          o.connect(g).connect(d)
          o.start()
          return d.stream
        })
        // A phone or a tablet cannot share its screen: only then do the pages look the way they do there.
        if (touch && navigator.mediaDevices) delete MediaDevices.prototype.getDisplayMedia
        const set = () => {
          const s = document.documentElement?.style
          if (s) ['t', 'r', 'b', 'l'].forEach((k, i) => insets[i] && s.setProperty('--safe-' + k, insets[i] + 'px'))
        }
        document.addEventListener('DOMContentLoaded', set)
        set()
      },
      { theme, insets, lang, touch },
    )
    const p = await c.newPage()
    p.on('pageerror', (e) => console.log('PAGEERROR', k, e.message))
    const step = async (n, f) => {
      try {
        await f?.()
        await sleep(650)
        await p.screenshot({ path: `${out}/${k}-${lang}-${n}.png` })
        await check(p, `${k} ${lang} ${n}`)
      } catch (e) {
        console.log(`${k} ${lang} ${n}: STEP ${e.message.split('\n')[0]}`)
        bad++
      }
    }
    const go = (u) => async () => {
      await p.goto(B + u + (q && u.includes('?') ? q.replace('?', '&') : q))
      await sleep(700)
    }
    const C = (f, ...a) => p.evaluate(([f, a]) => f.split('.').reduce((o, x) => o[x], window.__callout)(...a), [f, a])
    await step('home', go('/'))
    await step('moments', go('/moments'))
    await step('plans', go('/moments/plans'))
    await step('lobby', go(`/r/${sp}`))
    await step('room', async () => {
      await p.locator('.pg-lobby .ui-btn, main .ui-btn').first().click()
      await p.locator('.pg-room').waitFor({ timeout: 15000 })
      await sleep(800)
    })
    await step('chat', () => p.evaluate(() => [...document.querySelectorAll('.ab-bar button, .dock button, .ab button')].find((x) => /chat|чат/i.test(x.getAttribute('aria-label') || ''))?.click()))
    await p.keyboard.press('Escape')
    await sleep(400)
    const trays = ['settings', 'settings.sound', 'phone', 'moments.settings', 'cs2', 'invite']
    for (const t of trays) {
      if (!(await p.evaluate(() => !!window.__callout?.tray))) { console.log('no __callout.tray'); break }
      await step('tray-' + t, () => C('tray', t, t === 'invite' ? { space: sp } : undefined))
      await p.keyboard.press('Escape')
      await sleep(450)
    }
    await c.close()
  }
}
bots.forEach((w) => w.close())
await b.close()
console.log(bad ? `${bad} problems` : 'no problems')
process.exit(0)
