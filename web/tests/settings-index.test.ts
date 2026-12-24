import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENTRIES, entryById, GROUP_STEP, GROUPS, OLD_STEPS, ROW_FALLBACK, searchSettings, type GroupId } from '../src/lib/app/settings-index.ts'

// The table "Every setting: where it is today and where it goes" in design/SPEC-room-v2.md, one line per setting:
// [the setting as the spec names it, the entry that carries it, the group the spec puts it in].
const SPEC_TABLE: Array<[string, string, GroupId | 'top']> = [
  ['Sound place (Quiet room, Loud club, Least delay, Save this place)', 'place', 'voice'],
  ['Noise filter', 'noise', 'voice'],
  ['Gate ("How loud you must be")', 'gate', 'voice'],
  ['Talk with', 'talk', 'voice'],
  ['Push to talk key, in-tab key', 'ptt', 'voice'],
  ['Push to talk helper, helper port', 'helper', 'voice'],
  ['Microphone (device)', 'mic', 'voice'],
  ['Headphones (device)', 'out', 'hear'],
  ['Check my mic', 'check', 'top'],
  ['Only my voice', 'onlyme', 'voice'],
  ['Mic volume (Auto, Boost)', 'micvol', 'voice'],
  ['Voice focus', 'focus', 'voice'],
  ['Stop echo', 'echo', 'voice'],
  ['Delay (what adds it)', 'total', 'delay'],
  ['Instant gate', 'instant', 'delay'],
  ['Smallest audio buffer', 'buffer', 'delay'],
  ['Use Least delay', 'fast', 'delay'],
  ['Voice lab', 'lab', 'voice'],
  ['Sound cues, cue volume, try Join/Leave/Mute', 'cues', 'alerts'],
  ['Soundboard volume', 'soundvol', 'hear'],
  ['Voice assistant', 'assistant', 'alerts'],
  ['Vibration', 'haptics', 'alerts'],
  ['Voice positions', 'positions', 'hear'],
  ['Your own voice position', 'positions', 'hear'],
  ['Shortcuts', 'keys', 'app'],
  ['Appearance (System, Light, Dark)', 'theme', 'app'],
  ['Language', 'lang', 'app'],
  ['Desktop app', 'desktop', 'app'],
  ['Phone remote', 'phone', 'app'],
  ['Overlay', 'overlay', 'app'],
  ['Recording', 'recording', 'tools'],
  ['Counter-Strike 2', 'cs2', 'tools'],
  ['Moments', 'moments', 'tools'],
  ['Plans', 'plans', 'tools'],
  ['Highlights from Steam or Faceit', 'highlights', 'tools'],
  ['Account: name and look', 'look', 'account'],
  ['Account: friends', 'friends', 'account'],
  ['Account: devices', 'devices', 'account'],
  ['Account: password', 'password', 'account'],
  ['Account: sign out', 'signout', 'account'],
  ['Appear offline', 'offline', 'account'],
  ['Sign out everywhere', 'signoutall', 'account'],
  ['A friend is too loud or quiet (tap their circle)', 'people', 'hear'],
]

test('every setting in the spec table has a home in the group the spec names', () => {
  for (const [setting, id, group] of SPEC_TABLE) {
    const e = entryById(id)
    assert.ok(e, `${setting}: no entry "${id}"`)
    assert.equal(e.group, group, `${setting}: in ${e.group}, the spec says ${group}`)
  }
})

test('no two rows share an id, every entry is in a known group, and every group has rows', () => {
  const ids = ENTRIES.map((e) => e.id)
  assert.equal(new Set(ids).size, ids.length, 'a duplicate id')
  const groups = new Set<string>(GROUPS.map((g) => g.id))
  for (const e of ENTRIES) assert.ok(e.group === 'top' || groups.has(e.group), `${e.id}: unknown group ${e.group}`)
  for (const g of GROUPS) assert.ok(ENTRIES.some((e) => e.group === g.id), `${g.id} has no rows`)
  assert.deepEqual(Object.keys(GROUP_STEP).sort(), [...groups].sort())
})

test('a fallback points at a row of the same group', () => {
  for (const e of ENTRIES) {
    if (!e.fallback) continue
    const to = entryById(e.fallback)
    assert.ok(to, `${e.id}: fallback ${e.fallback} does not exist`)
    assert.equal(to.group, e.group)
  }
  assert.equal(ROW_FALLBACK.ptt, 'talk')
})

test('the first result for everyday words is the right row (Enter opens the first one)', () => {
  const first = (q: string) => searchSettings(q)[0]?.id
  assert.equal(first('shovqin'), 'noise')
  assert.equal(first('шум'), 'noise')
  assert.equal(first('ptt'), 'ptt')
  assert.equal(first('lag'), 'total')
  assert.equal(first('kechikish'), 'total')
  assert.equal(first('задержка'), 'total')
  assert.equal(first('Noise'), 'noise')
  assert.equal(first('mic'), 'mic')
  assert.equal(first('push'), 'ptt')
  assert.equal(first('o‘zimni'), 'lab')
  assert.equal(first('echo'), 'echo')
  assert.equal(first('ЭХО'), 'echo')
})

test('search needs every word, ignores case and apostrophes, and finds nothing for nonsense', () => {
  assert.deepEqual(searchSettings(''), [])
  assert.deepEqual(searchSettings('   '), [])
  assert.deepEqual(searchSettings('zzzzqqq'), [])
  assert.equal(searchSettings('only my voice')[0]?.id, 'onlyme')
  assert.equal(searchSettings("O'zbek")[0]?.id, 'lang')
  assert.equal(searchSettings('NOISE filter')[0]?.id, 'noise')
})

test('a translated name finds its row too', () => {
  const ru: Record<string, string> = { 'Noise filter': 'Шумоподавление' }
  assert.equal(searchSettings('шумоподав', (s) => ru[s] ?? s)[0]?.id, 'noise')
})

test('every old step name points at a real page and row', () => {
  const OLD = ['settings.sound', 'settings.more', 'settings.mic', 'settings.positions', 'settings.tune', 'settings.out', 'settings.noise', 'settings.gate', 'settings.level', 'settings.delay', 'settings.ptt', 'settings.alerts', 'settings.assistant', 'settings.keys', 'settings.overlay', 'settings.lab']
  for (const name of OLD) {
    const to = OLD_STEPS[name]
    assert.ok(to, `${name} is not mapped`)
    assert.ok(GROUP_STEP[to.group], `${name}: no page for ${to.group}`)
    if (to.row) assert.equal(entryById(to.row)?.group, to.group, `${name}: row ${to.row} is not on ${to.group}`)
  }
})
