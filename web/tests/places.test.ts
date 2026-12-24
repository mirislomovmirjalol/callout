import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkDue, cleanPlaces, cleanName, currentPlace, describePlace, MAX_PLACES, matches, placeForNet, PRESETS, removePlace, renamePlace, revertPlaces, savePlace, savePlaceForNet, settingsPatch, takeSettings, updatePlace, type Place, type SoundSettings } from '../src/lib/audio/places-core.ts'

const base: SoundSettings = { suppression: 'rnnoise', transmitMode: 'voice', threshold: -50, micAuto: true, micGainDb: 6.5, highpass: true, echoCancellation: true, instantGate: false, onlyMe: false }
const NET = 'a1b2c3d4e5f60718'

test('a place matches the live settings; the learned boost is ignored while Auto is on', () => {
  const place = { ...takeSettings(base), micGainDb: 0 }
  assert.ok(matches(place, base))
  assert.ok(!matches(place, { ...base, threshold: -40 }))
  assert.ok(!matches(place, { ...base, micAuto: false }), 'Auto itself is part of a place')
})

test('with Auto off the boost counts', () => {
  const manual = { ...base, micAuto: false, micGainDb: 6 }
  assert.ok(matches(takeSettings(manual), manual))
  assert.ok(!matches(takeSettings(manual), { ...manual, micGainDb: 9 }))
})

test('ready-made places set only what they name', () => {
  const loud = PRESETS.find((p) => p.id === 'preset:loud')!
  const patch = settingsPatch(loud.set, { ...base, transmitMode: 'ptt' })
  assert.deepEqual(patch, { suppression: 'gtcrn', threshold: -38, onlyMe: true })
  assert.deepEqual(Object.keys(settingsPatch(PRESETS[2].set, base)).sort(), ['instantGate', 'onlyMe', 'suppression'])
  // Only my voice is on in Loud club only: Quiet room and Least delay turn it off again.
  assert.equal(settingsPatch(PRESETS[0].set, { ...base, ...patch }).onlyMe, false)
  assert.equal(settingsPatch(PRESETS[2].set, { ...base, ...patch }).onlyMe, false)
  assert.ok(matches(loud.set, { ...base, ...patch }))
})

test('applying a saved place keeps the learned boost while Auto is on, and sets it when Auto is off', () => {
  const auto = takeSettings(base)
  assert.ok(!('micGainDb' in settingsPatch(auto, { ...base, micGainDb: 11 })))
  const manual = takeSettings({ ...base, micAuto: false, micGainDb: 4 })
  assert.equal(settingsPatch(manual, { ...base, micAuto: true, micGainDb: 11 }).micGainDb, 4)
})

test('current place: the chosen one is dirty after a change, an exact match is found without a choice', () => {
  const home: Place = { ...takeSettings(base), id: 'h', name: 'Home', at: 5 }
  assert.deepEqual(currentPlace(base, [home], 'h'), { id: 'h', name: 'Home', saved: true, dirty: false })
  assert.equal(currentPlace({ ...base, threshold: -44 }, [home], 'h')?.dirty, true)
  assert.deepEqual(currentPlace(base, [home], null), { id: 'h', name: 'Home', saved: true, dirty: false })
  assert.equal(currentPlace({ ...base, threshold: -44 }, [home], null), null)
  assert.deepEqual(currentPlace({ ...base, threshold: -38, suppression: 'gtcrn', onlyMe: true }, [], null), { id: 'preset:loud', name: 'Loud club', saved: false, dirty: false })
  assert.equal(currentPlace(base, [{ ...home, gone: true }], 'h')?.id, 'preset:quiet', 'a removed place is not current')
  assert.equal(currentPlace({ ...base, suppression: 'gtcrn' }, [], 'preset:loud')?.dirty, true)
})

test('a change in the learned boost alone does not make a place dirty while Auto is on', () => {
  const home: Place = { ...takeSettings(base), id: 'h', name: 'Home', at: 5 }
  assert.equal(currentPlace({ ...base, micGainDb: 14 }, [home], 'h')?.dirty, false)
})

test('save: a new name adds a place, the same name (any case) overwrites it and keeps its network', () => {
  const first = savePlace([], '  Arena   club ', base, NET, 'id1', 100)
  assert.equal(first.saved.name, 'Arena club')
  assert.equal(first.saved.net, NET)
  const second = savePlace(first.places, 'arena CLUB', { ...base, threshold: -38 }, undefined, 'id2', 200)
  assert.equal(second.places.length, 1)
  assert.equal(second.saved.id, 'id1')
  assert.equal(second.saved.threshold, -38)
  assert.equal(second.saved.net, NET)
  assert.equal(second.saved.at, 200)
})

test('update, rename and remove touch only that place; a removal leaves a tombstone', () => {
  const a = savePlace([], 'A', base, undefined, 'a', 1)
  const b = savePlace(a.places, 'B', base, undefined, 'b', 2)
  const upd = updatePlace(b.places, 'a', { ...base, threshold: -30 }, 9)
  assert.equal(upd.find((p) => p.id === 'a')?.threshold, -30)
  assert.equal(upd.find((p) => p.id === 'a')?.at, 9)
  assert.equal(upd.find((p) => p.id === 'b')?.threshold, -50)
  assert.equal(renamePlace(upd, 'b', '  ', 10).find((p) => p.id === 'b')?.name, 'B')
  assert.equal(renamePlace(upd, 'b', 'Home', 10).find((p) => p.id === 'b')?.name, 'Home')
  const gone = removePlace(upd, 'a', 11)
  assert.equal(gone.find((p) => p.id === 'a')?.gone, true)
  assert.equal(gone.length, 2)
})

test('at most twelve places are kept', () => {
  let places: Place[] = []
  for (let i = 0; i < 15; i++) places = savePlace(places, `P${i}`, base, undefined, `id${i}`, i + 1).places
  assert.equal(places.filter((p) => !p.gone).length, 12)
  assert.equal(places[0].name, 'P14')
})

test('the place for a network is the newest one that remembers it', () => {
  const a = savePlace([], 'A', base, NET, 'a', 1)
  const b = savePlace(a.places, 'B', base, NET, 'b', 2)
  const c = savePlace(b.places, 'C', base, 'ffffffffffffffff', 'c', 3)
  assert.equal(placeForNet(c.places, NET)?.name, 'B')
  assert.equal(placeForNet(c.places, null), null)
  assert.equal(placeForNet(removePlace(c.places, 'b', 4), NET)?.name, 'A')
})

test('names: one line, not long, and plain words for a tile', () => {
  assert.equal(cleanName('  a\n b  '), 'a b')
  assert.equal(cleanName('x'.repeat(60)).length, 24)
  assert.equal(describePlace({ ...base, suppression: 'gtcrn', threshold: -38 }), 'Max filter, gate −38')
  assert.equal(describePlace({ ...base, transmitMode: 'ptt' }), 'AI filter, push to talk')
})

test('a stranger blob becomes places with sane values or is dropped', () => {
  const p = cleanPlaces([{ id: 'x', at: 5, name: 'Club', suppression: 'laser', threshold: -400, micGainDb: 99, net: 'zz' }, { id: '', at: 1 }, null, { at: 3 }, 'no'])
  assert.equal(p.length, 1)
  assert.deepEqual([p[0].suppression, p[0].threshold, p[0].micGainDb, p[0].net], ['rnnoise', -80, 24, undefined])
  assert.equal(p[0].onlyMe, false, 'a place saved before Only my voice existed keeps it off')
  assert.deepEqual(cleanPlaces('nope'), [])
})

test('the mic check saves the place for this network: a new one with a free name, or the one it had', () => {
  const loud = { ...base, suppression: 'gtcrn' as const, onlyMe: true, threshold: -40 }
  const other: Place = { ...takeSettings(base), id: 'o', name: 'Loud room 20 Dec', at: 1 }
  const first = savePlaceForNet([other], NET, loud, 'Loud room 20 Dec', 'n1', 10)
  assert.equal(first.saved.name, 'Loud room 20 Dec 2', 'a taken name gets a number')
  assert.equal(first.saved.net, NET)
  assert.equal(placeForNet(first.places, NET)?.id, 'n1')
  // The next check on the same network overwrites that place and keeps its name.
  const again = savePlaceForNet(first.places, NET, { ...loud, threshold: -42 }, 'Quiet room 21 Dec', 'n2', 20)
  assert.equal(again.saved.id, 'n1')
  assert.equal(again.saved.name, 'Loud room 20 Dec 2')
  assert.equal(again.saved.threshold, -42)
  assert.equal(again.places.filter((p) => !p.gone).length, 2)
})

test('undoing the check: an added place becomes a tombstone, a changed or dropped one comes back as new', () => {
  const full: Place[] = Array.from({ length: MAX_PLACES }, (_, i) => ({ ...takeSettings(base), id: `p${i}`, name: `P${i}`, at: 100 - i }))
  const { places } = savePlaceForNet(full, NET, { ...base, onlyMe: true }, 'Loud room', 'new', 200)
  assert.equal(places.filter((p) => !p.gone).length, MAX_PLACES, 'the oldest fell off')
  const back = revertPlaces(full, places, 300)
  assert.equal(back.find((p) => p.id === 'new')?.gone, true)
  const dropped = back.find((p) => p.id === `p${MAX_PLACES - 1}`)
  assert.ok(dropped && !dropped.gone && dropped.at === 300)
  assert.equal(back.find((p) => p.id === 'p0')?.at, 100, 'untouched places stay as they were')

  const home: Place = { ...takeSettings(base), id: 'h', name: 'Home', at: 5, net: NET }
  const updated = savePlaceForNet([home], NET, { ...base, threshold: -40 }, 'x', 'y', 50).places
  const undone = revertPlaces([home], updated, 60)
  assert.equal(undone.length, 1)
  assert.equal(undone[0].threshold, -50)
  assert.equal(undone[0].at, 60, 'newer than the change, so a sync keeps the old settings')
})

test('the mic check in a room runs once per network, or once per device when the network is unknown', () => {
  const due = (o: Partial<Parameters<typeof checkDue>[0]>) => checkDue({ here: null, netPending: false, placeHere: false, netChecked: [], deviceDone: false, ...o })
  assert.equal(due({}), 'due')
  assert.equal(due({ deviceDone: true }), 'no')
  assert.equal(due({ netPending: true }), 'wait')
  assert.equal(due({ here: NET, deviceDone: true }), 'due', 'a new network counts, whatever this device did before')
  assert.equal(due({ here: NET, netChecked: [NET] }), 'no')
  assert.equal(due({ here: NET, placeHere: true }), 'no')
})
