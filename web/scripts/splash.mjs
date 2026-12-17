// Launch images for the Home Screen app, no dependencies: a black ground and the five-bar mark, written as PNG with node:zlib.
// Run with `pnpm splash`. The files are committed; run it again only when the sizes or the mark change.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { SPLASH_SIZES, splashName } from '../splash-sizes.ts'

const root = path.resolve(import.meta.dirname, '..')
const tokens = JSON.parse(readFileSync(path.resolve(root, '../shared/tokens.json'), 'utf8'))
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const BG = hex(tokens.dark.background)
const BARS = tokens.people.slice(0, 5).map(hex)
const HEIGHTS = [6, 13, 19, 11, 4]

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

/** Distance from a point to the segment a-b. */
function dist(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function render(w, h) {
  // The mark is a 32 unit square, centred, about 16% of the short side.
  const unit = (Math.min(w, h) * 0.16) / 32
  const ox = w / 2 - 16 * unit
  const oy = h / 2 - 16 * unit
  const raw = Buffer.alloc(h * (1 + w * 3))
  const y0 = Math.floor(oy)
  const y1 = Math.ceil(oy + 32 * unit)
  const x0 = Math.floor(ox)
  const x1 = Math.ceil(ox + 32 * unit)
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3)
    raw[row] = 0
    for (let x = 0; x < w; x++) {
      let [r, g, b] = BG
      if (y >= y0 && y < y1 && x >= x0 && x < x1) {
        for (let i = 0; i < 5; i++) {
          const cx = ox + (8 + i * 4.5) * unit
          const half = (HEIGHTS[i] / 2) * unit
          const d = dist(x + 0.5, y + 0.5, cx, oy + 16 * unit - half, cx, oy + 16 * unit + half)
          const cover = Math.max(0, Math.min(1, 1.5 * unit - d + 0.5))
          if (cover > 0) {
            r += (BARS[i][0] - r) * cover
            g += (BARS[i][1] - g) * cover
            b += (BARS[i][2] - b) * cover
          }
        }
      }
      const o = row + 1 + x * 3
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

const dir = path.resolve(root, 'public/splash')
mkdirSync(dir, { recursive: true })
let total = 0
for (const s of SPLASH_SIZES) {
  for (const land of s.landscape ? [false, true] : [false]) {
    const w = (land ? s.h : s.w) * s.ratio
    const h = (land ? s.w : s.h) * s.ratio
    const png = render(w, h)
    total += png.length
    writeFileSync(path.join(dir, splashName(s, land)), png)
  }
}
console.log(`${SPLASH_SIZES.length} sizes, ${(total / 1024).toFixed(1)} kB in all`)
