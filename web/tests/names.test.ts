import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isReserved, isValidName, nameFromTyped, readJoinInput, RESERVED, stemOfRoom } from '../src/lib/room/names-core.ts'
import { suggestNames, WORDS } from '../src/lib/room/names-suggest.ts'
import { newRoomId } from '../src/lib/room/slug.ts'

test('a name is what people type, as a slug', () => {
  assert.equal(nameFromTyped('billz'), 'billz')
  assert.equal(nameFromTyped(' Squad of Tash '), 'squad-of-tash')
  assert.equal(nameFromTyped('Squad-of-Tash'), 'squad-of-tash')
  assert.equal(nameFromTyped('Билз'), 'bilz')
  assert.equal(nameFromTyped("O'zbek jamoa"), 'ozbek-jamoa')
})

test('what cannot be a name', () => {
  for (const bad of ['', 'ab', 'bi11z', '482913', 'billz 7', 'squad-of-tash-7kxm', '---', 'download', 'Moments', 'deck tab', 'a']) {
    assert.equal(nameFromTyped(bad), null, bad)
  }
})

test('the reserved names keep pages and files working', () => {
  for (const r of ['download', 'moments', 'deck-tab', 'd', 'r', 'q', 's', 'f', 'api', 'assets', 'worklets', 'fonts', 'icons', 'radar', 'splash', 'sw', 'manifest', 'favicon', 'og', 'healthz', 'deck', 'index', 'live', 'settings']) {
    assert.ok(isReserved(r), r)
    assert.equal(isValidName(r), false, r)
  }
})

test('every top-level file of the app has a reserved name', () => {
  const web = new URL('../', import.meta.url)
  const entries = [...readdirSync(new URL('public/', web)), ...readdirSync(web).filter((f) => f.endsWith('.html'))]
  for (const entry of entries) {
    if (entry.startsWith('.') || entry === '_headers') continue
    const stem = entry.replace(/\..*$/, '')
    assert.ok(isReserved(stem), `${entry}: add "${stem}" to RESERVED in names-core.ts, cloud/src/api/names.rs and server/roomnames.go`)
  }
})

test('the three servers and the app share one reserved list', () => {
  const sorted = [...RESERVED].sort()
  const rust = readFileSync(new URL('../../cloud/src/api/names.rs', import.meta.url), 'utf8')
  const go = readFileSync(new URL('../../server/roomnames.go', import.meta.url), 'utf8')
  const words = (src: string, from: string, to: string) => {
    const part = src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))
    return [...part.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort()
  }
  assert.deepEqual(words(rust, 'pub const RESERVED', '];'), sorted, 'cloud/src/api/names.rs')
  assert.deepEqual(words(go, 'var reservedNames', '\n}\n'), sorted, 'server/roomnames.go')
})

test('the join field reads codes, links, ids and names', () => {
  assert.deepEqual(readJoinInput('482 913'), { kind: 'code', code: '482913' })
  assert.deepEqual(readJoinInput('482-913'), { kind: 'code', code: '482913' })
  assert.deepEqual(readJoinInput('billz'), { kind: 'name', name: 'billz', link: false })
  assert.deepEqual(readJoinInput('squad of tash'), { kind: 'name', name: 'squad-of-tash', link: false })
  assert.deepEqual(readJoinInput('Squad-of-Tash'), { kind: 'name', name: 'squad-of-tash', link: false })
  assert.deepEqual(readJoinInput('Билз'), { kind: 'name', name: 'bilz', link: false })
  assert.deepEqual(readJoinInput('https://callout.example/billz'), { kind: 'name', name: 'billz', link: true })
  assert.deepEqual(readJoinInput('callout.example/squad-of-tash/'), { kind: 'name', name: 'squad-of-tash', link: true })
  assert.deepEqual(readJoinInput('http://127.0.0.1:8330/billz?x=1'), { kind: 'name', name: 'billz', link: true })
  assert.deepEqual(readJoinInput('https://callout.example/r/squad-of-tash-7kxm'), { kind: 'room', space: 'squad-of-tash-7kxm' })
  assert.deepEqual(readJoinInput('squad-of-tash-7kxm'), { kind: 'room', space: 'squad-of-tash-7kxm' })
  assert.deepEqual(readJoinInput('Squad of Tash 7kxm'), { kind: 'room', space: 'squad-of-tash-7kxm' })
  assert.equal(readJoinInput('https://callout.example/download'), null)
  assert.equal(readJoinInput('https://callout.example/'), null)
  assert.equal(readJoinInput('  '), null)
  assert.equal(readJoinInput('ab'), null)
  assert.equal(readJoinInput('!!!'), null)
})

test('the name of a room is its id without the random end and digits', () => {
  assert.equal(stemOfRoom('squad-of-tash-7kxm'), 'squad-of-tash')
  assert.equal(stemOfRoom('billz-2abc'), 'billz')
  assert.equal(stemOfRoom('squad-5-7kxm'), 'squad')
  assert.equal(stemOfRoom('billz'), 'billz')
  assert.equal(stemOfRoom('x-7kxm'), 'x')
  assert.equal(stemOfRoom('shots-c6f3b4'), 'shots')
  assert.equal(stemOfRoom('team2024'), 'team')
  assert.equal(stemOfRoom('a1b2'), '')
  for (let i = 0; i < 50; i++) assert.equal(stemOfRoom(newRoomId('Squad of Tash')), 'squad-of-tash')
})

// A fixed "random": the same pick sequence every time.
const seeded = (seed: number) => (n: number) => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed % n
}

test('suggestions start with the room name, then add an easy word, then two easy words; no digits', () => {
  const list = suggestNames('squad-of-tash-7kxm', 8, seeded(1))
  assert.equal(list[0], 'squad-of-tash')
  assert.ok(list.length === 8 && new Set(list).size === 8)
  assert.ok(list.slice(1, 4).every((n) => n.startsWith('squad-of-tash-')))
  const cs = new Set<string>(WORDS.cs)
  assert.ok(list.slice(1, 4).every((n) => cs.has(n.slice('squad-of-tash-'.length))))
  for (const n of list) assert.ok(isValidName(n), n)
})

test('suggestions work for odd rooms: reserved, tiny, digits only, long', () => {
  for (const room of ['download-2abc', 'x-7kxm', '2024-7kxm', 'a-very-long-room-name-for-a-club-5abc', 'moments']) {
    for (let seed = 1; seed < 20; seed++) {
      const list = suggestNames(room, 8, seeded(seed))
      assert.equal(list.length, 8, room)
      assert.ok(list.every(isValidName), room)
    }
  }
  assert.notEqual(suggestNames('download-2abc')[0], 'download')
  assert.equal(nameFromTyped('a'.repeat(40)), 'a'.repeat(30), 'a long name is cut to 30 letters')
})

test('every easy word is short, plain Latin letters', () => {
  for (const list of Object.values(WORDS)) for (const w of list) assert.match(w, /^[a-z]{3,8}$/, w)
  assert.ok(WORDS.maps.length >= 10 && WORDS.cs.length >= 20 && WORDS.animals.length >= 15)
})
