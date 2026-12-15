import qrcode from 'qrcode-generator'

export interface QrCode {
  /** Modules per side (no quiet zone). */
  size: number
  /** One SVG path covering every dark module, in module units. */
  path: string
}

/** Encodes `text` and returns a single compact SVG path of the dark modules. */
export function makeQr(text: string): QrCode {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const size = qr.getModuleCount()
  let path = ''
  for (let y = 0; y < size; y++) {
    let x = 0
    while (x < size) {
      if (!qr.isDark(y, x)) {
        x += 1
        continue
      }
      let run = 1
      while (x + run < size && qr.isDark(y, x + run)) run += 1
      path += `M${x} ${y}h${run}v1h-${run}z`
      x += run
    }
  }
  return { size, path }
}
