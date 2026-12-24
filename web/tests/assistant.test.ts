import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Batcher, BATCH_MS, STALE_MS, hasUzbekMarks, planBatch, planSpeech, scriptOf, sentence, type Announcement, type RawEvent, type VoiceInfo } from '../src/lib/audio/assistant-core.ts'

const ev = (kind: RawEvent['kind'], at: number, name?: string): RawEvent => ({ kind, at, name })
const kinds = (list: Announcement[]) => list.map((a) => a.kind)

test('a mute and an unmute inside one batch cancel out', () => {
  assert.deepEqual(planBatch([ev('muted', 0), ev('unmuted', 100)], 800), [])
  assert.deepEqual(kinds(planBatch([ev('muted', 0), ev('unmuted', 100), ev('muted', 200)], 800)), ['muted'])
})

test('connection lost then back inside one batch says nothing', () => {
  assert.deepEqual(planBatch([ev('lost', 0), ev('back', 300)], 800), [])
  assert.deepEqual(kinds(planBatch([ev('lost', 0)], 800)), ['lost'])
})

test('joins merge and a join plus a leave of the same person cancel', () => {
  const merged = planBatch([ev('joined', 0, 'Malika'), ev('joined', 50, 'Aziz'), ev('joined', 90, 'Bobur')], 800)
  assert.equal(merged.length, 1)
  assert.equal(sentence(merged[0], 'en', true), '3 people joined')
  assert.equal(sentence(planBatch([ev('joined', 0, 'Malika'), ev('joined', 50, 'Aziz')], 800)[0], 'en', true), 'Malika and Aziz joined')
  assert.deepEqual(planBatch([ev('joined', 0, 'Malika'), ev('left', 50, 'Malika')], 800), [])
})

test('at most two notices per batch and the most important stay', () => {
  const batch = planBatch([ev('joined', 0, 'A'), ev('left', 10, 'B'), ev('muted', 20), ev('lost', 30)], 800)
  assert.deepEqual(kinds(batch), ['lost', 'muted'])
})

test('stale events are skipped', () => {
  assert.deepEqual(planBatch([ev('joined', 0, 'A')], STALE_MS + 1), [])
})

test('the batcher waits for the window, for a free voice, and keeps nothing after a take', () => {
  const b = new Batcher()
  assert.equal(b.take(10_000, false), null)
  b.add(ev('joined', 1000, 'A'))
  assert.equal(b.take(1000 + BATCH_MS - 1, false), null)
  assert.equal(b.take(1000 + BATCH_MS, true), null) // still speaking: it waits
  b.add(ev('joined', 1500, 'B'))
  const batch = b.take(2000, false)
  assert.equal(batch?.length, 1)
  assert.equal(sentence(batch![0], 'en', true), 'A and B joined')
  assert.equal(b.pending(), false)
})

test('a long wait while speaking drops what went stale', () => {
  const b = new Batcher()
  b.add(ev('joined', 0, 'A'))
  b.add(ev('muted', 6000))
  assert.deepEqual(kinds(b.take(6800, false)!), ['muted'])
})

test('scripts of names', () => {
  assert.equal(scriptOf('Malika'), 'latin')
  assert.equal(scriptOf('Gʻayrat'), 'latin')
  assert.equal(scriptOf('Oʻtkir_01'), 'latin')
  assert.equal(scriptOf('Дмитрий'), 'cyrillic')
  assert.equal(scriptOf('Ғайрат'), 'cyrillic')
  assert.equal(scriptOf('Dima Дима'), 'mixed')
  assert.equal(scriptOf('小明'), 'other')
  assert.equal(scriptOf('🔥🔥'), 'none')
  assert.equal(hasUzbekMarks("O'tkir"), true)
  assert.equal(hasUzbekMarks('Malika'), false)
})

const voices = (...langs: string[]): VoiceInfo[] => langs.map((lang) => ({ name: `V ${lang}`, lang, uri: lang }))
const joined = (...names: string[]): Announcement => ({ kind: 'joined', names, count: 0 })

test('Uzbek Latin names use an Uzbek voice, then Turkish, then English', () => {
  assert.equal(planSpeech(joined('Oʻtkir'), 'en', voices('en-US', 'tr-TR', 'uz-UZ')).voice?.lang, 'uz-UZ')
  const tr = planSpeech(joined('Gʻayrat'), 'en', voices('en-US', 'tr-TR'))
  assert.equal(tr.voice?.lang, 'tr-TR')
  assert.equal(tr.text, 'Gʻayrat qoʻshildi') // Turkish voice, Uzbek words
  assert.equal(planSpeech(joined('Gʻayrat'), 'uz', voices('en-US')).voice?.lang, 'en-US')
})

test('Cyrillic names need a Russian or Cyrillic voice, else they are left out', () => {
  const ru = planSpeech(joined('Дмитрий'), 'uz', voices('en-US', 'ru-RU'))
  assert.equal(ru.text, 'Дмитрий зашёл')
  assert.equal(ru.named, true)
  const none = planSpeech(joined('Дмитрий'), 'en', voices('en-US', 'tr-TR'))
  assert.equal(none.named, false)
  assert.equal(none.text, 'Someone joined')
})

test('names no voice can read, and mixed names, are announced without the name', () => {
  assert.equal(planSpeech(joined('小明'), 'en', voices('en-US', 'ru-RU')).text, 'Someone joined')
  assert.equal(planSpeech(joined('Malika', 'Дима'), 'en', voices('en-US', 'ru-RU')).text, '2 people joined')
})

test('no voices at all means a tone', () => {
  const p = planSpeech(joined('Malika'), 'en', [])
  assert.equal(p.text, null)
  assert.equal(p.voice, null)
})

test('mute notices use the language of the first voice that exists', () => {
  assert.equal(planSpeech({ kind: 'muted', names: [], count: 0 }, 'uz', voices('en-US', 'ru-RU')).text, 'Микрофон выключен')
  assert.equal(planSpeech({ kind: 'back', names: [], count: 0 }, 'en', voices('en-GB')).text, 'Connection back')
})

test('moving channels is said once, and a chat batch from one person is a count', () => {
  const moved = planBatch([ev('moved', 0), ev('moved', 100)], 200)
  assert.deepEqual(moved.map((a) => a.kind), ['moved'])
  const chat = planBatch([ev('chat', 0, 'Ali'), ev('chat', 50, 'Ali'), ev('chat', 80, 'Ali')], 200)
  assert.equal(sentence(chat[0], 'en', true), '3 new messages')
  assert.equal(sentence({ kind: 'chat', names: ['Ali'], count: 0 }, 'uz', true), 'Ali yozdi')
  assert.equal(sentence({ kind: 'moved', names: [], count: 0 }, 'uz', true), 'Kanal almashdi')
})

test('stale after three seconds', () => {
  assert.equal(STALE_MS, 3000)
})
