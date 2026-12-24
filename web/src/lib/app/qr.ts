import qrcode from 'qrcode-generator'

export interface QrModules {
  size: number
  dark: (x: number, y: number) => boolean
}

/** The raw module grid, for drawing the code with round dots. */
export function makeQrModules(text: string): QrModules {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  return { size: qr.getModuleCount(), dark: (x, y) => qr.isDark(y, x) }
}
