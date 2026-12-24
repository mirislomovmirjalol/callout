import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buyCall, lossBonus, nextMin } from '../src/lib/game/econ-core.ts'
import { defuseCall, secondsLeft } from '../src/lib/game/bomb-core.ts'

test('loss bonus grows by 500 per loss up to 3400', () => {
  assert.equal(lossBonus([], 'CT'), 1400)
  assert.equal(lossBonus(['CT', 'CT'], 'CT'), 1400)
  assert.equal(lossBonus(['CT', 'T'], 'CT'), 1900)
  assert.equal(lossBonus(['T', 'T', 'T', 'T', 'T', 'T'], 'CT'), 3400)
  assert.equal(lossBonus(['T', 'T', 'CT'], 'CT'), 1400)
  assert.equal(lossBonus(['T'], ''), 1400)
})

test('next round minimum', () => {
  assert.deepEqual(nextMin(800, ['T', 'T'], 'CT'), { win: 4050, loss: 3200 })
})

test('buy call', () => {
  assert.equal(buyCall([], 1400), 'eco')
  assert.equal(buyCall([4500, 4000, 3800], 1400), 'full')
  assert.equal(buyCall([3000, 2600, 2500], 1900), 'force')
  assert.equal(buyCall([3000, 2600, 2500], 2900), 'eco')
  assert.equal(buyCall([1000, 900], 1400), 'eco')
})

test('bomb clock and defuse calls', () => {
  assert.equal(secondsLeft(10_000, 4_000), 6)
  assert.equal(secondsLeft(10_000, 20_000), 0)
  assert.equal(defuseCall(30, false), 'ok')
  assert.equal(defuseCall(10.5, false), 'start-no-kit')
  assert.equal(defuseCall(9.9, false), 'too-late')
  assert.equal(defuseCall(9, true), 'ok')
  assert.equal(defuseCall(5.5, true), 'start-kit')
  assert.equal(defuseCall(4.9, true), 'too-late')
})
