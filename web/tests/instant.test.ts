// The pure parts of "instant and native": the sound limit, the channel move shown at once, when a page takes a new
// build, the perf log's sums, and the service worker's build list (vite-precache.ts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { isMoveRefusal, relocateSelf, shownChannels, stillMoving } from '../src/lib/call/move-core.ts'
import { describeTarget, frameSummary, inpOf, interactions, type EventLike } from '../src/lib/app/perf-core.ts'
import { newBucket, SERVER_SOUND_BURST, SERVER_SOUND_EVERY_MS, take } from '../src/lib/audio/sound-limit-core.ts'
import { isBusy, nextStep, RELOAD_GAP_MS, reloadAllowed } from '../src/lib/app/update-core.ts'
import { assetRefs, buildId, fillWorker, injectBuild, type Manifest } from '../vite-precache.ts'

// ---- sound limit

test('the local sound limit lets three clips through at once, then one more after a pause', () => {
  const b = newBucket()
  assert.deepEqual([take(b, 0), take(b, 10), take(b, 20), take(b, 30)], [true, true, true, false])
  assert.equal(take(b, 1000), false)
  assert.equal(take(b, 2600), true)
  assert.equal(take(b, 2700), false)
})

/** A tiny seeded random, so a failure can be run again. */
function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

test('a clip that plays here is never refused by the server, even when the network bunches clips up', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rnd = random(seed)
    const mine = newBucket()
    const server = newBucket()
    const base = rnd() * 300
    const jitter = 450 * rnd()
    let now = 0
    let arrived = 0
    for (let press = 0; press < 40; press++) {
      // Bursts of quick taps, then pauses of up to 4 s.
      now += rnd() < 0.6 ? rnd() * 300 : rnd() * 4000
      if (!take(mine, now)) continue
      // One socket: messages keep their order, each delayed by the link.
      arrived = Math.max(arrived, now + base + rnd() * jitter)
      assert.ok(take(server, arrived, SERVER_SOUND_BURST, SERVER_SOUND_EVERY_MS), `seed ${seed}: the server refused a clip that played here`)
    }
  }
})

// ---- channel move

const room = () => [
  { id: 'lobby', members: [{ id: 'me' }, { id: 'ann' }] },
  { id: 'a', members: [{ id: 'bo' }] },
  { id: 'b', members: [] },
]

test('moving shows me in the new channel only, and keeps everyone else where they are', () => {
  const moved = relocateSelf(room(), 'me', 'a')
  assert.deepEqual(moved.map((c) => c.members.map((m) => m.id)), [['ann'], ['bo', 'me'], []])
  const channels = room()
  assert.equal(relocateSelf(channels, 'nobody', 'a'), channels)
})

test('the list shown is the server’s until a move is on its way', () => {
  const server = room()
  assert.equal(shownChannels(server, 'me', null), server)
  assert.deepEqual(shownChannels(server, 'me', 'b')[2].members, [{ id: 'me' }])
})

test('a reply for an earlier move leaves the newer move waiting', () => {
  assert.equal(stillMoving(null, 'a'), null)
  assert.equal(stillMoving('a', 'a'), null)
  assert.equal(stillMoving('b', 'a'), 'b')
})

test('only a full or a missing channel undoes a move', () => {
  assert.ok(isMoveRefusal('channel_full'))
  assert.ok(isMoveRefusal('bad_request'))
  assert.ok(!isMoveRefusal('slow_down'))
})

// ---- new builds

test('a call or a recording is never cut off by an update', () => {
  assert.equal(isBusy('lobby', 'off'), false)
  assert.equal(isBusy('lobby', 'error'), false)
  assert.equal(isBusy('joining', 'off'), true)
  assert.equal(isBusy('room', 'off'), true)
  assert.equal(isBusy('lobby', 'on'), true)
  assert.equal(isBusy('lobby', 'asking'), true)
})

test('a new build is taken only while the page is out of sight and free', () => {
  const v = { hidden: true, busy: false, waiting: false, stale: false }
  assert.equal(nextStep(v), 'none')
  assert.equal(nextStep({ ...v, waiting: true }), 'activate')
  assert.equal(nextStep({ ...v, stale: true }), 'reload')
  assert.equal(nextStep({ ...v, waiting: true, stale: true }), 'activate')
  assert.equal(nextStep({ ...v, waiting: true, hidden: false }), 'none')
  assert.equal(nextStep({ ...v, waiting: true, busy: true }), 'none')
  assert.equal(nextStep({ ...v, stale: true, busy: true }), 'none')
})

test('an update reloads a page at most once in ten minutes', () => {
  assert.ok(reloadAllowed(null, 0))
  assert.ok(!reloadAllowed(1000, 1000 + RELOAD_GAP_MS - 1))
  assert.ok(reloadAllowed(1000, 1000 + RELOAD_GAP_MS))
  // A clock set back does not lock updates out.
  assert.ok(reloadAllowed(5000, 1000))
})

// ---- perf log

const ev = (o: Partial<EventLike>): EventLike => ({ name: 'click', startTime: 0, duration: 0, processingStart: 0, processingEnd: 0, ...o })

test('one tap is one interaction, timed by its slowest event', () => {
  const button = { tagName: 'BUTTON', getAttribute: (n: string) => (n === 'aria-label' ? 'Horn' : null) }
  const list = interactions([
    ev({ name: 'pointerdown', interactionId: 7, startTime: 100, duration: 48, processingStart: 104, processingEnd: 110, target: button }),
    ev({ name: 'click', interactionId: 7, startTime: 100, duration: 240, processingStart: 120, processingEnd: 300, target: button }),
    ev({ name: 'pointermove', startTime: 50, duration: 500 }),
  ])
  assert.deepEqual(list, [{ id: 7, name: 'click', duration: 240, input: 20, work: 180, paint: 40, target: 'button "Horn"', at: 100 }])
})

test('INP is the slowest tap, or one in fifty from the top on a long visit', () => {
  assert.equal(inpOf([]), null)
  assert.equal(inpOf([40, 300, 120]), 300)
  const many = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(inpOf(many), 98)
})

test('what was tapped is named shortly', () => {
  assert.equal(describeTarget(null), '(gone)')
  assert.equal(describeTarget({ tagName: 'INPUT', id: 'chat-input', textContent: '' }), 'input#chat-input')
  assert.equal(describeTarget({ tagName: 'DIV', textContent: ` ${'word '.repeat(20)}` }).length, 'div ""'.length + 30)
})

test('a long frame names its slowest script', () => {
  const f = frameSummary({
    startTime: 10.4,
    duration: 180.2,
    blockingDuration: 130,
    scripts: [
      { duration: 20, invoker: 'BUTTON.onclick', sourceURL: 'https://x/assets/start-1.js' },
      { duration: 150, invoker: 'TimerHandler:setTimeout', sourceFunctionName: 'tick', sourceURL: 'https://x/assets/session-2.js' },
    ],
  })
  assert.deepEqual(f, { at: 10, duration: 180, blocking: 130, top: 'TimerHandler:setTimeout tick() session-2.js 150 ms' })
  assert.equal(frameSummary({ startTime: 0, duration: 120 }).top, '')
})

// ---- the service worker's build list

test('a page names its assets once each, scripts and inline language files alike', () => {
  const html = '<script src="/assets/start-A1.js"></script><link href="/assets/start-B2.css"><script>l("/assets/ru-C3.js","/assets/start-A1.js")</script>'
  assert.deepEqual(assetRefs(html), ['/assets/start-A1.js', '/assets/start-B2.css', '/assets/ru-C3.js'])
})

test('a build id depends on what the build holds, not on the order', () => {
  assert.equal(buildId(['a', 'b', 'c']), buildId(['c', 'a', 'b']))
  assert.notEqual(buildId(['a', 'b']), buildId(['a', 'b', 'tag:b']))
  assert.match(buildId(['a']), /^[0-9a-f]{12}$/)
})

test('the build id goes into the page head', () => {
  assert.equal(injectBuild('<html><head><title>x</title></head></html>', 'abc'), '<html><head><title>x</title>  <meta name="callout-build" content="abc" />\n  </head></html>')
  assert.throws(() => injectBuild('<p>no head</p>', 'abc'))
})

test('sw.js gets the list and still runs; the kill switch is left as it is', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  const manifest: Manifest = { build: 'b1', shells: { '/': ['/assets/start-$&.js'] }, files: [{ url: '/assets/start-$&.js' }, { url: '/worklets/gate.js', sha: '0123456789abcdef' }] }
  const filled = fillWorker(sw, manifest)
  assert.ok(filled.includes(JSON.stringify(manifest)))
  assert.doesNotThrow(() => new Script(filled))
  const kill = readFileSync(new URL('../sw-kill.js', import.meta.url), 'utf8')
  assert.equal(fillWorker(kill, manifest), kill)
  assert.doesNotThrow(() => new Script(kill))
  assert.throws(() => fillWorker('self.addEventListener("fetch", () => {})', manifest))
})
