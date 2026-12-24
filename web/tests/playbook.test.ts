import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buyTotal, layerKey, MAX_ROLES, roleOf } from '../src/lib/game/playbook-core.ts'
import { hasStarters, starterPlans } from '../src/lib/game/playbook-starters.ts'

test('every Active Duty map has starter plans the server will accept', () => {
  const maps = ['de_mirage', 'de_inferno', 'de_dust2', 'de_nuke', 'de_ancient', 'de_anubis', 'de_train', 'de_overpass', 'de_vertigo']
  for (const m of maps) {
    assert.ok(hasStarters(m))
    const plans = starterPlans(m)
    assert.deepEqual(plans.map((p) => p.s), [0, 0, 0, 1])
    for (const p of plans) {
      assert.ok(p.r.length === 5 && p.r.length <= MAX_ROLES && /^[a-z0-9]{1,12}$/.test(p.id))
      for (const r of p.r) {
        assert.ok(/^[a-z0-9]{1,8}$/.test(r.id) && layerKey(m, p.id, r.id, 'lower').length <= 48)
        assert.ok(r.g.length <= 12 && r.b.length <= 10)
      }
    }
  }
  const awp = starterPlans('de_mirage')[0].r[4]
  assert.equal(buyTotal(awp), 4750 + 1000 + awp.g.reduce((a, n) => a + [300, 200, 400, 300][n.k], 0))
  assert.equal(roleOf(starterPlans('de_mirage')[0], 'x'), undefined)
})
