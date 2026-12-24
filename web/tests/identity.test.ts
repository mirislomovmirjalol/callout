import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spaceTitle } from '../src/lib/room/identity.ts'
import { newRoomId, slugify } from '../src/lib/room/slug.ts'

test('a room made here ends in a digit and three more, and the title hides it', () => {
  for (let i = 0; i < 200; i++) {
    const id = newRoomId("Jalol's room")
    assert.match(id, /^jalols-room-\d[0-9a-z]{3}$/)
    assert.ok(id.length <= 40)
    assert.equal(spaceTitle(id), 'Jalols room')
  }
  assert.match(newRoomId('x', () => 0), /^x-2[0-9a-z]{3}$/)
})

test('names that only look like the random end keep it', () => {
  assert.equal(spaceTitle('squad-2v4'), 'Squad 2v4')
  assert.equal(spaceTitle('team-2024'), 'Team 2024')
  assert.equal(spaceTitle('friday-five'), 'Friday five')
  assert.equal(spaceTitle('evening-squad-7kx3'), 'Evening squad')
})

test('Cyrillic and Uzbek names make a Latin slug', () => {
  assert.equal(slugify('Дмитрий'), 'dmitriy')
  assert.equal(slugify("Gʻayrat's room"), 'gayrats-room')
  assert.equal(slugify('Ўзбек қўшиқ'), 'ozbek-qoshiq')
  assert.equal(slugify('  ***  '), '')
  assert.match(newRoomId('***'), /^room-\d[0-9a-z]{3}$/)
  assert.ok(slugify('a'.repeat(80)).length <= 30)
  assert.ok(newRoomId('a'.repeat(80)).length <= 35)
})

test('the random end is never all digits', () => {
  assert.match(newRoomId('crew', () => 4), /^crew-\d[0-9a-z]{3}$/)
  assert.ok(!/-\d{4}$/.test(newRoomId('crew', () => 4)))
})
