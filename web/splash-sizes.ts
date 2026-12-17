/** Launch images (apple-touch-startup-image): CSS size, pixel ratio and which orientations iOS asks for. Shared by scripts/splash.mjs and vite-tokens.ts. */
export interface SplashSize {
  w: number
  h: number
  ratio: number
  landscape?: boolean
}

export const SPLASH_SIZES: SplashSize[] = [
  { w: 375, h: 667, ratio: 2 }, // SE (2nd, 3rd gen), 8
  { w: 414, h: 736, ratio: 3 }, // 8 Plus
  { w: 375, h: 812, ratio: 3 }, // X, XS, 11 Pro
  { w: 414, h: 896, ratio: 2 }, // XR, 11
  { w: 414, h: 896, ratio: 3 }, // XS Max, 11 Pro Max
  { w: 360, h: 780, ratio: 3 }, // 12 mini, 13 mini
  { w: 390, h: 844, ratio: 3 }, // 12, 13, 14, 16e
  { w: 428, h: 926, ratio: 3 }, // 12 Pro Max, 13 Pro Max, 14 Plus
  { w: 393, h: 852, ratio: 3 }, // 14 Pro, 15, 15 Pro, 16
  { w: 430, h: 932, ratio: 3 }, // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  { w: 402, h: 874, ratio: 3 }, // 16 Pro, 17, 17 Pro
  { w: 420, h: 912, ratio: 3 }, // Air
  { w: 440, h: 956, ratio: 3 }, // 16 Pro Max, 17 Pro Max
  { w: 820, h: 1180, ratio: 2, landscape: true }, // iPad 10th gen, Air 11"
  { w: 1024, h: 1366, ratio: 2, landscape: true }, // iPad Pro 12.9"
  // The foldable iPhone Duo has two displays, and a folded or unfolded launch can be on its side.
  { w: 466, h: 678, ratio: 3, landscape: true },
  { w: 669, h: 951, ratio: 3, landscape: true },
]

export const splashName = (s: SplashSize, landscape = false) => `${landscape ? s.h : s.w}x${landscape ? s.w : s.h}@${s.ratio}x${landscape ? '-l' : ''}.png`

/** `<link>` descriptors for every launch image. */
export function splashLinks(): Array<{ media: string; href: string }> {
  const out: Array<{ media: string; href: string }> = []
  for (const s of SPLASH_SIZES) {
    const media = (o: 'portrait' | 'landscape') => `(device-width: ${s.w}px) and (device-height: ${s.h}px) and (-webkit-device-pixel-ratio: ${s.ratio}) and (orientation: ${o})`
    out.push({ media: media('portrait'), href: `/splash/${splashName(s)}` })
    if (s.landscape) out.push({ media: media('landscape'), href: `/splash/${splashName(s, true)}` })
  }
  return out
}
