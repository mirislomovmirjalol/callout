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
