import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bombView, buyCall, fitTransform, gameOf, lossBonus, lossStreak, nextRound, posAt, toPx, trailUntil, unwrapAngle } from '../src/deck/game-core.ts'

const P = (x: number, y: number, at: number, yaw = 0) => ({ x, y, z: 0, yaw, at })

test('the overview transform puts the map corner at the top left of the grid', () => {
  const mirage = { posX: -3230, posY: 1713, scale: 5 }
  assert.deepEqual(toPx(mirage, -3230, 1713), [0, 0])
  assert.deepEqual(toPx(mirage, 1890, -3407), [1024, 1024])
})

test('the fitted view keeps every point inside the grid', () => {
  const pts = [{ x: 100, y: 100 }, { x: 4100, y: -2900 }]
  const t = fitTransform(pts)
  for (const p of pts) {
    const [px, py] = toPx(t, p.x, p.y)
    assert.ok(px >= 0 && px <= 1024 && py >= 0 && py <= 1024)
  }
})

test('angles stay continuous across the 180 degree seam', () => {
  assert.equal(unwrapAngle(170, -170), 190)
  assert.equal(unwrapAngle(190, 170), 170)
})

test('a trail is read between samples and held at its ends', () => {
  const t = [P(0, 0, 1000), P(100, 0, 2000)]
  assert.equal(posAt(t, 500)?.x, 0)
  assert.equal(posAt(t, 1500)?.x, 50)
  assert.equal(posAt(t, 9000)?.x, 100)
  assert.equal(posAt([], 0), null)
  assert.equal(trailUntil(t, 1500).length, 2)
  assert.equal(trailUntil(t, 1500)[1].x, 50)
})

test('the bomb clock shows the hint at 10 s and 5 s and ends as exploded', () => {
  const b = { plantedAt: 0, blowsAt: 40_000, state: 'planted' as const }
  assert.equal(bombView(b, 20_000).hint, '')
  assert.equal(bombView(b, 31_000).hint, 'No kit: start now')
  assert.equal(bombView(b, 36_000).hint, 'Kit: start now')
  assert.equal(bombView(b, 41_000).state, 'exploded')
  assert.equal(bombView({ ...b, state: 'defused' }, 20_000).hint, '')
  assert.equal(bombView(b, 10_000).frac, 0.75)
})

test('loss bonus grows 500 a loss from 1400 and stops at 3400', () => {
  assert.equal(lossBonus(0), 1400)
  assert.equal(lossBonus(2), 2400)
  assert.equal(lossBonus(9), 3400)
  assert.equal(lossStreak(['CT', 'T', 'T', 'T'], 'CT'), 3)
  assert.equal(lossStreak(['T', 'CT'], 'CT'), 0)
  assert.equal(lossStreak(['T'], ''), 0)
})

test('next round money for a win and for a loss', () => {
  assert.deepEqual(nextRound({ money: 1000, wins: ['T', 'T'], team: 'CT' }), { win: 4250, lose: 1000 + 2400 })
  assert.deepEqual(nextRound({ money: 15000, wins: [], team: 'CT' }), { win: 16000, lose: 16000 })
})

test('the buy call follows the average money', () => {
  assert.equal(buyCall([4500, 4000, 5000], 1400), 'Full buy')
  assert.equal(buyCall([3000, 2600], 1400), 'Force')
  assert.equal(buyCall([3000, 2600], 2900), 'Eco')
  assert.equal(buyCall([800, 1200], 1400), 'Eco')
  assert.equal(buyCall([], 1400), 'Eco')
})

test('only the new game shape is read from DeckState', () => {
  assert.equal(gameOf(null), null)
  assert.equal(gameOf({ game: { map: 'x', health: 1 } }), null)
  assert.ok(gameOf({ game: { me: { health: 1 }, squad: [], bomb: null, ago: 0 } }))
})

// ---- grenades, round clock, edge cues ----
import { clockStep, clockView, detectThrow, nadeView, NO_CLOCK, roundTimeFor, T } from '../src/lib/game/nades-core.ts'
import { edgeCue, historyCells } from '../src/deck/game-core.ts'

test('a throw is a drop of the grenade in hand', () => {
  const prev = { map: 'de_mirage', round: 3, alive: true, weapon: 'smokegrenade', grenades: ['smokegrenade', 'flashbang'] }
  assert.equal(detectThrow(prev, { ...prev, grenades: ['flashbang'] }), 'smoke')
  assert.equal(detectThrow(prev, { ...prev, round: 4, grenades: ['flashbang'] }), null)
  assert.equal(detectThrow(prev, { ...prev, alive: false, grenades: [] }), null)
  assert.equal(detectThrow({ ...prev, weapon: 'ak47' }, { ...prev, grenades: ['flashbang'] }), null)
})

test('smoke and fire phases', () => {
  const s = { kind: 'smoke' as const, at: 0 }
  assert.equal(nadeView(s, 1000).phase, 'flying')
  assert.equal(nadeView(s, T.smokePop + 5000).phase, 'active')
  assert.equal(nadeView(s, T.smokePop + T.smokeLife - 2000).phase, 'fading')
  assert.equal(nadeView(s, T.smokePop + T.smokeLife).phase, 'gone')
  assert.equal(nadeView({ kind: 'molotov', at: 0 }, T.firePop + T.fireLife - 1500).phase, 'fading')
  assert.equal(nadeView({ kind: 'flash', at: 0 }, 3500).phase, 'gone')
})

test('round clock learns the freeze time and starts at live', () => {
  const a = { map: 'm', round: 1, roundPhase: 'freezetime' }
  let t = clockStep(NO_CLOCK, null, a, 0)
  t = clockStep(t, a, { ...a, roundPhase: 'live' }, 15_000)
  assert.deepEqual([t.roundStartedAt, t.lastFreezeMs], [15_000, null]) // the first freeze was not seen from its start: no length learned
  const b = { map: 'm', round: 2, roundPhase: 'freezetime' }
  t = clockStep(t, { ...a, roundPhase: 'live' }, b, 100_000)
  t = clockStep(t, b, { ...b, roundPhase: 'live' }, 115_000)
  assert.deepEqual(t, { roundStartedAt: 115_000, freezeStartedAt: null, lastFreezeMs: 15_000, roundMs: null, ended: null })
  const me = { roundPhase: 'live', mode: 'competitive', bomb: '', phase: 'live' }
  assert.equal(clockView(t, me).endsAt, 115_000 + 115_000)
  assert.equal(clockView(t, { ...me, bomb: 'planted' }).endsAt, null)
  assert.equal(roundTimeFor('casual'), 135_000)
  assert.equal(roundTimeFor('scrimcomp2v2'), 90_000)
  assert.equal(roundTimeFor('deathmatch'), null)
  // A round that runs out of time teaches the real length; one won by elimination does not.
  const live = { map: 'm', round: 2, roundPhase: 'live', history: ['t_win_bomb'] }
  let u = clockStep(t, { ...live, roundPhase: 'freezetime' }, live, 115_000)
  u = clockStep(u, live, { ...live, roundPhase: 'over' }, 115_000 + 60_000)
  u = clockStep(u, { ...live, roundPhase: 'over' }, { ...live, roundPhase: 'over', history: ['t_win_bomb', 'ct_win_time'] }, 175_100)
  assert.equal(u.roundMs, 60_000)
  assert.equal(clockView(u, me).endsAt, 115_000 + 60_000) // the learned length, not the mode's 1:55
  let w = clockStep(t, { ...live, roundPhase: 'freezetime' }, live, 115_000)
  w = clockStep(w, live, { ...live, roundPhase: 'over', history: ['t_win_bomb', 't_win_elimination'] }, 140_000)
  assert.equal(w.roundMs, null)
  // The game's own countdown wins while it is fresh.
  assert.equal(clockView(t, me, { phase: 'live', endsAt: 999, at: 1000 }, 2000).endsAt, 999)
  assert.equal(clockView(t, me, { phase: 'live', endsAt: 999, at: 1000 }, 9000).endsAt, 230_000)
})

test('edge cue priority and history cells', () => {
  const me = { team: 'CT', alive: true, defuseKit: false }
  const g = (extra: object) => ({ me, squad: [], bomb: null, ago: 0, ...extra }) as never
  const bomb = { state: 'planted', plantedAt: 0, blowsAt: 40_000 }
  assert.equal(edgeCue(g({ bomb }), 20_000).kind, 'none')
  assert.equal(edgeCue(g({ bomb }), 35_000).kind, 'bomb')
  assert.equal(edgeCue(g({ bomb }), 30_100).hard, true) // just crossed the 10 s no-kit cut-off
  assert.equal(edgeCue(g({ bomb }), 33_000).hard, false)
  const smoke = [{ id: 'a', kind: 'smoke', x: 0, y: 0, yaw: 0, at: 0, color: 0, me: true }]
  assert.equal(edgeCue(g({ nades: smoke }), T.smokePop + T.smokeLife - 2000).kind, 'smoke')
  assert.equal(edgeCue(g({ nades: smoke, bomb }), 35_000 - 1000 + 0).kind, 'bomb')
  assert.equal(edgeCue(g({ clock: { phase: 'live', endsAt: 100_000 } }), 95_000).kind, 'round')
  const h = historyCells(['ct_win_defuse', 't_win_bomb'], 'T')
  assert.deepEqual(h.map((c) => [c.side, c.reason, c.mine]), [['CT', 'defuse', false], ['T', 'bomb', true]])
})
