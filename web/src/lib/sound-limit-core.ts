// The servers' limit on soundboard clips, mirrored here: your own clip plays the moment you press it (session.ts), so
// it must only play when the server will pass it on to the others. No browser APIs, shared by the app and the tests.
//
// Both servers: up to 3 clips at once, then one more every 2 s, per connection.
//   server/chat.go      playSound:  c.sounds.take(time.Now(), 3, 2*time.Second)
//   cloud/src/core.rs   play_sound: sound_bucket.take(now_ms, 3.0, 2000.0)
export const SERVER_SOUND_BURST = 3
export const SERVER_SOUND_EVERY_MS = 2000
/**
 * A little stricter than the server: a clip held up in a slow network can reach it closer to the one before than it
 * left here. With 2.5 s instead of 2 s, two clips may bunch up by half a second before the server would say no.
 */
export const SOUND_EVERY_MS = 2500

export interface Bucket {
  used: number
  last: number
}

export const newBucket = (): Bucket => ({ used: 0, last: Number.NEGATIVE_INFINITY })

/** The servers' token bucket, step for step: true (and counted) when one more may go now. */
export function take(bucket: Bucket, now: number, burst = SERVER_SOUND_BURST, everyMs = SOUND_EVERY_MS): boolean {
  bucket.used = Number.isFinite(bucket.last) ? Math.max(0, bucket.used - (now - bucket.last) / everyMs) : 0
  bucket.last = now
  if (bucket.used + 1 > burst) return false
  bucket.used += 1
  return true
}
